/**
 * The conversation the person sees: one list of items, fed by a claude process that may be swapped
 * underneath it (relay) or closed when idle and resumed later. All state lives inside create().
 *
 * mode: 'idle' (waiting for the person) · 'chat' (claude is answering) · 'relay' (changing conversations)
 *       · 'pack' (writing, out of sight, what to take to a work conversation)
 */
const crypto = require('crypto');
const { interpretRow, clip } = require('./rows');
const { nextAgent, agentTarget, isAgentOp, stillRunning } = require('./subagents');
const { ownAnswer, modelAsked, limitHop } = require('./pickers');
const { levelOf, wan, shouldRelay, RETRY_AFTER_TURNS } = require('./baggage');
const { createRelay } = require('./relay');
const { buildQuoted, buildCarried } = require('../public/md.js');
const { typedOf } = require('../public/preview.js');
const { buildReviewPrompt } = require('./others');
const { withContext } = require('./chat');
const { isUuid } = require('./claude');
const { HANDOFF_PROMPT, usable } = require('./handoff');
const { createControl } = require('./control');
const { createBang, withShell } = require('./bang');
const { onwardOf } = require('./onward');
const { endOf } = require('./roundend');
const { madeAt } = require('../public/live.js');
const Job = require('./job');

// Flaude says 繼續 by itself at most this many times in a row; then it waits for the person (lib/onward.js).
const ONWARD_MAX = 10;

// How long a tool took: from when its line was written (the id carries the time) to its result.
const tookSince = (item) => {
  const made = /^i([0-9a-z]+)-/.exec(item.id);
  return made ? Math.max(0, Date.now() - parseInt(made[1], 36)) : undefined;
};

// The tools whose output can be a test run.
const RUN_TOOLS = ['Bash', 'PowerShell'];

/** The Html documents and the Look screenshots shown in these items. */
const renderIds = (items) => items.filter((it) => it.html).flatMap((it) => [it.html.id]
  .concat(Array.isArray(it.html.shots) ? it.html.shots.map((shot) => shot && shot.id) : [])).filter((id) => typeof id === 'string');
const { runShell: realShell, findBash } = require('./shell');

const ASKING_TOOLS = ['AskUserQuestion', 'ExitPlanMode'];

const MAX_ITEMS = 400;
// The keys of the sentences last sent from a phone (public/phoneout.js).
const MAX_KEYS = 200;
// A card with something still out in a copy (lib/trywork.js) is followed there until that is taken or dropped: it does not fall off.
const isOut = (item) => Array.isArray(item.picks) && Object.values(item.states || {}).some((state) => state.live || ['work', 'merge', 'ready'].includes(state.s));
/** The same card in a fork: what went out is told only to the conversation that sent it, so here it is not followed. */
const unfollowed = (item) => { if (!isOut(item)) return item; const { states, ...card } = item; return card; };
/** The end of a thread, and what falls off it. */
function trimmed(all) {
  const old = all.slice(0, Math.max(0, all.length - MAX_ITEMS));
  return { items: old.filter(isOut).concat(all.slice(-MAX_ITEMS)), off: old.filter((item) => !isOut(item)) };
}
// What Claude Code writes by itself where a round was cut off: nobody asked for it, and it answers nothing.
const NOT_ASKED = 'No response requested.';
const isText = (op) => op.op === 'textDelta' || op.op === 'textFull';
const EMPTY = { cwd: '', chat: false, sessionId: null, started: false, turns: 0, baggage: 0, lastMsgId: '', era: 0,
  relay: '', blockedUntilTurn: 0, baton: '', forkOf: '', permMode: 'auto', planFrom: '', model: '', nextModel: '', working: '', job: null, receipt: null, spent: false, items: [] };

/**
 * A piece of work left waiting whose last words are its 做完 is there to take: that round was one claude began by
 * itself, and was not read as a round of the work before such rounds were.
 */
function doneAsWritten(st) {
  const last = (st.items || []).filter((it) => it.kind === 'text').pop();
  if (!st.job || st.job.state !== 'wait' || !last || Job.verdictOf(last.text, last.text) !== 'done') return st;
  return { ...st, job: { ...st.job, state: 'review', done: Job.readJob([last.text]).done } };
}

