/**
 * Replay from the tile's line: what was made once is made again with no turn. The library is the person's own
 * list of project folders (lib/library.js); every commit in them is a stage that can be had again.
 *   A project at a stage, as a new project: the files of that commit in a new folder, opened as a work tile.
 *   One piece into the project at hand: a commit of a library project merged onto the open one (lib/replayonto.js).
 * A sentence that is not plainly one of the replay shapes (lib/replayline.js), names a project that is not in
 * the library, or a stage no commit fits, is not answered here and goes to Claude as before. A stage that
 * several commits fit runs nothing: the card lists them and the person says which.
 * Nothing is ever written into a library project, and nothing of it is run.
 */
const fs = require('fs');
const path = require('path');
const { parse, sentenceFor } = require('./replayline');
const { createReplayOnto } = require('./replayonto');
const { resolve } = require('./stage');
const { writeTree, untouched } = require('./replaytree');
const { isConvId } = require('./http');

const MAX_SENTENCE = 400;
const LEFT_SHOWN = 8;

const dayOf = (at) => (at ? new Date(at).toISOString().slice(0, 10) : '');
const leftOut = (left) => left.secrets.concat(left.links, left.repos, left.names);

/** What the tile's Claude is told in front of the next sentence: a project was made beside it, not by it. */
const toldOf = (name, where, from) => ['<flaude-action>', `The user made a new project "${name}" at ${where} from their own project ${from.project} as it was at commit ${from.short} ("${from.subject}").`,
  'Flaude wrote the files itself from that commit; no turn was taken and you did not do it. It is open in its own tile.', '</flaude-action>'].join('\n');

/**
 * @param {object} deps
 * @param {object} deps.library lib/library.js  @param {object} deps.ledger  @param {object} deps.thread as lib/actionpage.js
 * @param {(conv:string)=>string} deps.folderOf  @param {object} deps.tool lib/actiontool.js: the folder's turn and the states around a change
 * @param {(name:string)=>Promise<{ok:true, path:string}|{ok:false, exists?:boolean, error:string}>} deps.newProject an empty project folder by that name
 * @param {(cwd:string)=>string} deps.openTile a work tile in a folder; its id
 * @param {(id:string)=>void} [deps.closeTile]  @param {(file:string)=>boolean} [deps.allows] whether Flaude may remove under that path
 */
