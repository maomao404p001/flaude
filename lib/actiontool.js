/**
 * The action system on the server: act, repeat, function. Claude does a change once by hand; kept as an action
 * (a run.js with blanks), it is run again on any project without being thought out again. Three tools reach
 * here from the MCP server a work conversation's claude is started with (lib/htmlmcp.js): Actions lists the
 * library, Act runs one on a project, Keep saves a new one once the gate (lib/actionkeep.js) has seen it
 * reproduce the change just made by hand. The page's own sheet runs an action through the same `apply`.
 *
 * When a turn begins in a work conversation, the project's state is snapshotted (lib/gitsnap.js): that is the
 * "before" Keep replays on. Every run and every keep is a line in the project's ledger (lib/ledger.js).
 */
const fs = require('fs');
const os = require('os');
const say = require('./actionsay.js');
const path = require('path');
const { checkMeta, checkValues, lineOf, MAX_RUN } = require('./actions');
const { checkKeep } = require('./actionkeep');

// How long a turn waits for the picture of its project before it goes on without one. A picture takes about a
// tenth of a second; one that takes longer than this is of a folder too large to wait on at every turn.
const READY_MS = 3000;
// How alike two sentences must be (their values aside) to be the same thing asked again.
const SAME_ASKED = 0.75;
const TURNS_HELD = 8;
// A project's store keeps the states of its last turn starts and nothing older; it is cleared of the rest now and then.
const TREES_KEPT = 24;
const PRUNE_EVERY = 10;
const MAX_LISTED = 60;
const SHOWN = 30;

const said = (text, isError = false) => ({ status: 200, result: { content: [{ type: 'text', text }], isError } });
const failed = (text) => said(text, true);
const sameDir = (a, b) => (process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b);
// No folder is no folder: the real path of '' would be wherever this process was started.
const realOf = (dir) => { if (!dir) return ''; try { return fs.realpathSync(dir); } catch { return ''; } };

const changeLine = (one) => `${one.path}${one.status === 'A' ? ' (new)' : one.status === 'D' ? ' (removed)' : ''}${one.added || one.removed ? ` +${one.added} −${one.removed}` : ''}`;

/**
 * @param {object} deps
 * @param {object} deps.library lib/actions.js  @param {object} deps.ledger lib/ledger.js  @param {object} deps.snaps lib/gitsnap.js
 * @param {object} deps.runner lib/actionrun.js  @param {(key:string)=>string|undefined} deps.convOf the conversation a tool key is of
 * @param {(conv:string, toolUseId:string, fields:object)=>void} deps.attach puts fields on the tool line
 * @param {(conv:string)=>string} deps.folderOf a work conversation's folder, '' for a chat
 * @param {(dir:string)=>Promise<boolean>} deps.known whether a folder is a project Flaude already knows
 * @param {(conv:string, what:{said:string, times:number})=>void} [deps.onRepeat] a change was made by hand that was asked for before
 */
