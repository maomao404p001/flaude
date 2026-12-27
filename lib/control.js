/**
 * The control channel of one conversation: what its claude process asks (a permission, a question, a
 * plan), what it says about itself (its commands, its permission mode, a compaction, a clear, the
 * subscription's limits), and what Flaude tells it (an answer, another permission mode).
 * The conversation owns the items and the saved state; this keeps only what lives as long as the asking.
 */
const { askFields, answerFor, readCommands, formOf } = require('./asks');
const { MODES } = require('./claude');
const { wan } = require('./baggage');
const { menuCommands } = require('./pickers');

// Claude Code's own name for asking every time, where it is told (it is started with "manual").
const TOLD_AS = { manual: 'default' };
const HANDLED = ['ask', 'control', 'askGone', 'answer', 'status', 'compact', 'reset', 'limits', 'tasks'];

/**
 * @param {object} deps
 * @param {()=>object|null} deps.proc the claude process of the conversation right now, if it has one
 * @param {()=>object} deps.get the conversation's saved state  @param {(patch:object)=>void} deps.set
 * @param {(fields:object)=>object} deps.addItem  @param {(id:string, patch:object)=>void} deps.patchItem
 * @param {()=>Array} deps.items  @param {(type:string, data:any)=>void} deps.emit  @param {()=>void} deps.announce
 * @param {()=>void} [deps.onAsk] something is asked of the person
 * @param {(askId:string)=>void} [deps.onAskOver] it is answered or taken back, also when its item is no longer in the thread
 */