function createConversation(deps) {
  const { spawnClaude, emit, store, others, saveBaton, relayAt, homeDir, chatDir, scout, keepImage, holdImage = () => {}, freeImage = () => {}, loadImage = () => null, onQuiet, onAsk,
    batonTimeoutMs = 90000, drainTimeoutMs = 15000, handoffTimeoutMs = 90000, idleMs = 600000, onwardMs = 3000, newId = crypto.randomUUID,
    runShell = realShell, shellOf = () => findBash(process.env), dropRenders = () => {}, beforeRound = null, accounts = null } = deps;

  const loaded = store.load();
  // Chat is where a new Flaude starts. A conversation saved in a folder (also one saved before chat existed) stays there.
  const startInChat = Boolean(chatDir) && ('chat' in loaded ? loaded.chat === true : !('cwd' in loaded));
  let st = doneAsWritten({ ...EMPTY, cwd: homeDir, ...loaded, chat: startInChat });
  const sameDir = (a, b) => String(a).replace(/[\\/]+$/, '').toLowerCase() === String(b).replace(/[\\/]+$/, '').toLowerCase();
  let mode = 'idle';
  let setup = 'checking';
  let active = null;
  // Processes let go of and not gone yet, by key: each with the ids it goes by and its session (lib/leftover.js).
  let left = {};
  let pending = [];
  let inflight = null;
  // When the round going on now began.
  let roundAt = 0;
  // The last thing on the thread before it: what the round did comes after this one.
  let roundAfter = '';
  // Its questions that fell off the thread since: how long they were waited on still counts (lib/roundend.js).
  let asksOff = [];
  // The sentence of a round that has begun and is not yet with claude: it waits for beforeRound.
  let holding = null;
  let streamed = {};
  let stopping = false;
  // The line last written to claude that it has not said back yet (lib/claude.js): until then, a round that ends is not that line's.
  let awaiting = '';
  let packing = null;
  let counter = 0;
  let idleTimer = null;
  // The answer just ended by saying what it does next: a 繼續 follows it when the round is over (lib/onward.js).
  let onwardDue = '';
  let onwardRun = 0;
  let onwardTimer = null;
  // The round a piece of work was ended or taken in: nothing is said by itself when it is over (lib/job.js).
  let quietRound = null;
  // Whether this round has put any words of claude's on the page (a command answered by Claude Code itself has none).
  let spoke = false;
  // What claude guesses the person says next, shown in the empty line while it is their turn. Not kept on disk.
  let hint = '';

  const publicState = () => ({ cwd: st.cwd, chat: st.chat, turns: st.turns, baggage: st.baggage, level: levelOf(st.baggage),
    mode, relay: mode === 'relay' ? 'running' : st.relay, era: st.era, queued: pending.length,
    relayAt, setup, models: others.names(), permMode: st.permMode, model: st.model,
    asking: control.asking(), tasks: control.tasks(), doing: control.status(), shell: Boolean(bang && bang.running()), hint, job: st.job || null, receipt: st.receipt || null,
    // Its last round ended as the account it stays on was spent (lib/accounts.js staying): lib/checks.js sets it going again.
    ...(st.spent ? { spent: true } : {}) });
  const snapshot = () => ({ state: publicState(), items: st.items, others: others.snapshot() });

  // A piece of work counts its steps and keeps the last one, for a 健檢's bar (public/checkface.js); told at most every few seconds.
  const STEP_TELL_MS = 3000;
  let stepToldAt = 0;
  function countStep(op) {
    const step = `${op.name} ${String(op.summary || '').replace(/\s+/g, ' ')}`.trim().slice(0, 80);
    st = { ...st, job: { ...st.job, steps: (st.job.steps || 0) + 1, step } };
    if (Date.now() - stepToldAt < STEP_TELL_MS) return;
    stepToldAt = Date.now();
    announce();
  }
  const announce = () => emit('state', publicState());

  function setState(patch) {
    st = { ...st, ...patch };
    announce();
  }

  function addItem(fields) {
    counter += 1;
    const item = { id: `i${Date.now().toString(36)}-${counter}`, era: st.era, ...fields };
    // What an Html render showed goes with its line when the line falls off the end of the thread.
    const { items, off } = trimmed(st.items.concat(item));
    st = { ...st, items };
    asksOff = asksOff.concat(off.filter((one) => one.kind === 'ask' && madeAt(one) >= roundAt));
    const gone = renderIds(off);
    if (gone.length) dropRenders(gone);
    emit('item', item);
    return item;
  }

  /**
   * A sentence that waited its turn stands where it was said, among what the turn before went on to do.
   * Where its own turn really begins (after the last thing that turn did) is noted on it, so the page can
   * tell which words answered which sentence (public/answer.js). Nothing is noted when nothing came between.
   */
  function heardAfter(id) {
    const at = st.items.findIndex((item) => item.id === id);
    const last = st.items.reduce((found, item, i) => (item.kind === 'user' && (item.queued || item.id === id) ? found : i), -1);
    return at !== -1 && last > at ? { heardAfter: st.items[last].id } : {};
  }

  function patchItem(id, patch, tell = true) {
    st = { ...st, items: st.items.map((item) => (item.id === id ? { ...item, ...patch } : item)) };
    const item = st.items.find((it) => it.id === id);
    if (tell && item) emit('item', item);
  }

  // The person's own `!` commands (lib/bang.js): set up once the functions it uses exist.
  let bang = null;

  /**
   * A `!` line the person typed in the page. In a chat it is answered in one line: commands run in a work tile.
   * @returns {{ok:true, id:string}|{error:string}}
   */
  function command(text) {
    if (st.chat) {
      const said = addItem({ kind: 'user', text });
      addItem({ kind: 'line', text: '聊天裡不跑指令。指令要在做事的格子裡打（Alt+Shift+Enter 到專案做事）。' });
      save();
      return { ok: true, id: said.id };
    }
    return bang.start(text.replace(/^!\s*/, ''), st.cwd);
  }

  /**
   * The Html tool's frame goes on the tool line that called it (lib/htmltool.js).
   * @returns {boolean} whether that line is here
   */
  function attachHtml(toolUseId, fields) {
    const item = toolUseId ? st.items.slice().reverse().find((it) => it.kind === 'tool' && it.toolId === toolUseId) : null;
    if (!item) return false;
    patchItem(item.id, { html: { ...(item.html || {}), ...fields } });
    save();
    return true;
  }

  /** @param {string|null} resumeId a session to continue  @param {boolean} [forking] continue it under a new id, leaving the first as it is */
  function open(resumeId, forking = false) {
    const key = crypto.randomUUID();
    const id = resumeId || newId();
    // A model asked for with /model goes with this start only: the session keeps it from now on.
    const model = st.nextModel;
    if (model) st = { ...st, nextModel: '' };
    // The account it runs on for as long as it lives (lib/accounts.js).
    const account = accounts ? accounts.current() : '';
    const proc = spawnClaude({ cwd: st.chat ? chatDir : st.cwd, lean: st.chat, mode: st.permMode, sessionId: resumeId ? undefined : id, resume: resumeId || undefined,
      ...(forking ? { fork: true } : {}), ...(model ? { model } : {}), ...(account ? { account } : {}),
      onRow: (row) => onRow(key, row), onExit: (code, why) => onExit(key, code, why) });
    return { key, id, proc, account, resumed: Boolean(resumeId), forking, sawInit: false };
  }

  /** One line written to claude: a sentence of the person's, or one of Flaude's own. */
  function say(session, text, images) {
    const uuid = crypto.randomUUID();
    awaiting = session.proc.replays ? uuid : '';
    session.proc.send(text, images, uuid);
  }

  /** Claude has taken a line up: what comes now is about it. */
  function onHeard(uuid) {
    if (!awaiting || uuid !== awaiting) return;
    awaiting = '';
    if (mode !== 'chat' || !inflight) return;
    patchItem(inflight.itemId, { unheard: false });
    save();
  }

  /** While a line is not taken up yet, the end of a round is the end of another one, and so are Flaude-only words. */
  const notOurs = (op) => Boolean(awaiting) && (op.op === 'done' || (isText(op) && (mode !== 'chat' || op.text.trim() === NOT_ASKED)));

  /** Saving is a convenience for the next start; failing to save must never stop the conversation. */
  function save() {
    try { store.save(st); } catch { /* the page still has everything; the next round saves again */ }
  }

  /** @param {boolean} [unseen] the round was Flaude's own: there is no answer for anyone to have missed */
  function goIdle(unseen = false) {
    const wasBusy = mode !== 'idle' && !unseen;
    mode = 'idle';
    inflight = null;
    streamed = {};
    stopping = false;
    st = { ...st, working: '' };
    save();
    announce();
    const onward = wasBusy && pending.length === 0 ? onwardDue : '';
    onwardDue = '';
    if (onward) goOnward(onward);
    pump();
    armIdle();
    // Nothing left waiting: the round is over, which is when an answer can be unread.
    if (wasBusy && mode === 'idle' && onQuiet) onQuiet();
  }

  const pidsNow = () => (active ? [active.proc.pid, control.pid()].filter(Boolean) : []);

  /** The process is asked to exit. Until it has, it is still known as this conversation's own. */
  function letGo() {
    if (!active) return;
    left = { ...left, [active.key]: { pids: pidsNow(), sessionId: st.sessionId } };
    active.proc.close();
    active = null;
  }

  function armIdle() {
    clearTimeout(idleTimer);
    // A waiting claude process costs memory for nothing; the next message resumes the same session.
    idleTimer = setTimeout(() => {
      if (mode !== 'idle' || !active) return;
      // It would not exit while a command it started still runs (a preview server): it stays, and is looked at again.
      if (control.background() > 0) armIdle(); else letGo();
    }, idleMs);
    if (idleTimer.unref) idleTimer.unref();
  }

  /** A 繼續 of Flaude's own waits a moment above the line (× takes it back), then goes like any sentence. */
  function goOnward(text) {
    // A piece of work handed over counts its own (lib/job.js).
    if (!st.job && onwardRun >= ONWARD_MAX) {
      onwardRun = 0;
      addItem({ kind: 'line', text: `已經自己接著做了 ${ONWARD_MAX} 次，先停在這裡等你` });
      return;
    }
    onwardRun += 1;
    const at = Date.now() + onwardMs;
    // at: when it goes, for the countdown on the page (public/tile.js).
    const item = addItem({ kind: 'user', text, queued: true, auto: true, at });
    pending = pending.concat({ itemId: item.id, text, images: [], at, auto: true });
    save();
  }

  /** What Flaude was going to say by itself is not said: the person spoke, or stopped it. */
  function dropOnward() {
    const own = pending.filter((one) => one.auto).map((one) => one.itemId);
    if (own.length === 0) return false;
    pending = pending.filter((one) => !one.auto);
    st = { ...st, items: st.items.filter((it) => !own.includes(it.id)) };
    // The page drops a bubble only when told the thread without it (lib/workspace.js).
    emit('items', null);
    return true;
  }

  function pump() {
    if (mode !== 'idle' || pending.length === 0) return;
    const wait = (pending[0].at || 0) - Date.now();
    if (wait > 0) {
      clearTimeout(onwardTimer);
      onwardTimer = setTimeout(pump, wait);
      if (onwardTimer.unref) onwardTimer.unref();
      return;
    }
    const [next, ...rest] = pending;
    pending = rest;
    clearTimeout(idleTimer);
    // Another account is in use since this process was started: the same session goes on in a new one, on that.
    if (active && accounts && active.account !== accounts.current() && control.background() === 0) letGo();
    if (!active) {
      const forking = !st.started && Boolean(st.forkOf);
      try { active = open(st.started ? st.sessionId : forking ? st.forkOf : null, forking); } catch (err) {
        patchItem(next.itemId, { queued: false, unsent: true });
        addItem({ kind: 'error', text: clip(`開不了 Claude：${err.message}`, 600) });
        return;
      }
      if (!active.resumed) st = { ...st, sessionId: active.id, started: false };
      control.started();
    }
    inflight = next;
    hint = '';
    spoke = false;
    mode = 'chat';
    beginRound();
    // On disk before claude has it: a start after a cut-off finds what was going on (lib/store.js).
    st = { ...st, spent: false, working: next.itemId, ...(st.job ? { job: { ...st.job, roundAt: Date.now() } } : {}) };
    patchItem(next.itemId, { queued: false, ...heardAfter(next.itemId), ...(active.proc.replays ? { unheard: true } : {}) });
    save();
    announce();
    const session = active;
    const still = () => active === session && inflight === next;
    if (st.chat && scout) {
      // Chat carries no rules or memory index; what is relevant to this one sentence is looked up now.
      const send = (found) => { if (still()) say(session, withContext(found, next.text), next.images); };
      Promise.resolve().then(() => scout({ sentence: next.text, sessionId: session.id })).then(send, () => send(''));
      return;
    }
    // What Flaude did on the person's word since the last sentence is said in front of this one, at the moment
    // it goes: an action still running when the sentence was typed has ended by now, and is in it.
    // A command of Claude Code's own (/compact) is said as it is: what is to be told waits for the next sentence.
    const go = () => { if (!still() || (holding && holding !== next)) return; holding = null; say(session, next.text.trimStart().startsWith('/') ? next.text : withShell(takeTold(), next.text), next.images); };
    if (st.chat || !beforeRound) { go(); return; }
    holding = next;
    // Work in a project waits for what must come first there (app.js): an action of the person's own that is
    // still writing, and the picture of the project taken before Claude's first edit.
    Promise.resolve().then(() => beforeRound()).then(go, go);
  }

  function onText(op) {
    const known = streamed[op.key];
    if (known) {
      const item = st.items.find((it) => it.id === known);
      patchItem(known, { text: (item ? item.text : '') + op.text }, false);
      emit('delta', { id: known, text: op.text });
      return;
    }
    spoke = true;
    const first = !Object.keys(streamed).some((k) => k.startsWith('t:'));
    const item = addItem({ kind: 'text', text: op.text, first });
    streamed = { ...streamed, [op.key]: item.id, [`m:${op.msgId}`]: true, [`t:${item.id}`]: true };
  }

  function onUsage(op) {
    const turns = op.msgId && op.msgId !== st.lastMsgId ? st.turns + 1 : st.turns;
    setState({ turns, lastMsgId: op.msgId || st.lastMsgId, baggage: op.carried || st.baggage });
  }

  /** A piece of work handed over shows its aim as soon as it is written: a block of words is whole once the next begins. */
  function hearJob(op) {
    if (!st.job || (op.op !== 'tool' && op.op !== 'textFull')) return;
    const next = Job.heard(st.job, textsAfter(st.job.from));
    const same = next.goal === st.job.goal && next.not === st.job.not && next.criteria.join('\n') === st.job.criteria.join('\n') && next.decisions.length === st.job.decisions.length;
    if (same) return;
    st = { ...st, job: next };
    announce();
  }

  function chatOp(op) {
    hearJob(op);
    // A round claude begins by itself (a background task reporting in) is work like any other, and is kept at its end.
    if (mode === 'idle' && active && (op.op === 'tool' || (isText(op) && op.text))) { mode = 'chat'; beginRound(); spoke = false; hint = ''; announce(); }
    if (op.op === 'init') {
      // After /clear Claude Code goes on under a new session id: that is the one to resume from now on.
      if (active && !active.forking && st.started && isUuid(op.sessionId) && op.sessionId !== st.sessionId) st = { ...st, sessionId: op.sessionId };
      control.onInit(op);
      // What this session started with (the sheet of what Claude carries, lib/carries.js): the latest turn's word.
      if (op.loaded) { st = { ...st, startedWith: op.loaded }; save(); }
      // A fork's id is the one claude gave it; until that is known it would fork again, never resume a wrong id.
      if (active && active.forking && isUuid(op.sessionId)) st = { ...st, sessionId: op.sessionId, forkOf: '' };
      if (active) active = { ...active, sawInit: true, forking: false };
      if (!st.started && st.sessionId) st = { ...st, started: true };
    } else if (op.op === 'textDelta') onText(op);
    else if (op.op === 'textFull') {
      if (!streamed[`m:${op.msgId}`] && op.text) { spoke = true; addItem({ kind: 'text', text: op.text, first: false }); }
    } else if (op.op === 'tool') {
      // A question or a plan is shown as what it asks (lib/control.js), not as the tool call that carries it.
      if (!ASKING_TOOLS.includes(op.name)) addItem({ kind: 'tool', toolId: op.toolId, name: op.name, summary: op.summary, detail: op.detail, ...(op.file ? { file: op.file } : {}), ...(op.diff ? { diff: op.diff } : {}) });
      if (st.job) countStep(op);
    } else if (op.op === 'toolResult') {
      const item = st.items.slice().reverse().find((it) => it.toolId === op.toolId);
      if (item) patchItem(item.id, { result: op.text, isError: op.isError, ...(op.hook ? { hook: true } : {}), ...runFields(item, op.run), took: tookSince(item) });
    } else if (op.op === 'usage') onUsage(op);
    else if (op.op === 'done' && mode === 'chat') finishRound(op);
  }

  /**
   * A command's output that is a test run is drawn as one (public/testbar.js); the run before it in this turn
   * goes with it, so red then green reads as what happened.
   */
  function runFields(item, run) {
    if (!run || !RUN_TOOLS.includes(item.name)) return {};
    const turnStart = st.items.map((it) => it.kind).lastIndexOf('user');
    const earlier = st.items.slice(turnStart + 1).filter((it) => it.run && it.id !== item.id).pop();
    return { run: earlier ? { ...run, before: { passed: earlier.run.passed, failed: earlier.run.failed } } : run };
  }

  /** The last thing Claude wrote after this sentence. */
  function lastAnswer(itemId) {
    const at = st.items.findIndex((it) => it.id === itemId);
    // Only when the words are the last thing it did: a tool run after "接著部署" means it already went on.
    const after = st.items.slice(at + 1).filter((it) => it.kind === 'text' || it.kind === 'tool');
    const last = after[after.length - 1];
    return at === -1 || !last || last.kind !== 'text' ? '' : last.text || '';
  }

  /** Whether a tool ran after this sentence. */
  const actedAfter = (itemId) => st.items.slice(st.items.findIndex((it) => it.id === itemId) + 1).some((it) => it.kind === 'tool');

  /** The answers written after this sentence. */
  function textsAfter(itemId) {
    const at = st.items.findIndex((it) => it.id === itemId);
    return st.items.slice(at + 1).filter((it) => it.kind === 'text').map((it) => it.text || '');
  }

  /** A round of a piece of work handed over is over: what it has come to, and what Flaude says next by itself. */
  // A round claude began by itself (its agents reporting in) has no sentence: it is what came after the round began.
  // It ends a piece of work that waits only by writing 做完; a question to the person is still theirs to answer.
  function afterJob(op, saidNo) {
    const own = !inflight;
    const from = own ? roundAfter : inflight.itemId;
    const was = st.job.state;
    // What claude did by itself comes after any 繼續 still counting down: that one is not said.
    if (own) dropOnward();
    const job = own ? { ...st.job, state: 'run', roundAt } : st.job;
    const out = Job.afterRound(job, { texts: textsAfter(st.job.from), round: textsAfter(from).join('\n'),
      last: lastAnswer(from), broke: stopping || op.isError || saidNo, acted: actedAfter(from), now: Date.now() });
    if (own && was === 'wait' && out.job.state !== 'review') { st = { ...st, job: { ...out.job, state: 'wait' } }; return ''; }
    st = { ...st, job: out.job };
    if (out.note) addItem({ kind: 'line', text: out.note });
    return out.say;
  }

  function beginRound() {
    roundAt = Date.now();
    asksOff = [];
    roundAfter = st.items.length ? st.items[st.items.length - 1].id : '';
  }

  /** A question is answered or taken back, whether or not it is still on the thread: the waiting ends here. */
  function askOver(askId) {
    asksOff = asksOff.map((one) => (one.askId === askId && !one.until ? { ...one, until: Date.now() } : one));
  }

  /** When the round ended and how long it worked, on what it said last (lib/roundend.js); nothing for a short one. */
  function noteEnd() {
    // Not found: it has fallen off the front, and all that is left came after it.
    const mine = st.items.slice(st.items.findIndex((item) => item.id === roundAfter) + 1);
    const end = endOf(asksOff.concat(mine), { from: roundAt, now: Date.now() });
    if (end) patchItem(end.id, { ended: end.ended });
  }

  function finishRound(op) {
    control.closeAll();
    // Out of one model's own limit: the same sentence goes again, at once, on another model (lib/pickers.js).
    const hop = !stopping && op.isError && inflight ? limitHop(op.text, st.model) : null;
    // Out of the whole subscription: the person's next account goes on with it (lib/accounts.js).
    const swap = !hop && !stopping && op.isError && inflight && active && accounts ? accounts.spend(active.account, op.text) : null;
    // The round has its end: the pictures of its sentence need not be held for saying it again.
    const settled = inflight && !hop && !(swap && swap.to) ? st.items.find((it) => it.id === inflight.itemId) : null;
    ((settled && settled.images) || []).forEach((image) => freeImage(image.id));
    if (hop) { hopModel(hop, op); return; }
    if (swap && swap.to) { hopAccount(swap); return; }
    const saidNo = control.endedByNo();
    onwardDue = inflight && inflight === quietRound ? '' : st.job && (inflight || st.job.state === 'run' || st.job.state === 'wait') ? afterJob(op, saidNo) : !stopping && !op.isError && !saidNo && !st.chat && inflight ? onwardOf(lastAnswer(inflight.itemId)) : '';
    // What a command of Claude Code's own printed (/context, /usage) comes only with the result.
    if (!stopping && !op.isError && !spoke && op.text.trim()) addItem({ kind: 'text', text: op.text, first: true });
    if (stopping || (saidNo && op.isError && !op.text.trim())) addItem({ kind: 'line', text: '已停下' });
    else if (op.isError) addItem({ kind: 'error', text: clip(op.text || 'Claude 回報錯誤，這一輪沒有完成。', 600) });
    // The process ends with the limit: what is queued goes to a new one, and says for itself that it cannot.
    if (swap && swap.waits) st = { ...st, spent: true };
    if (swap && swap.stuck) { addItem({ kind: 'line', text: swap.stuck }); letGo(); }
    noteEnd();
    // Not while a helper or command it started still runs: its report would go to the session left behind, and never come.
    const relayNow = active && !stopping && !op.isError && control.background() === 0
      && shouldRelay({ baggage: st.baggage, relayAt, turns: st.turns, blockedUntilTurn: st.blockedUntilTurn });
    if (!relayNow) { goIdle(); return; }
    // The round is over and answered: on disk as that, before the relay (a start after a hard halt must not call it cut).
    st = { ...st, working: '' };
    save();
    mode = 'relay';
    inflight = null;
    streamed = {};
    announce();
    relay.start();
  }

  const relay = createRelay({
    state: () => st,
    active: () => active,
    say: (text) => say(active, text),
    open: () => open(null),
    dropActive: letGo,
    failed: () => {
      st = { ...st, relay: 'failed', blockedUntilTurn: st.turns + RETRY_AFTER_TURNS };
      goIdle();
    },
    promote: (session, info) => {
      letGo();
      active = { ...session, sawInit: true };
      control.swapped();
      st = { ...st, sessionId: session.id, started: true, era: st.era + 1, baggage: info.baggage, baton: info.baton,
        relay: '', blockedUntilTurn: 0 };
      addItem({ kind: 'line', relay: true, text: `已接力 · 行李 ${wan(info.from)} → ${wan(info.baggage)}` });
      goIdle();
    },
  }, { saveBaton, batonTimeoutMs, drainTimeoutMs });

  /** Rows while the chat writes its handoff: collected, never shown, and not counted as a round of the talk. */
  function packOp(op) {
    if (op.op === 'init') chatOp(op);
    else if (op.op === 'textDelta') packing = { ...packing, deltas: packing.deltas + op.text };
    else if (op.op === 'textFull') packing = { ...packing, fulls: packing.fulls ? `${packing.fulls}\n\n${op.text}` : op.text };
    // Whole messages are the record; what was streamed stands in only when it holds more.
    else if (op.op === 'done') endPack(op.isError ? '' : packing.accept(packing.fulls.length >= packing.deltas.length ? packing.fulls : packing.deltas));
  }

  function endPack(text) {
    const { resolve, timer } = packing;
    clearTimeout(timer);
    packing = null;
    goIdle(true);
    resolve(text ? { ok: true, text, turns: st.turns, baggage: st.baggage } : { error: '沒有整理成功，對話還在原地，可以再按一次' });
  }

  /**
   * Asks this conversation for what a work conversation needs to know, without a word of it reaching the page.
   * @param {{prompt?:string, verb?:string, first?:string}} [how] what is asked, and the words for "not yet"
   * @returns {Promise<{ok:true, text:string, turns:number, baggage:number}|{error:string}>}
   */
  function handoff({ prompt = HANDOFF_PROMPT, verb = '帶去做事', first = '先聊幾句，再帶去做事', accept = usable } = {}) {
    if (!isQuiet()) return Promise.resolve({ error: `等它答完，再${verb}` });
    // A branch has the whole talk behind it before anything new is said in it.
    const forking = !st.started && Boolean(st.forkOf);
    if (!st.started && !forking) return Promise.resolve({ error: first });
    clearTimeout(idleTimer);
    try { if (!active) { active = open(forking ? st.forkOf : st.sessionId, forking); control.started(); } } catch { return Promise.resolve({ error: '開不了 Claude，對話還在原地' }); }
    mode = 'pack';
    announce();
    return new Promise((resolve) => {
      // Out of time: the process is let go, so what it is still writing cannot land in the chat as an answer.
      const timer = setTimeout(() => { letGo(); endPack(''); }, handoffTimeoutMs);
      if (timer.unref) timer.unref();
      packing = { deltas: '', fulls: '', resolve, timer, accept };
      say(active, prompt);
    });
  }

  const control = createControl({ proc: () => (active ? active.proc : null), get: () => st, set: setState, addItem, patchItem,
    items: () => st.items, emit, announce, onAsk, onAskOver: askOver });

  /** A quiet line in the thread, from Flaude itself. */
  function note(text, more = {}) {
    addItem({ ...more, kind: 'line', text });
    save();
  }

  // What Flaude did on the person's word outside any turn (an action run from the line, lib/actionpage.js):
  // said to Claude in front of the next sentence, once, as its `!` commands' output is.
  // Kept on disk with the rest: a restart before the next sentence does not lose what Claude was to be told.
  let told = Array.isArray(st.told) ? st.told : [];
  const setTold = (next) => { told = next; st = { ...st, told }; };
  const addTold = (text) => setTold(told.concat(text).slice(-4));
  const takeTold = () => { const out = told; setTold([]); return out; };

  /**
   * Something Claude here has to know that did not happen in this thread (its work was handed to a tile beside it, lib/job.js):
   * said to it in front of the next sentence, once; the person sees `shown` as a quiet line.
   */
  function tell(text, shown = '') {
    addTold(text);
    if (shown) addItem({ kind: 'line', text: shown });
    save();
  }

  /** A card of Flaude's own in the thread. @returns {string} its id */
  function card(fields, tell = '') {
    const item = addItem({ ...fields, kind: 'act' });
    if (tell) addTold(tell);
    save();
    return item.id;
  }

  /** @returns {boolean} whether that card is here */
  /** The 交辦卡: where work handed over from here goes on beside, kept up to date as it goes (lib/workspace.js). */
  function handCard(fields) {
    const item = addItem({ ...fields, kind: 'handed' });
    save();
    return item.id;
  }

  function patchHanded(id, patch) {
    if (!st.items.some((item) => item.id === id && item.kind === 'handed')) return false;
    patchItem(id, patch);
    save();
    return true;
  }

  function patchCard(id, patch, tell = '') {
    if (!st.items.some((item) => item.id === id && item.kind === 'act')) return false;
    patchItem(id, patch);
    if (tell) addTold(tell);
    save();
    return true;
  }

  function onRow(key, row) {
    const ops = interpretRow(row);
    // What is asked on the control channel is answered whatever the conversation is doing.
    const route = (op) => {
      if (op.op === 'heard') return onHeard(op.uuid);
      if (op.op === 'hint') return onHint(op.text);
      if (control.handles(op)) return control.onOp(op);
      if (isAgentOp(op)) return onAgent(op);
      if (notOurs(op)) return undefined;
      return mode === 'relay' ? relay.onActiveOp(op) : mode === 'pack' ? packOp(op) : chatOp(op);
    };
    if (active && key === active.key) ops.forEach(route);
    else if (relay.owns(key)) ops.forEach(relay.onIncomingOp);
  }

  /** A guess that comes after the person has already gone on is about a round that is over. */
  function onHint(text) {
    if (!isQuiet()) return;
    hint = text;
    announce();
  }

  /** A sub-agent's news goes onto the tool line that started it, in whatever mode the conversation is. */
  function onAgent(op) {
    const hit = agentTarget(st.items, op);
    if (hit) patchItem(hit.id, { agent: nextAgent(hit.agent, op, Date.now()) });
  }

  function onExit(key, code, why) {
    if (left[key]) { const { [key]: gone, ...rest } = left; left = rest; return; }
    if (relay.owns(key)) { relay.onIncomingExit(); return; }
    if (!active || key !== active.key) return;
    // Its sub-agents went with it: none of them is left saying it runs.
    stillRunning(st.items).forEach((id) => onAgent({ op: 'agentEnd', toolId: st.items.find((it) => it.id === id).toolId, status: 'stopped' }));
    const gone = active;
    active = null;
    awaiting = '';
    control.closeAll();
    if (mode === 'relay') { relay.onActiveExit(); return; }
    if (mode === 'pack') { endPack(''); return; }
    if (mode !== 'chat') return;
    // A session that could not be resumed: start a fresh one and send the same message again.
    if (gone.resumed && !gone.sawInit && inflight) {
      pending = [inflight].concat(pending);
      st = { ...st, sessionId: null, started: false, forkOf: '' };
    } else {
      addItem({ kind: 'error', text: clip(`Claude 程序結束了（代碼 ${code}）。${why || ''}`, 600) });
      noteEnd();
    }
    goIdle();
  }

  /** What the other models have said beside this conversation and is there to be carried to Claude. */
  const opinions = () => Object.values(others.snapshot() || {}).filter((col) => col && col.status === 'done' && col.text)
    .map((col) => ({ name: col.name, text: col.text, forId: col.forId }));
  /**
   * The views the person chose to carry, as they stand now.
   * @param {Array<{name:string, forId:string}>} chosen which model, and which of its answers was on the page
   * @returns {object[]|null} null when one of them is no longer that answer: nothing unseen goes to Claude
   */
  function carried(chosen) {
    const now = opinions();
    const views = chosen.map((one) => now.find((view) => view.name === one.name && view.forId === one.forId));
    return views.length > 0 && views.every(Boolean) ? views : null;
  }
  // What the others were last asked about (words in the line, not yet sent), and which ask that was.
  let lastAsk = { forId: '', draft: '' };
  /** Words the carried views were about that are not in the sentence going out: Claude has not seen them. */
  const unseen = (views, text) => (lastAsk.draft && lastAsk.draft !== String(text || '').trim()
    && views.length > 0 && views.every((view) => view.forId === lastAsk.forId) ? lastAsk.draft : '');

  /**
   * The other models are asked only when the person asks (a key): about what stands in the line, to be said
   * to Claude next, or with nothing typed about Claude's last answer. Nothing of it reaches Claude.
   * @returns {{ok:true}|{error:string}}
   */
  function askOthers(draft = '') {
    // Only this conversation era: talk from before a relay is not theirs to see.
    const talk = st.items.filter((it) => it.era === st.era && (it.kind === 'user' || it.kind === 'text'));
    const at = talk.map((it) => it.kind).lastIndexOf('user');
    const answer = talk.slice(at + 1).filter((it) => it.kind === 'text').map((it) => it.text).join('\n\n');
    const typed = String(draft || '').trim();
    if (!typed && !answer) return { error: '先打一句，或等 Claude 答完，再問它們' };
    counter += 1;
    lastAsk = { forId: `o${Date.now().toString(36)}-${counter}`, draft: typed };
    others.ask({ forId: lastAsk.forId, cwd: st.chat ? chatDir : st.cwd,
      prompt: buildReviewPrompt({ baton: st.baton, said: at === -1 ? '' : typedOf(talk[at].text), answer, draft: typed }) });
    return { ok: true };
  }

  /**
   * Enter asks Claude only. `carry`: the chosen views of the other models go in front of the sentence, marked as theirs.
   * @param {{text:string, quote?:string, source?:string, carry?:Array<{name:string, forId:string}>, images?:Array<{type:string, data:string}>}} input already validated at the HTTP boundary
   */
  /**
   * Out of the model's own limit. The sentence goes again on another model, in the same session, before anything
   * queued after it: only when the round had not done anything yet (a tool run twice could send an order twice), and
   * not while a command it started still runs (letting the process go would lose it). Otherwise the error stands, with
   * the way on: the model is switched for the next sentence, or named.
   */
  function hopModel(hop, op) {
    const from = st.items.findIndex((it) => it.id === inflight.itemId);
    const acted = st.items.slice(from + 1).some((it) => it.kind === 'tool');
    if (active && control.background() > 0) {
      addItem({ kind: 'error', text: clip(op.text, 600) });
      addItem({ kind: 'line', text: `這格還有指令在背景跑，沒有自動換模型。它停了以後打 /model ${hop.model} 再說一次。` });
      goIdle();
      return;
    }
    letGo();
    st = { ...st, nextModel: hop.model };
    if (acted) {
      addItem({ kind: 'line', text: `${hop.says.replace(/，同一句再送一次。/, '。')}這一輪做到一半停了，沒有重送（怕同一件事做兩次）；要接著做就說一句。` });
      goIdle();
      return;
    }
    addItem({ kind: 'line', text: hop.says });
    pending = [inflight].concat(pending);
    patchItem(inflight.itemId, { queued: true });
    goIdle(true);
  }

  /**
   * Out of the subscription this process runs on. As with a model, the sentence goes again only when nothing had been
   * done for it yet; a round cut off halfway goes on from where it stood, by a 繼續 in the same session: what it did is
   * in the session's record, so nothing is done twice.
   */
  function hopAccount(swap) {
    const { itemId } = inflight;
    const acted = actedAfter(itemId);
    // Ended or taken in by the person meanwhile (lib/job.js): nothing is said by itself after it.
    const quiet = inflight === quietRound;
    const left = control.background() > 0 ? '（原本在背景跑的指令，新的這邊看不到它的結果）' : '';
    // Always a new process: this one ends with the limit, and what is queued must not be written to it.
    letGo();
    if (!acted) {
      addItem({ kind: 'line', text: `${swap.says}，同一句再送一次。${left}` });
      pending = [inflight].concat(pending);
      patchItem(itemId, { queued: true });
      goIdle(true);
      return;
    }
    const sentence = st.items.find((it) => it.id === itemId);
    ((sentence && sentence.images) || []).forEach((image) => freeImage(image.id));
    if (st.job && st.job.roundAt) st = { ...st, job: { ...st.job, workMs: (st.job.workMs || 0) + Math.max(0, Date.now() - st.job.roundAt) } };
    addItem({ kind: 'line', text: `${swap.says}${quiet ? '' : '，從停下的地方接著做'}。${left}` });
    if (!quiet) {
      // Before anything queued: what was begun is finished first.
      const item = addItem({ kind: 'user', text: '繼續', queued: true, auto: true });
      pending = [{ itemId: item.id, text: '繼續', images: [], auto: true }].concat(pending);
    }
    goIdle(!quiet);
  }

  /** `/model <name>`: the process is let go, and the next sentence starts one on that model, in the same session. */
  function switchModel(name) {
    if (mode !== 'idle' || pending.length > 0) return '這一輪還在做，做完再打一次 /model。';
    if (active && control.background() > 0) return '這格還有指令在背景跑（例如開著的伺服器），它停了再換。';
    clearTimeout(idleTimer);
    letGo();
    st = { ...st, nextModel: name };
    return `好，下一句起這格改用 ${name}，對話接著聊。`;
  }

  function submit({ text, quote, source, carry = false, images = [], phone = false, job = false, key = '' }) {
    // Sent again because its answer was lost on the way (public/phoneout.js): it is here already, and is not said twice.
    // Kept apart from the thread, which loses its oldest items: work it began may have written hundreds since.
    const had = key ? (st.taken || []).find((one) => one.key === key) : null;
    if (had) return had.id;
    const keyed = key ? { key } : {};
    const take = (item) => { if (key) st = { ...st, taken: (st.taken || []).concat({ key, id: item.id }).slice(-MAX_KEYS) }; };
    // A command that needs a picker in the terminal is answered here, in one line (lib/pickers.js); a chat has no commands.
    const plainLine = !quote && !(carry && carry.length) && !images.length;
    const asked = plainLine ? modelAsked(text) : '';
    const own = !plainLine ? null : asked ? switchModel(asked) : ownAnswer(text, { model: st.model, chat: st.chat });
    if (own) {
      const said = addItem({ kind: 'user', text, ...keyed });
      take(said);
      addItem({ kind: 'line', text: own });
      save();
      return said.id;
    }
    // The person said something: Flaude's own 繼續 gives way, and the count of them starts again.
    onwardRun = 0;
    if (dropOnward()) announce();
    const views = (carry && carried(carry)) || [];
    const full = buildCarried(views, buildQuoted(quote, text, source), unseen(views, text));
    // The page shows a picture by the id it was shelved under; the bytes go to claude and are not kept here.
    const shown = images.length && keepImage ? { images: images.map((image) => ({ id: keepImage(image), type: image.type })) } : {};
    // phone: said from a paired phone (lib/remote.js); the tile marks it faintly.
    const item = addItem({ kind: 'user', text: full, queued: mode !== 'idle' || pending.length > 0, ...shown, ...(phone ? { phone: true } : {}), ...keyed });
    take(item);
    // 交辦 (lib/job.js): handed over whole, in a work conversation only; a word said inside one is one more time the person acted.
    const handing = job && !st.chat;
    // Handed over again while one is going on (a talk's conclusion brought back): the same piece of work goes on, nothing of it is lost.
    if (handing && !st.job) st = { ...st, job: Job.begin(item.id, Date.now()), receipt: null };
    else if (st.job) st = { ...st, job: Job.personSaid(st.job) };
    // Held until the sentence is answered: said again after a restart, it goes with its pictures.
    (shown.images || []).forEach((image) => holdImage(image.id));
    // What the person's own commands printed since the last sentence goes in front of this one, once.
    pending = pending.concat({ itemId: item.id, text: withShell(bang.take(), handing ? Job.sentence(full) : full), images });
    announce();
    pump();
    // Kept from the moment it is taken, not from the end of the round: a server stopped meanwhile loses nothing.
    save();
    return item.id;
  }

  /** The last sentence, when it never reached claude or its round was cut off by a restart; null when all is well. */
  function lost() {
    const last = st.items.filter((it) => it.kind === 'user').pop();
    return last && (last.unsent || last.cut) ? { id: last.id, text: last.text, cut: Boolean(last.cut) } : null;
  }

  /**
   * The last sentence never got an answer and nothing is going on (its claude ended before it began, or went away
   * without a word): it is marked cut, so it may be said again. false when it was answered, or something is going on.
   */
  function cutStalled() {
    if (mode !== 'idle' || pending.length > 0) return false;
    const at = st.items.map((it) => it.kind).lastIndexOf('user');
    if (at === -1) return false;
    const last = st.items[at];
    if (last.unsent || last.cut) return true;
    if (st.items.slice(at + 1).some((it) => it.kind === 'text' || it.kind === 'tool')) return false;
    patchItem(last.id, { cut: true });
    save();
    return true;
  }

  /**
   * A round that a restart cut off may have run to its end all the same: the claude it was said to went on by
   * itself and wrote its answer down. That answer is taken from Claude's own record, in place of the half that
   * was seen here. Only when the record ends with this very sentence, answered and finished.
   * @param {{id:string, turns:number, baggage:number, ended:boolean, items:Array}} loaded the session's record (lib/sessions.js)
   */
  function recover(loaded) {
    const mine = lost();
    if (!mine || !mine.cut || mode !== 'idle' || pending.length > 0 || !loaded.ended || loaded.id !== st.sessionId) return false;
    const at = loaded.items.map((it) => it.kind).lastIndexOf('user');
    const answer = at === -1 ? [] : loaded.items.slice(at + 1);
    const said = (text) => String(text).replace(/\s+/g, ' ').trim();
    const typed = said(typedOf(mine.text));
    const same = at !== -1 && (said(loaded.items[at].text) === said(mine.text) || (typed !== '' && said(loaded.items[at].text).endsWith(` ${typed}`)));
    if (!same || !answer.some((it) => it.kind === 'text' && it.text)) return false;
    const from = st.items.findIndex((it) => it.id === mine.id);
    const { cut, ...sentence } = st.items[from];
    (sentence.images || []).forEach((image) => freeImage(image.id));
    const taken = answer.map((it) => { counter += 1; return { ...it, id: `i${Date.now().toString(36)}-${counter}`, era: st.era }; });
    st = { ...st, turns: Math.max(st.turns || 0, loaded.turns || 0), baggage: loaded.baggage || st.baggage,
      items: trimmed(st.items.slice(0, from).concat(sentence, taken)).items };
    save();
    announce();
    return true;
  }

  /** Says such a sentence again: the same bubble, not a second one, with the pictures it was first said with (those still held). */
  function resend(itemId) {
    const item = st.items.find((it) => it.id === itemId && it.kind === 'user' && (it.unsent || it.cut));
    if (!item) return false;
    const wanted = Array.isArray(item.images) ? item.images : [];
    const images = wanted.map((image) => loadImage(image.id)).filter(Boolean);
    if (images.length < wanted.length) addItem({ kind: 'line', text: `這句原本的圖有 ${wanted.length - images.length} 張不在了，這次沒有帶` });
    patchItem(item.id, { unsent: false, cut: false, queued: mode !== 'idle' || pending.length > 0 });
    pending = pending.concat({ itemId: item.id, text: item.text, images });
    announce();
    pump();
    save();
    return true;
  }

  /**
   * A sentence waiting its turn, taken back before claude has it (moved to a copy, or dropped): it leaves the thread.
   * @returns {{text:string, images:Array}|null} null when it is not waiting any more
   */
  function takeBack(itemId) {
    const waiting = pending.find((one) => one.itemId === itemId);
    if (!waiting) return null;
    pending = pending.filter((one) => one !== waiting);
    const item = st.items.find((it) => it.id === itemId);
    ((item && item.images) || []).forEach((image) => freeImage(image.id));
    st = { ...st, items: st.items.filter((it) => it.id !== itemId) };
    announce();
    save();
    return { text: waiting.text, images: waiting.images };
  }

  const isQuiet = () => mode === 'idle' && pending.length === 0;

  /** Puts a different conversation on the page: a brand-new one in `cwd`, or an existing one to resume. */
  function replace(next) {
    if (!isQuiet()) return false;
    clearTimeout(idleTimer);
    letGo();
    hint = '';
    told = [];
    st = { ...EMPTY, ...next, ...(st.taken ? { taken: st.taken } : {}) };
    others.clear();
    save();
    emit('snapshot', snapshot());
    return true;
  }

  /** A new conversation in a folder (a claude session belongs to the folder it started in). */
  const setCwd = (dir) => replace({ cwd: dir });

  /** A new chat: lean, no folder of its own. The work folder is remembered for the next "new conversation". */
  const setChat = () => Boolean(chatDir) && replace({ cwd: st.cwd, chat: true });

  /** @param {{id:string, cwd:string, turns:number, baggage:number, items:Array}} loaded from the transcript */
  const openSession = (loaded) => (chatDir && sameDir(loaded.cwd, chatDir)
    ? replace({ cwd: st.cwd, chat: true, sessionId: loaded.id, started: true, turns: loaded.turns, baggage: loaded.baggage, items: loaded.items })
    : openWork(loaded));
  // The permission mode is the tile's, whatever session is put on it.
  const openWork = (loaded) => replace({ cwd: loaded.cwd, sessionId: loaded.id, started: true,
    turns: loaded.turns, baggage: loaded.baggage, items: loaded.items, permMode: st.permMode, planFrom: st.planFrom });

  /** Stop the answer in progress; what was said so far stays, the conversation goes on. */
  function stop() {
    // Esc ends the person's own command first, then an answer in progress.
    if (bang.stop()) return true;
    onwardRun = 0;
    if (mode === 'idle' && dropOnward()) { if (st.job) st = { ...st, job: { ...st.job, state: 'wait' } }; announce(); save(); return true; }
    // Stopped while its sentence was still waiting to go: Claude never had it. It is marked as not sent
    // (Enter on an empty line says it again), and nothing is interrupted.
    if (holding && inflight === holding) {
      patchItem(holding.itemId, { unsent: true });
      holding = null;
      addItem({ kind: 'line', text: '已停下' });
      goIdle(true);
      return true;
    }
    if (mode !== 'chat' || !active) return false;
    stopping = true;
    active.proc.interrupt();
    return true;
  }

  function setSetup(status) {
    setup = status;
    announce();
  }

  function shutdown() {
    clearTimeout(idleTimer);
    bang.stop();
    relay.stop();
    if (packing) { clearTimeout(packing.timer); packing = null; mode = 'idle'; }
    letGo();
    // Sentences that never reached claude are marked, so they do not look sent after a restart.
    const waiting = pending.map((job) => job.itemId);
    st = { ...st, items: st.items.map((it) => (waiting.includes(it.id) ? { ...it, queued: false, unsent: true } : it)) };
    pending = [];
    save();
  }

  /** What a fork of this conversation starts from: everything on the page, and the session to fork. */
  const seed = () => ({ cwd: st.cwd, chat: st.chat, turns: st.turns, baggage: st.baggage, era: st.era, baton: st.baton,
    items: st.items.map(unfollowed).map((item) => ({ ...item, queued: false })), forkOf: st.started ? st.sessionId : st.forkOf });

  /**
   * The person on a piece of work handed over: take what it came to, end it, or veto one thing Claude picked by itself.
   * @returns {{ok:true}|{error:string}}
   */
  function jobAct(act, index) {
    if (!st.job) return { error: '這一格沒有交辦中的事' };
    if (act === 'veto') {
      const picked = st.job.decisions[index];
      if (typeof picked !== 'string') return { error: '找不到那個決定' };
      st = { ...st, job: { ...st.job, vetoed: st.job.vetoed.concat(picked) } };
      submit({ text: Job.vetoSentence(picked) });
      return { ok: true };
    }
    const ended = { ...st.job, acts: st.job.acts + 1 };
    dropOnward();
    if (mode !== 'idle') quietRound = inflight;
    st = { ...st, job: null, receipt: act === 'take' ? Job.receipt(ended, Date.now()) : st.receipt || null };
    addItem({ kind: 'line', text: act === 'take' ? `收下 · ${Job.leverage(ended)}` : `交辦結束 · ${Job.leverage(ended)}` });
    announce();
    save();
    return { ok: true };
  }

  /** Its tile was closed: a process that is only waiting is let go now, not in ten minutes. */
  function rest() {
    if (mode !== 'idle' || pending.length > 0 || !active) return;
    if (control.background() > 0) { armIdle(); return; }
    clearTimeout(idleTimer);
    letGo();
  }

  /** How many processes let go of are still on a session; and those are forgotten, once they were ended. */
  const leftOn = (sessionId) => Object.values(left).filter((one) => one.sessionId === sessionId).length;
  function forgetLeft(sessionId) {
    left = Object.fromEntries(Object.entries(left).filter(([, one]) => one.sessionId !== sessionId));
  }

  bang = createBang({ addItem, patchItem, save, announce, run: runShell, bash: shellOf, runOf: runFields });

  return { submit, jobAct, takeBack, command, card, patchCard, handCard, patchHanded, attachHtml, renders: () => renderIds(st.items), askOthers, carried, lost, cutStalled, resend, recover, setCwd, setChat, openSession, stop, setSetup, announce, shutdown, snapshot, seed, rest, handoff, note, tell,
    answer: control.answer, setPermMode: (wanted) => { const done = control.setMode(wanted); if (done.ok) save(); return done; }, commands: control.commands,
    startedWith: () => st.startedWith || null,
    sessionId: () => st.sessionId, pid: () => (active && active.proc.pid) || 0,
    // Every id its claude goes by: the one spawned, and the one claude itself reports.
    pids: () => pidsNow().concat(Object.values(left).flatMap((one) => one.pids)), leftOn, forgetLeft, hasProcess: () => Boolean(active), isEmpty: () => st.items.length === 0 && !st.started };
}

module.exports = { createConversation };
