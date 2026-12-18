/**
 * The tile's own line as the only door to the actions. A sentence typed into a work tile is looked at before it
 * is sent (lib/actionline.js decides, strictly): when it is plainly one kept action with every blank filled, the
 * action is run here and now, with no turn and no session, and a card in the thread says what was done and can
 * take it back. Everything else is answered "not run" and the page sends the sentence to Claude as it always
 * did. A run that fails or changes nothing has left the files as they were and goes to Claude as well.
 * Also here: the quiet offer to keep a change as an action when the same thing was asked for by hand again.
 */
const path = require('path');
const { decide } = require('./actionline');
const { isConvId } = require('./http');

const MAX_SENTENCE = 400;
const SHOWN = 20;

const changeWords = (one) => `${one.path} +${one.added} −${one.removed}`;

/** What Claude is told in front of the next sentence: the person ran something themselves, outside any turn. */
function toldOf(action, values, changed) {
  const blanks = Object.entries(values).filter(([, value]) => value !== '').map(([name, value]) => `${name}=${value}`).join(', ');
  return ['<flaude-action>', `The user ran the kept action ${action.name}${blanks ? ` (${blanks})` : ''} themselves from the tile's line; Flaude ran it, not you, and no turn was taken.`,
    `It changed: ${changed.slice(0, SHOWN).map(changeWords).join(', ')}. Read those files again before editing them.`, '</flaude-action>'].join('\n');
}

/**
 * @param {object} deps
 * @param {object} deps.tool lib/actiontool.js  @param {object} deps.library  @param {object} deps.ledger
 * @param {(conv:string)=>string} deps.folderOf a work conversation's folder, '' for a chat
 * @param {{card:(conv:string, fields:object, told?:string)=>string, patch:(conv:string, id:string, patch:object, told?:string)=>boolean, item:(conv:string, id:string)=>object|null}} deps.thread
 *   the conversation's thread: a card put into it, changed, read back
 */
function createActionPage({ tool, library, ledger, folderOf, thread }) {
  /** The library with what was said for each action before, this project's lines marked. */
  function taught(dir) {
    const said = ledger.sayings(dir);
    return library.list().map((action) => ({ ...action, said: said[action.name] || [] }));
  }

  const pass = (why) => ({ status: 200, json: { ran: false, why } });

  /** A sentence from a tile's line, before it is sent: run as an action if it plainly is one, else left to Claude. */
  async function line(body) {
    if (body.typed !== true) return { status: 403, json: { error: '要自己按 Enter 才算' } };
    if (!isConvId(body.id) || typeof body.text !== 'string') return { status: 400, json: { error: '哪一格、哪一句話不對' } };
    const dir = folderOf(body.id);
    if (!dir) return pass('not a work tile');
    if (tool.busy(body.id)) return pass('a turn is running');
    const text = body.text.trim().slice(0, MAX_SENTENCE);
    const choice = decide(text, taught(dir));
    if (choice.pass) return pass(choice.pass);
    const { action, values } = choice.run;
    // Its place in the folder's line is taken here and now, before anything is waited for: a sentence sent to
    // Claude a moment later begins its turn behind this run, not beside it (lib/actiontool.js ready).
    const done = await tool.inFolder(dir, async () => {
      const target = await tool.targetOf(body.id, '');
      return target.error ? { ok: false, unknown: true } : { ...(await tool.apply({ name: action.name, values, dir: target.dir, said: text, mustUndo: true, held: true })), dir: target.dir };
    });
    if (done.unknown) return pass('not a project Flaude knows');
    const target = { dir: done.dir };
    if (!done.ok) return pass(`the action did not finish: ${done.error}`);
    if (done.changed.length === 0) return pass('the action changed nothing');
    const filled = Object.fromEntries(Object.entries(done.values).filter(([, value]) => value !== ''));
    const item = thread.card(body.id, { said: text, text: `動作 ${action.name}：${done.changed.slice(0, 3).map(changeWords).join('、')}（沒有經過 Claude）`,
      act: { name: action.name, says: action.says, file: action.runFile }, params: filled, project: path.basename(target.dir),
      changed: done.changed.slice(0, SHOWN), files: done.changed.length, note: done.note || '', before: done.around.before, after: done.around.after, when: done.when },
    toldOf(action, filled, done.changed));
    return { status: 200, json: { ran: true, item } };
  }

  /** The card's own key: the run is taken back. Only the files it changed, and only those still as it left them. */
  async function undo(body) {
    if (body.typed !== true) return { status: 403, json: { error: '要自己按才算' } };
    if (!isConvId(body.id) || typeof body.item !== 'string') return { status: 400, json: { error: '哪一格、哪一張卡不對' } };
    const dir = folderOf(body.id);
    const card = dir ? thread.item(body.id, body.item) : null;
    if (!card || card.kind !== 'act' || !card.before || !card.after) return { status: 404, json: { error: '找不到那一次' } };
    if (card.undone) return { status: 409, json: { error: '已經還原過了' } };
    if (tool.busy(body.id)) return { status: 409, json: { error: 'Claude 正在這一格做事，等它停下來再還原' } };
    const back = await tool.takeBack(dir, { before: card.before, after: card.after });
    if (!back.ok) return { status: 409, json: { error: back.error } };
    if (back.back.length === 0) return { status: 409, json: { error: '那些檔案後來又被改過，沒有動它們' } };
    // The line stays in the ledger and is marked taken back: it is not a way this action was rightly asked for.
    ledger.append(dir, { said: card.said, action: card.act.name, changed: back.back, undo: true, of: card.when });
    thread.patch(body.id, card.id, { undone: true, left: back.left },
      `<flaude-action>\nThe user took that run of ${card.act.name} back: ${back.back.join(', ')} ${back.back.length === 1 ? 'is' : 'are'} as before it.\n</flaude-action>`);
    return { status: 200, json: { ok: true, back: back.back, left: back.left } };
  }

  /** The same thing was asked for by hand again: one quiet card offers to keep it, so the next time takes no turn. */
  function offer(conv, { said, times }) {
    thread.card(conv, { offer: true, said: String(said).slice(0, 200), times, text: `這件事動手做過 ${times} 次了，可以留成動作。` });
  }

  function post(pathname, body) {
    if (pathname === '/api/actions/line') return line(body);
    if (pathname === '/api/actions/undo') return undo(body);
    return null;
  }

  return { post, offer, taught };
}

module.exports = { createActionPage, toldOf };