function createReplayPage({ library, ledger, thread, folderOf, tool, newProject, openTile, closeTile = () => {}, allows = () => true }) {
  const done = (item) => ({ status: 200, json: { ran: true, item } });
  const onto = createReplayOnto({ library, ledger, thread, folderOf, tool });
  /** A card that says something and did nothing: there is nothing in it to take back. */
  const say = (conv, said, text, more = {}) => done(thread.card(conv, { said, text, still: true, ...more }));

  async function add(conv, said) {
    const dir = folderOf(conv);
    if (!dir) return null;
    const put = await library.add(dir);
    if (!put.ok) return say(conv, said, put.error, { replay: { kind: 'add' } });
    return say(conv, said, put.already ? `${put.name} 已經在庫裡了。` : `${put.name} 放進庫了：它的每一個 commit 都可以重播。`, { replay: { kind: 'add', project: put.name } });
  }

  async function make(conv, said, asked) {
    const row = library.named(asked.from);
    if (!row) return null;
    const stage = await resolve(row.dir, asked.stage);
    if (stage.none) return null;
    if (stage.many) {
      return say(conv, said, `${row.name} 有 ${stage.count} 個 commit 符合，沒有動手。要哪一個？`, { replay: { kind: 'choose', project: row.name },
        choices: stage.many.map((commit) => ({ short: commit.short, day: dayOf(commit.at), subject: commit.subject, say: sentenceFor(asked.name, row.name, commit.short) })), count: stage.count });
    }
    const { commit } = stage;
    const from = { project: row.name, commit: commit.hash, short: commit.short, at: commit.at, subject: commit.subject, stage: asked.stage.kind === 'words' ? asked.stage.words : asked.stage.kind };
    const made = await newProject(asked.name);
    if (!made.ok) return say(conv, said, made.exists ? `${made.error}，沒有動它。換一個名字再說一次。` : made.error, { replay: { kind: 'new', ...from } });
    const wrote = await writeTree({ dir: row.dir, commit: commit.hash, target: made.path });
    if (!wrote.ok) {
      // The folder was made a moment ago by this call and held nothing: what is in it now is only what was half written.
      fs.rmSync(made.path, { recursive: true, force: true });
      return say(conv, said, `沒有做成：${wrote.error}。沒有留下資料夾。`, { replay: { kind: 'new', ...from } });
    }
    const left = leftOut(wrote.left);
    const line = ledger.append(made.path, { said, action: 'replay', params: { name: asked.name }, changed: [], from: { ...from, files: wrote.files } });
    const tile = openTile(made.path);
    const item = thread.card(conv, { said, text: `新專案 ${path.basename(made.path)}：${row.name} 在 ${commit.short} 的樣子，${wrote.files} 個檔（沒有經過 Claude）`,
      replay: { kind: 'new', ...from, files: wrote.files, bytes: wrote.bytes, secrets: wrote.left.secrets.slice(0, LEFT_SHOWN), left: left.length },
      made: made.path, project: path.basename(made.path), tile, when: line.when }, toldOf(path.basename(made.path), made.path, from));
    return done(item);
  }

  /** @returns {Promise<object|null>} null: not a replay sentence (or not one that can be done), ask elsewhere */
  async function line(body) {
    if (body.typed !== true || !isConvId(body.id) || typeof body.text !== 'string') return null;
    const said = body.text.trim().slice(0, MAX_SENTENCE);
    const asked = parse(said);
    if (!asked) return null;
    if (asked.kind === 'add') return add(body.id, said);
    if (library.list().length === 0) return null;
    return asked.kind === 'piece' ? onto.piece(body.id, said, asked) : make(body.id, said, asked);
  }

  /** The card's own key: the new folder is removed, when it is still exactly what was written into it. */
  async function undo(body) {
    if (body.typed !== true || !isConvId(body.id) || typeof body.item !== 'string') return null;
    const card = thread.item(body.id, body.item);
    if (!card || card.kind !== 'act' || !card.replay) return null;
    // A piece put onto the open project is taken back like any run from the line (lib/actionpage.js).
    if (card.replay.kind === 'piece' && card.before) return null;
    if (card.replay.kind !== 'new' || !card.made) return { status: 404, json: { error: '這張卡沒有可以還原的東西' } };
    if (card.undone) return { status: 409, json: { error: '已經還原過了' } };
    const row = library.named(card.replay.project);
    if (!row) return { status: 409, json: { error: `${card.replay.project} 已經不在庫裡，沒辦法確認那個資料夾沒被改過，所以不動它` } };
    if (!allows(card.made)) return { status: 409, json: { error: '這個資料夾不在 Flaude 可以刪的地方' } };
    if (!fs.existsSync(card.made)) return { status: 409, json: { error: '那個資料夾已經不在了' } };
    if (!(await untouched({ dir: row.dir, commit: card.replay.commit, target: card.made }))) return { status: 409, json: { error: '那個資料夾後來改過了，沒有動它。要刪請自己刪' } };
    ledger.append(card.made, { said: card.said, action: 'replay', changed: [], undo: true, of: card.when });
    closeTile(card.tile);
    fs.rmSync(card.made, { recursive: true, force: true });
    thread.patch(body.id, card.id, { undone: true }, `<flaude-action>\nThe user took that back: the new project ${card.project} was removed again.\n</flaude-action>`);
    return { status: 200, json: { ok: true, back: [card.made], left: [] } };
  }

  /** Whether a call is one for here at all, said without waiting for anything. */
  function wants(pathname, body) {
    if (!body || body.typed !== true || !isConvId(body.id)) return false;
    if (pathname === '/api/actions/line') return typeof body.text === 'string' && parse(body.text.trim().slice(0, MAX_SENTENCE)) !== null;
    const card = pathname === '/api/actions/undo' && typeof body.item === 'string' ? thread.item(body.id, body.item) : null;
    return Boolean(card && card.kind === 'act' && card.replay);
  }

  return { line, undo, wants };
}

module.exports = { createReplayPage };