function createControl({ proc, get, set, addItem, patchItem, items, emit, announce, onAsk, onAskOver = () => {} }) {
  let asks = {};
  let commands = [];
  let listed = null;
  let terminalOnly = [];
  let tasks = 0;
  // The same count as claude last gave it, kept past the end of a round: what still runs holds the process.
  let background = 0;
  let status = '';
  let initId = '';
  // The process id claude reports for itself: through a shell shim it is not the id Flaude spawned.
  let realPid = 0;
  // A change of mode asked of claude and not yet answered: refused, the tile goes back to what it showed.
  let modeAsked = { id: '', was: '' };
  // A no that stops the round: claude ends it with an error that is no error.
  let refused = false;

  /** A test's stand-in for claude may know nothing of the control channel; a real one always does. */
  const tell = (request) => { const now = proc(); return now && typeof now.control === 'function' ? now.control(request) : ''; };

  /** Another process is the conversation's now: what was known of the one before is not true of it. */
  function swapped() {
    realPid = 0;
    background = 0;
  }

  /** A process has just been started: it is asked once what commands it has. */
  function started() {
    swapped();
    initId = tell({ subtype: 'initialize' });
  }

  /** While a tool is asked about, its own line in the thread stands back: the question shows the same thing. */
  function markTool(op, asked) {
    const item = op && op.toolUseId ? items().find((it) => it.kind === 'tool' && it.toolId === op.toolUseId) : null;
    if (item) patchItem(item.id, { asked });
  }

  function close(askId, state) {
    const item = items().find((it) => it.kind === 'ask' && it.askId === askId && it.state === 'open');
    const { [askId]: gone, ...rest } = asks;
    asks = rest;
    markTool(gone, false);
    if (item) patchItem(item.id, { state, until: Date.now() });
    onAskOver(askId);
  }

  /** The round is over or the process is gone: nothing still open can be answered. */
  function closeAll() {
    items().filter((it) => it.kind === 'ask' && it.state === 'open').forEach((it) => patchItem(it.id, { state: 'gone', until: Date.now() }));
    Object.values(asks).forEach((op) => markTool(op, false));
    asks = {};
    tasks = 0;
    status = '';
  }

  /** What claude listed, without what only a terminal can do: the two come in separate rows, in either order. */
  function tellCommands() {
    if (!listed) return;
    commands = menuCommands(readCommands(listed, terminalOnly));
    emit('commands', commands);
  }

  /**
   * The tile's mode becomes `mode`. Going into a plan remembers what it was before (kept with the
   * conversation), so an approved plan goes on in that and never in something looser.
   */
  function showMode(mode) {
    const was = get().permMode;
    if (mode === was) return;
    set({ permMode: mode, ...(mode === 'plan' ? { planFrom: was } : {}) });
  }

  function onAnswer(op) {
    if (op.requestId && op.requestId === modeAsked.id) {
      const { was } = modeAsked;
      modeAsked = { id: '', was: '' };
      if (!op.ok) { addItem({ kind: 'error', text: '權限模式沒有換成功，還是原本的' }); set({ permMode: was }); }
      return;
    }
    if (!op.ok || op.requestId !== initId) return;
    if (Number.isInteger(op.response.pid) && op.response.pid > 0) realPid = op.response.pid;
    listed = op.response;
    tellCommands();
  }

  function onOp(op) {
    if (op.op === 'ask') {
      asks = { ...asks, [op.requestId]: op };
      markTool(op, true);
      addItem(askFields(op));
      announce();
      if (onAsk) onAsk();
    } else if (op.op === 'control') {
      const now = proc();
      if (now && typeof now.refuse === 'function') now.refuse(op.requestId, 'This host does not handle that request.');
    } else if (op.op === 'askGone') { close(op.requestId, 'gone'); announce(); }
    else if (op.op === 'answer') onAnswer(op);
    else if (op.op === 'status') {
      status = op.status;
      if (op.permMode && op.permMode !== get().permMode) showMode(op.permMode); else announce();
    } else if (op.op === 'compact') {
      addItem({ kind: 'line', relay: true, text: `已壓縮 · 行李 ${wan(op.pre)} → ${wan(op.post)}` });
      set({ baggage: op.post });
    } else if (op.op === 'reset') {
      // Claude Code begins a new session under a new id (its next init row says which); what was said before fades.
      addItem({ kind: 'line', text: '已清空，從這裡重新開始' });
      set({ turns: 0, baggage: 0, lastMsgId: '', era: get().era + 1 });
    } else if (op.op === 'limits') emit('limits', op.limits);
    else if (op.op === 'tasks') { tasks = op.count; background = op.count; announce(); }
  }

  /** @param {{model?:string, permMode?:string, terminalOnly?:string[]}} op the init row of a turn */
  function onInit(op) {
    if (op.terminalOnly && op.terminalOnly.join() !== terminalOnly.join()) { terminalOnly = op.terminalOnly; tellCommands(); }
    if (op.model && op.model !== get().model) set({ model: op.model });
    if (op.permMode && !get().chat) showMode(op.permMode);
  }

  /**
   * @param {string} askId  @param {{choice:string, text?:string, answers?:string[][]}} pick
   * @returns {{ok:true}|{error:string}}
   */
  function answer(askId, pick) {
    const op = asks[askId];
    const now = proc();
    if (!op || !now) return { error: '這個問題已經不在了' };
    const built = answerFor(op, pick);
    if (!built) return { error: '這個回答不對' };
    now.respond(op.requestId, built.response);
    const item = items().find((it) => it.kind === 'ask' && it.askId === askId);
    const { [askId]: done, ...rest } = asks;
    asks = rest;
    // until: from here on it is work again, not waiting on the person (lib/roundend.js).
    if (item) patchItem(item.id, { state: built.state, said: built.said, until: Date.now() });
    onAskOver(askId);
    if (built.response.interrupt) refused = true;
    markTool(op, false);
    // Claude Code leaves a plan for asking every time; the tile goes back to what it was set to before planning.
    if (formOf(op.tool) === 'plan' && built.state === 'allowed') {
      const backTo = MODES.includes(get().planFrom) && get().planFrom !== 'plan' ? get().planFrom : 'manual';
      tell({ subtype: 'set_permission_mode', mode: TOLD_AS[backTo] || backTo });
      set({ permMode: backTo });
    } else announce();
    return { ok: true };
  }

  /** @returns {{ok:true}|{error:string}} */
  function setMode(mode) {
    if (!MODES.includes(mode)) return { error: '沒有這種權限模式' };
    if (get().chat) return { error: '聊天只能讀檔和查資料，沒有權限模式可以換' };
    const was = get().permMode;
    const id = tell({ subtype: 'set_permission_mode', mode: TOLD_AS[mode] || mode });
    if (id) modeAsked = { id, was };
    showMode(mode);
    return { ok: true };
  }

  /** Whether this round was stopped by a no; asked once, at the round's end. */
  function endedByNo() {
    const was = refused;
    refused = false;
    return was;
  }

  return { started, onOp, onInit, answer, setMode, closeAll, endedByNo, handles: (op) => HANDLED.includes(op.op),
    pid: () => realPid, asking: () => Object.keys(asks).length, commands: () => commands, tasks: () => tasks, background: () => background, swapped, status: () => status };
}

module.exports = { createControl };