function createActionTool({ library, ledger, snaps, runner, convOf, attach, folderOf, known, onRepeat = () => {}, readyMs = READY_MS }) {
  // Per conversation: the sentence of its latest turn, and the snapshots taken as its last turns began.
  let turns = {};
  let lastItem = {};
  let queues = {};
  // Per folder: the trees of its last turn starts (the only ones Keep may replay on), and how many were taken.
  let kept = {};
  let taken = {};
  // Per conversation: the turn that has begun and not ended, whether an action was run or kept in it, and its mode as last heard.
  let open = {};
  // The folders whose store has been opened since the start, and the turns that went on without their picture.
  let warmed = {};
  let lateTurns = [];
  // The folders whose picture was not taken in time the last time one was waited for.
  let slow = {};
  let acted = {};
  let modes = {};
  const keyOf = (dir) => (process.platform === 'win32' ? dir.toLowerCase() : dir);

  /** The state as a turn begins; the first time for a folder and every few turns after, its store drops what is older. */
  async function startOf(dir) {
    const snap = await snaps.snapshot(dir);
    if (!snap.ok) return snap;
    const key = keyOf(dir);
    const list = (kept[key] || []).filter((tree) => tree !== snap.tree).concat(snap.tree).slice(-TREES_KEPT);
    kept = { ...kept, [key]: list };
    taken = { ...taken, [key]: (taken[key] || 0) + 1 };
    if (taken[key] % PRUNE_EVERY !== 1) return snap;
    const cleared = await snaps.prune(snap.repo, list).catch(() => null);
    if (cleared && cleared.ok) kept = { ...kept, [key]: cleared.kept };
    // A store that had to be removed whole has no state of this turn either.
    return cleared && cleared.ok && !cleared.kept.includes(snap.tree) ? { ok: false, why: 'this project is too large for Flaude to keep its states' } : snap;
  }

  /** States that are not a turn's start but must outlive the next clearing of the store. */
  function hold(dir, trees) {
    const key = keyOf(dir);
    kept = { ...kept, [key]: (kept[key] || []).filter((tree) => !trees.includes(tree)).concat(trees).slice(-TREES_KEPT) };
  }

  /** One thing at a time in one folder: a run and the snapshots around it are not mixed with another's. */
  function inTurn(dir, job) {
    const key = keyOf(dir);
    const next = (queues[key] || Promise.resolve()).then(job, job);
    queues = { ...queues, [key]: next.catch(() => undefined) };
    return next;
  }

  /**
   * A turn is over. What it changed by hand (no action run or kept in it) is a line in the ledger: the sentence,
   * the files, how many lines; it is what the sheet offers to keep as an action. Nobody waits on it.
   */
  function endOf(conv) {
    const turn = open[conv];
    if (!turn) return;
    const { [conv]: over, ...rest } = open;
    open = rest;
    const viaAction = Boolean(acted[conv]);
    inTurn(turn.dir, async () => {
      const pre = await turn.taking;
      if (!pre.ok || viaAction || lateTurns.includes(turn) || !turn.said.trim()) return;
      const post = await snaps.snapshot(turn.dir);
      if (!post.ok || post.tree === pre.tree) return;
      const changed = await snaps.changes(pre.repo, pre.tree, post.tree);
      if (changed.length === 0) return;
      const sum = (key) => changed.reduce((all, one) => all + (one[key] || 0), 0);
      // Asked for by hand once before in much the same words: this is the moment it is worth keeping as an action.
      // It is offered that once; a person who let it pass is not asked again each time.
      const asked = say.recognise(turn.said).bare;
      const times = ledger.read(turn.dir).filter((line) => line.action === null && typeof line.said === 'string' && say.alike(asked, say.recognise(line.said).bare) >= SAME_ASKED).length;
      ledger.append(turn.dir, { said: turn.said, action: null, changed: changed.map((one) => one.path), added: sum('added'), removed: sum('removed'), tree: pre.tree, conv });
      if (times === 1) onRepeat(conv, { said: turn.said, times: 2 });
    }).catch(() => undefined);
  }

  /** A turn begins in a work conversation: its sentence is remembered and the project's state is snapshotted. */
  function beginOf(data) {
    if (lastItem[data.conv] === data.item.id) return;
    const dir = realOf(folderOf(data.conv));
    if (!dir) return;
    // The sentence before it had no quiet moment of its own (it was waiting in line): that turn ends here.
    endOf(data.conv);
    lastItem = { ...lastItem, [data.conv]: data.item.id };
    acted = { ...acted, [data.conv]: false };
    const asked = Date.now();
    const inTime = (snap) => { if (Date.now() - asked <= readyMs) { const { [keyOf(dir)]: was, ...rest } = slow; slow = rest; } return snap; };
    const taking = inTurn(dir, () => startOf(dir)).then(inTime, (err) => ({ ok: false, why: err.message }));
    const turn = { said: String(data.item.text || '').slice(0, 400), dir, taking };
    turns = { ...turns, [data.conv]: (turns[data.conv] || []).concat(turn).slice(-TURNS_HELD) };
    open = { ...open, [data.conv]: turn };
  }

  /** What the workspace announces: a sentence that starts a turn, and a conversation going quiet, which ends it. */
  function onEvent(type, data) {
    if (type === 'item' && data && data.item && data.item.kind === 'user' && !data.item.queued) { beginOf(data); return; }
    if (type !== 'conv' || !data || !data.id || typeof data.mode !== 'string') return;
    warm(data.id);
    const was = modes[data.id];
    modes = { ...modes, [data.id]: data.mode };
    if (was !== undefined && was !== 'idle' && data.mode === 'idle') endOf(data.id);
  }

  /**
   * What a turn waits for before Claude is given its sentence: everything begun earlier in its folder (an action
   * of the person's own that is still writing) and, behind that in the same line, the picture of the project as
   * the turn finds it. Claude's first edit can then never be in that picture: a turn whose picture already held
   * its change looked like one that changed nothing, and no line was written for it.
   * Not for ever: a store that does not answer, or a folder too large to picture in a moment, does not hold a
   * conversation up. Past the limit the turn goes on, and is marked: its picture may be late, so nothing is
   * concluded from it (no line in the ledger). A folder that was too slow is not waited on again until a picture
   * of it has been taken in time: the wait is paid once, not at every turn.
   */
  function ready(conv) {
    const turn = open[conv];
    if (!turn) return Promise.resolve();
    const key = keyOf(turn.dir);
    const giveUp = () => { lateTurns = lateTurns.concat(turn).slice(-TURNS_HELD); slow = { ...slow, [key]: true }; };
    if (slow[key]) { giveUp(); return Promise.resolve(); }
    let timer = null;
    const late = new Promise((resolve) => { timer = setTimeout(() => { giveUp(); resolve(); }, readyMs); if (timer.unref) timer.unref(); });
    return Promise.race([turn.taking, late]).then(() => clearTimeout(timer));
  }

  /** A work tile is there: its project's store is opened and filled now, not under the first thing asked there. */
  function warm(conv) {
    const dir = realOf(folderOf(conv));
    if (!dir || warmed[keyOf(dir)]) return;
    // Not a person's whole home folder or a drive: a tile opened there before a project is chosen is no project.
    if (dir === realOf(os.homedir()) || path.dirname(dir) === dir) return;
    warmed = { ...warmed, [keyOf(dir)]: true };
    inTurn(dir, () => snaps.snapshot(dir)).catch(() => undefined);
  }

  /** Whether a turn is running or waiting in a conversation: then its line goes to Claude like any other. */
  const busy = (conv) => Boolean(open[conv]) || (modes[conv] !== undefined && modes[conv] !== 'idle');

  /**
   * A run from the tile's line taken back: only the files it changed, and of those only the ones still as it left them.
   * @returns {Promise<{ok:true, back:string[], left:string[]}|{ok:false, error:string}>}
   */
  function takeBack(asked, { before, after }) {
    // The folder as the disk spells it, as everything kept here is: the tile may have it through a link.
    const dir = realOf(asked);
    const still = kept[keyOf(dir)] || [];
    if (!still.includes(before) || !still.includes(after)) return Promise.resolve({ ok: false, error: '太久以前了，Flaude 手上已經沒有它改之前的樣子' });
    return inTurn(dir, async () => ({ ok: true, ...(await snaps.putBack(dir, before, after)) })).catch((err) => ({ ok: false, error: err.message }));
  }

  const saidIn = (conv) => { const held = turns[conv] || []; return held.length ? held[held.length - 1].said : ''; };

  /** The folder a call is about: the one it names, else the conversation's own; it must be a project Flaude knows. */
  async function targetOf(conv, folder) {
    const asked = typeof folder === 'string' && folder.trim() ? path.resolve(folder.trim()) : folderOf(conv);
    const dir = asked ? realOf(asked) : '';
    if (!dir || !fs.statSync(dir).isDirectory()) return { error: asked ? `There is no folder ${asked}.` : 'This conversation has no project folder; say which with `folder`.' };
    if (!(await known(dir))) return { error: `${dir} is not a project Flaude knows (one it has a work tile on, or on its list of projects). Nothing was run.` };
    return { dir };
  }

  /** A run that failed leaves nothing behind where a snapshot was taken: the files are put back from it. */
  async function undo(pre, ran) {
    if (!pre.ok) return ran.changed.length ? ` Flaude had no snapshot of the project (${pre.why}), so what was already written stays: ${ran.changed.slice(0, SHOWN).join(', ')}.` : '';
    try {
      const back = await snaps.restore(pre.repo, pre.tree);
      return back.length ? ` The project's files were put back as they were (${back.length}).` : ' Nothing in the project was changed.';
    } catch (err) { return ` Flaude could not put the files back (${err.message}); look at git status.`; }
  }

  /**
   * One action run on one folder, with its ledger line. Used by Act and by the page's sheet.
   * @param {{name:string, values:object, dir:string, said?:string, mustUndo?:boolean}} ask  dir: already checked to be a known project
   * @returns {Promise<{ok:true, action:object, values:object, changed:Array, note:string}|{ok:false, error:string}>}
   */
  function apply({ name, values: raw, dir, said: sentence = '', mustUndo = false, held = false }) {
    const action = library.read(name);
    if (!action) return Promise.resolve({ ok: false, error: `There is no action called ${String(name).slice(0, 60)}.` });
    const values = checkValues(action, raw);
    if (!values.ok) return Promise.resolve({ ok: false, error: values.error });
    // held: the caller already has this folder's turn (inFolder), and runs it there.
    return (held ? (job) => job() : (job) => inTurn(dir, job))(async () => {
      const pre = await snaps.snapshot(dir);
      // A run nobody watches (the tile's line) is not made where it could not be taken back.
      if (mustUndo && !pre.ok) return { ok: false, error: `no snapshot of the project (${pre.why})` };
      const ran = await runner.run({ runFile: action.runFile, dir, params: values.value });
      if (!ran.ok) return { ok: false, error: `${action.name} did not finish: ${ran.error}.${await undo(pre, ran)}` };
      const post = pre.ok ? await snaps.snapshot(dir) : pre;
      const changed = post.ok ? await snaps.changes(pre.repo, pre.tree, post.tree) : ran.changed.map((file) => ({ path: file, status: 'M', added: 0, removed: 0 }));
      // A blank left empty is not a value that was given: the ledger line says what was.
      const filled = Object.fromEntries(Object.entries(values.value).filter(([, value]) => value !== ''));
      const line = changed.length > 0 ? ledger.append(dir, { said: sentence, action: action.name, params: filled, changed: changed.map((one) => one.path) }) : null;
      // The states around the run stay readable for a while: a run from the tile's line can be taken back.
      const around = pre.ok && post.ok ? { repo: pre.repo, before: pre.tree, after: post.tree } : null;
      if (around) hold(dir, [around.before, around.after]);
      return { ok: true, action, values: values.value, changed, note: ran.note, around, when: line ? line.when : '' };
    });
  }

  /**
   * Something other than a kept action done to a folder from the line (a replayed commit): the same states are
   * taken around it, so it is taken back the same way. The caller holds the folder's turn (inFolder).
   * @param {string} dir  @param {()=>Promise<{ok:boolean, error?:string}>} job
   */
  async function guarded(dir, job) {
    const pre = await snaps.snapshot(dir);
    if (!pre.ok) return { ok: false, error: `no snapshot of the project (${pre.why})` };
    const ran = await job().catch((err) => ({ ok: false, error: err.message }));
    if (!ran.ok) { await snaps.restore(pre.repo, pre.tree).catch(() => []); return ran; }
    const post = await snaps.snapshot(dir);
    if (!post.ok) { await snaps.restore(pre.repo, pre.tree).catch(() => []); return { ok: false, error: `no snapshot of the project (${post.why})` }; }
    hold(dir, [pre.tree, post.tree]);
    return { ...ran, ok: true, changed: await snaps.changes(pre.repo, pre.tree, post.tree), around: { before: pre.tree, after: post.tree } };
  }

  function listCall(args) {
    const words = typeof args.query === 'string' ? args.query.toLowerCase().split(/\s+/).filter(Boolean) : [];
    const all = library.list();
    const fits = (one) => words.length === 0 || words.some((word) => `${one.name} ${one.says} ${one.where || ''}`.toLowerCase().includes(word));
    const found = all.filter(fits).slice(0, MAX_LISTED);
    if (all.length === 0) return said('No actions are kept yet. After a change someone could want again, keep it with Keep.');
    if (found.length === 0) return said(`None of the ${all.length} actions matches; call Actions without a query to see all.`);
    return said(found.map(lineOf).join('\n'));
  }

  async function actCall(conv, tool, args) {
    const target = await targetOf(conv, args.folder);
    if (target.error) return failed(target.error);
    const action = library.read(args.name);
    if (action) attach(conv, tool, { act: { name: action.name, says: action.says, file: action.runFile } });
    const done = await apply({ name: args.name, values: args.params, dir: target.dir, said: saidIn(conv) });
    if (!done.ok) return failed(done.error);
    acted = { ...acted, [conv]: true };
    if (done.changed.length === 0) return said(`${done.action.name} ran and changed nothing.${done.note ? ` ${done.note}` : ''}`);
    const lines = done.changed.slice(0, SHOWN).map(changeLine);
    return said([`Applied ${done.action.name} to ${target.dir}. Changed:`, ...lines, done.changed.length > SHOWN ? `and ${done.changed.length - SHOWN} more` : '', done.note].filter(Boolean).join('\n'));
  }

  /** The snapshots Keep may replay on: those taken as this conversation's turns began in that folder, the latest first. */
  async function beforeTrees(conv, dir) {
    const held = await Promise.all((turns[conv] || []).filter((turn) => sameDir(turn.dir, dir)).map((turn) => turn.taking));
    const still = kept[keyOf(dir)] || [];
    const trees = held.filter((snap) => snap.ok && still.includes(snap.tree)).map((snap) => snap.tree).reverse();
    const why = held.filter((snap) => !snap.ok).map((snap) => snap.why).pop();
    return trees.length ? { trees: trees.filter((tree, n) => trees.indexOf(tree) === n) }
      : { error: `Flaude has no snapshot of this project from when a turn began${why ? ` (${why})` : ''}, so there is nothing to replay the action on. It was not kept.` };
  }

  function checkKeepArgs(args) {
    const meta = checkMeta({ name: args.name, says: args.says, params: args.params, where: args.where });
    if (!meta.ok) return meta;
    if (library.read(meta.value.name)) return { ok: false, error: `There is already an action called ${meta.value.name}; give this one another name.` };
    if (typeof args.run !== 'string' || !args.run.trim() || Buffer.byteLength(args.run) > MAX_RUN) return { ok: false, error: 'run is the text of run.js, at most 64 KB.' };
    const unused = meta.value.params.find((one) => !new RegExp(`\\b${one.name}\\b`).test(args.run));
    if (unused) return { ok: false, error: `run.js never uses the blank ${unused.name}: a blank must decide something, or it is not a blank.` };
    const values = checkValues(meta.value, args.values);
    return values.ok ? { ok: true, value: { meta: meta.value, values: values.value, run: args.run } } : values;
  }

  async function keepCall(conv, tool, args) {
    const checked = checkKeepArgs(args);
    if (!checked.ok) return failed(`Not kept. ${checked.error}`);
    const { meta, values, run } = checked.value;
    const target = await targetOf(conv, args.folder);
    if (target.error) return failed(target.error);
    const before = await beforeTrees(conv, target.dir);
    if (before.error) return failed(before.error);
    const gate = await inTurn(target.dir, async () => {
      let last = null;
      // The latest turn's start first; a change made a turn or two ago is found by going back.
      for (const tree of before.trees) {
        last = { ...(await checkKeep({ snaps, runner, dir: target.dir, before: tree, run, values })), tree };
        if (!last.nothing) return last;
      }
      return last;
    });
    if (!gate.ok) return failed(`Not kept. ${gate.error}`);
    const saved = library.save({ meta, run });
    if (!saved.ok) return failed(`Not kept. ${saved.error}`);
    // The state it was replayed on says which hand-made change this is: that one is no longer waiting to be kept.
    ledger.append(target.dir, { said: saidIn(conv), action: meta.name, params: values, changed: gate.changed, kept: true, tree: gate.tree });
    acted = { ...acted, [conv]: true };
    attach(conv, tool, { act: { name: meta.name, says: meta.says, file: saved.value.runFile, kept: true } });
    return said(`Kept as ${meta.name}: replayed on the state before the change it reproduced it exactly (${gate.changed.length} file${gate.changed.length === 1 ? '' : 's'}).`);
  }

  /** @returns {Promise<{status:403}|{status:200, result:{content:Array, isError:boolean}}>} */
  async function call({ key, toolUseId, tool, args }) {
    const conv = typeof key === 'string' ? convOf(key) : undefined;
    if (!conv) return { status: 403 };
    const given = args && typeof args === 'object' && !Array.isArray(args) ? args : {};
    const id = typeof toolUseId === 'string' ? toolUseId : '';
    try {
      if (tool === 'Actions') return listCall(given);
      if (tool === 'Act') return await actCall(conv, id, given);
      if (tool === 'Keep') return await keepCall(conv, id, given);
      return failed('No such tool.');
    } catch (err) { return failed(`Flaude could not do that: ${err.message}`); }
  }

  /** Resolves when nothing is running or being snapshotted (tests wait on it where a person's Claude takes its time). */
  const idle = () => Promise.all(Object.values(queues)).then(() => undefined);

  return { call, apply, onEvent, saidIn, targetOf, busy, ready, takeBack, idle, guarded, inFolder: (dir, job) => inTurn(realOf(dir), job) };
}

module.exports = { createActionTool, changeLine };
