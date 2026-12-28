/**
 * The workspace: every conversation Flaude has, keyed by id, and which of them are open as tiles.
 * A conversation exists whether or not it has a tile; closing a tile closes only the tile.
 * Events from a conversation leave here carrying its id. All state lives inside createWorkspace().
 */
const crypto = require('crypto');
// Models with a share of the subscription of their own: what they say of limits is only that share.
const OWN_SHARE = /fable/i;
const Face = require('../public/checkface.js');
const fs = require('fs');
const { createConversation } = require('./conversation');
const { isUuid } = require('./claude');
const { tidy, EMPTY } = require('./tidy');
const { createFleet, heldNote } = require('./fleet');
const { createLeftover } = require('./leftover');
const { previewOf, typedOf, sortRows, inboxOf } = require('../public/preview.js');
const { clip } = require('./rows');
const Spaces = require('../public/spaces.js');
const { clock } = require('./quota');
const { handoffSentence, talkSentence, backSentence, carriedName, bareName, TALK_PROMPT, BACK_PROMPT, NAME_MAX } = require('./handoff');
const { wan } = require('./baggage');
const { createAnswerKeep } = require('./answerkeep');
const { createHandCards, standing } = require('./handcard');
const { placeFile, placeSite } = require('./tileplace');

const { at, allTiles, spaceOf, isSpace } = Spaces;

// How far back a start looks for sentences that never arrived.
const LOST_LOOK_MS = 3 * 24 * 3600 * 1000;
const RECOVER_EVERY_MS = 15000;
const RECOVER_TRIES = 8;
const PEEK_ITEMS = 40;
// Asked for more rounds (the phone's thread): at most this many of them, and this many items from their end.
const ROUNDS_MAX = 20;
const ROUNDS_ITEMS = 240;
const sameDir = (a, b) => String(a).replace(/[\\/]+$/, '').toLowerCase() === String(b).replace(/[\\/]+$/, '').toLowerCase();
const baseName = (dir) => String(dir).replace(/[\\/]+$/, '').split(/[\\/]/).pop() || String(dir);
// Ending another process is given from outside (app.js, lib/takeover.js); without it nothing is ever ended.
const NO_TAKEOVER = { take: async () => ({ error: '這裡不能把終端機的對話接過來。' }) };
const BUSY_THERE = '它在終端機那邊還在跑。接過來會中斷那一輪，再按一次才接。';

function createWorkspace(deps) {
  const { store, emit, others, sessions, homeDir, chatDir, keepImage, holdImage, freeImage, loadImage, now = Date.now, saveDelayMs = 400, running = { list: () => [] },
    keepAnswer, newConvId = () => `c-${crypto.randomBytes(6).toString('hex')}`, newFileId = () => `f-${crypto.randomBytes(6).toString('hex')}`, takeover = NO_TAKEOVER, appLinkOf = () => '', limitsKeep = null, ...forConversation } = deps;
  let ws = EMPTY;
  let live = {};
  let visible = false;
  // The conversation chosen in the list while the list is up: looked at, as the focused tile is.
  let chosen = '';
  let told = '';
  let setup = 'checking';
  let saveTimer = null;
  let limits = null;
  // What each 交辦卡 last said, so a card changes only when its work did.
  let handedSaid = {};

  const patchWs = (patch) => { ws = { ...ws, ...patch }; saveSoon(); };
  const patchMeta = (id, patch) => { if (ws.convs[id]) patchWs({ convs: { ...ws.convs, [id]: { ...ws.convs[id], ...patch } } }); };
  const isOpen = (id) => spaceOf(ws.spaces, id) > 0;
  /** The workspace being looked at, and every open tile on any of them. */
  const cur = () => at(ws.spaces, ws.space);
  const openTiles = () => allTiles(ws.spaces);
  // The open tiles that are conversations; the others are file tiles (ws.files, lib/filedoc.js), which take no colour and run nothing.
  const openConvs = () => openTiles().filter((id) => ws.convs[id]);
  const sessionOf = (id) => (live[id] ? live[id].sessionId() : (ws.convs[id].summary || {}).sessionId) || '';
  // Cut rounds whose answer is being looked for in the record: when each was last looked at, and how often.
  let lookedFor = {};
  let recovery = Promise.resolve();
  const fleet = createFleet({ running, now,
    ownPids: () => Object.values(live).flatMap((one) => one.pids()),
    holds: (sessionId) => Object.values(live).reduce((sum, one) => sum + one.leftOn(sessionId) + (one.pid() && one.sessionId() === sessionId ? 1 : 0), 0) });
  const leftover = createLeftover({ fleet, takeover, live: (id) => live[id] });
  /** Asks a conversation something out of the thread, once no process let go of is left on its session. */
  const askApart = (id, how) => leftover.before(id, () => conv(id).handoff(how));

  function saveNow() {
    clearTimeout(saveTimer);
    saveTimer = null;
    try { store.saveWorkspace(ws); } catch { /* the next change saves again */ }
  }

  function saveSoon() {
    if (saveDelayMs === 0) { saveNow(); return; }
    if (saveTimer) return;
    saveTimer = setTimeout(saveNow, saveDelayMs);
    if (saveTimer.unref) saveTimer.unref();
  }

  /** A sentence goes into a conversation, and the workspace is on disk at once: a conversation begun a moment before a stop is still known after it. */
  function submitTo(id, input) {
    const made = conv(id).submit(input);
    saveNow();
    return made;
  }

  /** The key that asks the other models for their view, in a tile (they answer beside it). */
  function askOthers(id, draft) {
    if (!ws.convs[id] || !isOpen(id)) return { error: '這場對話沒有開著' };
    if (others.names().length === 0) return { error: '這台電腦沒有裝 codex 或 agy' };
    return conv(id).askOthers(draft);
  }

  /**
   * A conversation's last sentence, if a restart cut its round off, it never reached claude, or it was never
   * answered and nothing is going on, said again (a 健檢 going on).
   */
  async function resumeCut(id) {
    if (!ws.convs[id]) return { error: '找不到這場對話', missing: true };
    const left = conv(id).lost() || (conv(id).cutStalled() ? conv(id).lost() : null);
    return left ? resend(id, left.id) : { error: '沒有被打斷的話' };
  }

  /** A sentence that never reached claude, or whose round a restart cut off, is said again. */
  async function resend(id, itemId) {
    if (!ws.convs[id]) return { error: '找不到這場對話', missing: true };
    const held = heldOutside(id);
    if (held) return { error: heldNote(held.pid) };
    const stuck = await leftover.clear(id);
    if (stuck) return stuck;
    if (!conv(id).resend(itemId)) return { error: '那句話已經送到了，不用再送' };
    patchMeta(id, { unreadAt: 0, at: now() });
    refresh(id);
    saveNow();
    return { ok: true, conv: id, id: itemId };
  }

  /** What a conversation is, as the page and the list need it: its state, and the line under its name. */
  function fresh(id) {
    const snap = live[id].snapshot();
    const { cwd, chat, turns, baggage, level, mode, relay, era, queued, relayAt, permMode, model, asking, tasks, doing, shell, hint, job, receipt, spent } = snap.state;
    return { cwd, chat, turns, baggage, level, mode, relay, era, queued, relayAt, permMode, model, asking, tasks, doing, shell, hint, job, receipt, ...(spent ? { spent } : {}), sessionId: live[id].sessionId() || '',
      empty: live[id].isEmpty(), ...previewOf(snap.items) };
  }

  let cruised = {};
  /** What 巡航 says of each conversation now: { id: {state:'wait'|'shut', ask, result, at, yes} }. The rows that changed are told. */
  function setCruised(next) {
    const was = cruised;
    cruised = next;
    [...new Set(Object.keys(was).concat(Object.keys(next)))].filter((id) => ws.convs[id] && JSON.stringify(was[id]) !== JSON.stringify(next[id])).forEach((id) => emit('conv', summary(id)));
    tellInbox();
  }

  function summary(id) {
    const meta = ws.convs[id];
    if (!meta) return null;
    const base = live[id] ? fresh(id) : { ...meta.summary, mode: 'idle', queued: 0, asking: 0, tasks: 0, doing: '', shell: false, hint: '' };
    const fallback = base.chat ? '新聊天' : baseName(base.cwd || '') || '新對話';
    // named: the name is one given to it (renamed, or a branch's), not made from the first sentence.
    return { ...base, id, named: Boolean(meta.name), name: meta.name || meta.title || fallback, slot: meta.slot, open: isOpen(id), space: spaceOf(ws.spaces, id),
      alive: Boolean(live[id]) && live[id].hasProcess(), kept: Boolean(meta.kept) && !isOpen(id), outside: heldPid(base.sessionId), check: meta.check || null, audit: meta.audit || null,
      unreadAt: Math.max(meta.unreadAt || 0, ws.outside[base.sessionId] || 0), at: meta.at || 0,
      // When an answer or a question last came, or one was answered: reading does not take it back (`at` orders the desk's list).
      movedAt: meta.movedAt || 0,
      // The work this chat was opened to talk over, while that conversation is still there.
      fromWork: meta.fromWork && ws.convs[meta.fromWork] ? meta.fromWork : '',
      // A block's text as he changed it, and the answers he saved to a file (lib/answerkeep.js).
      blockEdits: meta.blockEdits || {}, saved: meta.saved || {},
      // What 巡航 made of it (lib/cruise.js): waiting for him, or put away.
      ...(cruised[id] ? { cruise: cruised[id] } : {}),
      // The cards in it that went to another project, and how that goes (lib/handcard.js).
      handed: cards.of(id) };
  }

  const keep = createAnswerKeep({ meta: (id) => ws.convs[id] || null, patchMeta, itemsOf: (id) => conv(id).snapshot().items,
    // Where the conversation works, from its own state: the list's summary may be from before it was loaded.
    summary: (id) => conv(id).snapshot().state, told: (id) => emit('conv', summary(id)), keepAnswer, now });

  const cards = createHandCards({ meta: (id) => ws.convs[id] || null, patchMeta, nameOf: (id) => summary(id).name, told: (id) => emit('conv', summary(id)),
    stateOf: (id) => (live[id] ? standing(fresh(id), live[id].snapshot().items) : ''), save: () => saveNow(), start: startBeside });

  /** Work begun in a folder by a card of `from`: a tile beside it, with the focus left where it is; out of sight when `from` has no tile. */
  function startBeside(from, { cwd, title, note, text, meta }) {
    const id = add({ cwd, chat: false }, { title });
    const n = spaceOf(ws.spaces, from);
    patchMeta(id, { ...meta, ...(n ? {} : { kept: true }) });
    conv(id).note(note);
    if (n) {
      const space = at(ws.spaces, n);
      const put = Spaces.put({ ...ws.spaces, [n]: { ...space, focus: from } }, n, id);
      patchWs({ spaces: { ...put, [n]: { ...put[n], focus: space.focus } } });
      emit('items', { conv: id, items: conv(id).snapshot().items });
      emit('conv', summary(id));
      announce();
    }
    submitTo(id, { text });
    return id;
  }

  /** Something about a conversation changed: remember it for the list and tell the page. */
  function refresh(id) {
    if (!ws.convs[id] || !live[id]) return;
    const { mode, queued, asking, tasks, doing, ...kept } = fresh(id);
    const ids = ws.convs[id].sessionIds;
    patchMeta(id, { summary: kept, sessionIds: kept.sessionId && !ids.includes(kept.sessionId) ? ids.concat(kept.sessionId) : ids });
    emit('conv', summary(id));
    cards.changed(id);
    tellInbox();
    handedOn(id);
  }

  /** Work handed over from another tile: that tile's 交辦卡 says how far it is, and what it came to when done. */
  function handedOn(id) {
    const { jobFrom: from, handCard } = ws.convs[id] || {};
    if (!from || !handCard || !ws.convs[from]) return;
    const job = conv(id).snapshot().state.job;
    if (!job) return;
    const answer = job.state === 'review' ? (row(id) || {}).answer || '' : '';
    const card = answer ? Face.cardOf(answer) : null;
    const patch = { state: job.state, goal: job.goal || '', criteria: job.criteria || [], progress: job.progress || [], done: job.done || null, card: card && (card.what || card.feel || card.todo) ? card : null };
    const said = JSON.stringify(patch);
    if (handedSaid[id] === said) return;
    handedSaid = { ...handedSaid, [id]: said };
    conv(from).patchHanded(handCard, patch);
  }

  function onConvEvent(id, type, data) {
    if (type === 'state') { refresh(id); return; }
    if (type === 'delta') { emit('delta', { conv: id, ...data }); return; }
    // The subscription's limits are one thing for every conversation; the commands are those of the last work conversation that said.
    // A model with a share of its own (Fable) says only that share: it spent is not the subscription spent, and the tile
    // goes on with Opus (lib/pickers.js limitHop). Its figures would stop every 健檢 for days that Opus could have run.
    if (type === 'limits') {
      if (!OWN_SHARE.test(modelOf(id))) { limits = limitsKeep ? limitsKeep.put(data) : data; emit('limits', limits); }
      ranOut(id, data);
      return;
    }
    if (type === 'commands') { if (data.length > 0 && !fresh(id).chat) patchWs({ menu: data }); return; }
    if (type === 'items') { emit('items', { conv: id, items: conv(id).snapshot().items }); return; }
    if (type !== 'item') return;
    const meta = ws.convs[id];
    if (meta && data.kind === 'user' && !meta.title) patchMeta(id, { title: clip(typedOf(data.text).split('\n')[0], NAME_MAX) });
    if (data.kind === 'user' || data.kind === 'text') patchMeta(id, { at: now() });
    emit('item', { conv: id, item: data });
  }

  /** The tile whose turn found a window spent says until when, in this machine's own time. */
  const modelOf = (id) => { try { return String(((conv(id).snapshot() || {}).state || {}).model || ''); } catch { return ''; } };

  function ranOut(id, data) {
    const out = (data.windows || []).filter((one) => one.out);
    if (!out.length || !ws.convs[id]) return;
    const names = { five_hour: '5 小時', seven_day: '本週' };
    conv(id).note(`額度用完了：${out.map((one) => `${names[one.name]}的${one.resetsAt ? `要到 ${clock(one.resetsAt, now())} 才恢復` : '還沒恢復'}`).join('，')}`);
  }

  /** Looked at now: the focused tile of the workspace in front, or chosen in the list. */
  const isWatched = (id) => visible && (chosen === id || (spaceOf(ws.spaces, id) === ws.space && cur().focus === id));

  /** An answer is unread when its round ends, unless it was seen to end: in the focused tile, or chosen in the list. */
  function onQuiet(id) {
    const watched = isWatched(id);
    const at = now();
    patchMeta(id, watched ? { movedAt: at } : { unreadAt: at, movedAt: at });
    refresh(id);
  }

  /** Claude asks something and waits: unless it is being looked at, it lies in the inbox as an unread answer does. */
  function onAsk(id) {
    const watched = isWatched(id);
    const at = now();
    patchMeta(id, watched ? { movedAt: at } : { unreadAt: at, movedAt: at });
    refresh(id);
  }

  // A 健檢 or its reviewer: started with hands (lib/hands.js), and it stays on the chosen account (lib/accounts.js).
  const isCheck = (id) => Boolean(ws.convs[id] && (ws.convs[id].check || ws.convs[id].audit));

  /** The conversation behind an id, started on first use from its file or from `initial`. */
  function conv(id, initial) {
    if (live[id]) return live[id];
    const known = ws.convs[id] ? ws.convs[id].summary : {};
    const start = initial || ('chat' in known ? { cwd: known.cwd || homeDir, chat: known.chat } : {});
    const made = createConversation({
      ...forConversation, homeDir, chatDir, keepImage,
      // The process knows which conversation it is for: its Html tool is keyed to this one (app.js).
      ...(forConversation.spawnClaude ? { spawnClaude: (how) => forConversation.spawnClaude({ ...how, conv: id, hands: isCheck(id) }) } : {}),
      ...(forConversation.accounts ? { accounts: forConversation.accounts.staying(() => isCheck(id)) } : {}), ...(holdImage ? { holdImage, freeImage, loadImage } : {}),
      emit: (type, data) => onConvEvent(id, type, data),
      store: store.forConv(id, start),
      // The columns beside Claude are a tile's: a conversation running out of sight has nobody to read them.
      others: { ask: (job) => { if (isOpen(id)) others.ask({ ...job, conv: id }); }, clear: () => others.clear(id), names: others.names,
        snapshot: () => others.snapshot(id) },
      onQuiet: () => onQuiet(id),
      onAsk: () => onAsk(id),
      ...(forConversation.beforeRound ? { beforeRound: () => forConversation.beforeRound(id) } : {}),
    });
    live = { ...live, [id]: made };
    return made;
  }

  /** The lowest colour slot no open tile has, so the tiles on the page are as far apart in colour as can be. */
  function freeSlot(except) {
    const taken = openConvs().filter((id) => id !== except).map((id) => ws.convs[id].slot);
    return Array.from({ length: taken.length + 1 }, (_, i) => i).find((slot) => !taken.includes(slot));
  }

  function add(initial, { name = '', title = '' } = {}) {
    const id = newConvId();
    patchWs({ convs: { ...ws.convs, [id]: { name, title, slot: freeSlot(), at: now(), unreadAt: 0, sessionIds: [], summary: {} } } });
    conv(id, initial);
    refresh(id);
    return id;
  }

  // tiles, focus and full are the current workspace's own; spaces has every workspace that holds a tile.
  // Sizes are said only for tiles still on their workspace: a closed or moved tile's size goes with it.
  const layout = () => ({ space: ws.space, spaces: ws.spaces, modes: ws.modes, sizes: Spaces.tidySizes(ws.sizes, ws.spaces), names: ws.names || {}, files: ws.files || {}, ...cur(), setup, models: others.names(), workDir: ws.workDir, motion: ws.motion !== false });
  const announce = () => emit('workspace', layout());

  /** Another tile is in front. Looking at an answer later reads nothing: it is read by being marked, or answered. */
  function look() {
    const { focus } = cur();
    if (focus && ws.convs[focus]) emit('conv', summary(focus));
  }

  /**
   * Puts a conversation in front: as a new tile on this workspace, after the focused one; or, when it
   * is a tile already, by going to the workspace it is on.
   */
  function show(id, to = 0) {
    const was = spaceOf(ws.spaces, id);
    const on = was || to;
    if (!was) {
      const clash = openConvs().some((other) => ws.convs[other].slot === ws.convs[id].slot);
      if (clash) patchMeta(id, { slot: freeSlot(id) });
    }
    patchWs({ space: on || ws.space, spaces: Spaces.put(ws.spaces, on || ws.space, id) });
    emit('items', { conv: id, items: conv(id).snapshot().items });
    emit('conv', summary(id));
    announce();
    return id;
  }

  /** @param {{cwd?:string, work?:boolean, space?:number}} what a folder to work in, the last work folder, or neither for a chat; space: the workspace to put it on */
  function newTile({ cwd, work, space } = {}) {
    const dir = cwd || (work || !chatDir ? ws.workDir : '');
    if (cwd) patchWs({ workDir: cwd });
    return show(add(dir ? { cwd: dir, chat: false } : { cwd: ws.workDir, chat: true }), space || 0);
  }

  /** The process that has this session outside this Flaude (a terminal), or 0. */
  const heldPid = (sessionId) => { const on = sessionId ? fleet.holders(sessionId)[0] : null; return on ? on.pid : 0; };

  const ownerOf = (sessionId) => Object.keys(ws.convs).find((id) => ws.convs[id].sessionIds.includes(sessionId));

  /** A session not yet Flaude's, as it can be carried on here: its record is there and so is its folder. */
  async function readable(sessionId) {
    const loaded = await sessions.load(sessionId);
    if (!loaded) return { error: '找不到這場對話' };
    if (!fs.existsSync(loaded.cwd) && !sameDir(loaded.cwd, chatDir || '')) return { error: `這場對話的資料夾不在了：${loaded.cwd}` };
    return { loaded };
  }

  /** A conversation's id for a target that is one already, or a Claude Code session to take in. */
  async function resolve(target) {
    if (ws.convs[target]) return { id: target };
    if (!isUuid(target)) return { error: '找不到這場對話' };
    const mine = ownerOf(target);
    if (mine) return { id: mine };
    const read = await readable(target);
    if (read.error) return read;
    const { loaded } = read;
    const chat = Boolean(chatDir) && sameDir(loaded.cwd, chatDir);
    const id = add({ cwd: chat ? ws.workDir : loaded.cwd, chat, sessionId: loaded.id, started: true, turns: loaded.turns,
      baggage: loaded.baggage, items: loaded.items }, { title: clip(loaded.title || '', NAME_MAX) });
    patchMeta(id, { sessionIds: [loaded.id] });
    return { id };
  }

  /** The process that has a conversation (or a session not taken in yet) outside this Flaude, if any. */
  function heldOutside(target) {
    const owner = ws.convs[target] ? target : isUuid(target) ? ownerOf(target) : '';
    const ids = [owner ? sessionOf(owner) : '', isUuid(target) ? target : ''].filter(Boolean);
    return ids.flatMap((sessionId) => fleet.holders(sessionId))[0] || null;
  }

  async function open(target) {
    // A tile of one of Flaude's own only shows it; taking in a session that is alive elsewhere would be the start of running it twice.
    const held = ws.convs[target] || (isUuid(target) && ownerOf(target)) ? null : heldOutside(target);
    if (held) return { error: heldNote(held.pid) };
    const found = await resolve(target);
    return found.error ? found : { id: show(found.id) };
  }

  /** A tile placed on the workspaces (lib/tileplace.js): a file he opens, or a site Claude opens. */
  function placed({ id, patch }) {
    patchWs(patch);
    announce();
    return { id };
  }
  // Opened from the focused tile when that is a conversation: a question asked under the file goes there.
  const openerOf = () => { const focus = cur().focus; return focus && ws.convs[focus] ? focus : ''; };
  const openFile = (file) => placed(placeFile(ws, file, { newId: newFileId, at: now(), from: openerOf() }));
  const openSite = (conv, file, site) => placed(placeSite(ws, { conv, file, site }, { newId: newFileId, at: now() }));

  function closeFile(id) {
    const { [id]: gone, ...files } = ws.files || {};
    patchWs({ files, spaces: Spaces.drop(ws.spaces, id) });
    if (openTiles().length === 0) { newTile({}); return true; }
    look();
    announce();
    return true;
  }

  function close(id) {
    if (ws.files && ws.files[id]) return closeFile(id);
    // One in the background has no tile to close: closing it gives its process back and lets it go from the background.
    if (!isOpen(id)) {
      if (!ws.convs[id] || !ws.convs[id].kept) return false;
      conv(id).rest();
      patchMeta(id, { kept: false });
      return true;
    }
    patchMeta(id, { kept: false });
    patchWs({ spaces: Spaces.drop(ws.spaces, id) });
    const closed = conv(id);
    closed.rest();
    // A tile nothing was said in leaves nothing behind.
    if (closed.isEmpty()) forget(id);
    // A workspace may stand empty while another holds something; with nothing open anywhere, a fresh chat appears.
    if (openTiles().length === 0) { newTile({}); return true; }
    look();
    announce();
    return true;
  }

  /** Alt+1..9: look at another workspace. */
  function goSpace(n) {
    if (!isSpace(n)) return false;
    patchWs({ space: n });
    look();
    announce();
    return true;
  }

  /** Alt+Shift+R: a workspace's own name, kept in the workspace file; an empty one takes it away. */
  function setSpaceName({ n, name }) {
    if (!isSpace(n) || typeof name !== 'string') return false;
    patchWs({ names: Spaces.withName(ws.names, n, name) });
    announce();
    return true;
  }

  /** How big the tiles of one workspace's layout are, as he made them (a drag, Alt+- and Alt+=, Alt+0 evens). */
  function setSizes({ n, layout: wanted, shares }) {
    const on = Spaces.at(ws.spaces, n).tiles;
    if (!isSpace(n) || !Object.keys(shares || {}).every((id) => on.includes(id))) return false;
    const next = Spaces.withShares(Spaces.tidySizes(ws.sizes, ws.spaces), n, wanted, shares);
    if (next === ws.sizes) return false;
    patchWs({ sizes: next });
    announce();
    return true;
  }

  /** Alt+L, Alt+D: how one workspace (the one being looked at, unless named) lays its tiles out. */
  function setMode({ n, layout: wanted, cols }) {
    const named = wanted !== undefined || cols !== undefined;
    if (!named || (wanted !== undefined && !Spaces.isLayout(wanted)) || (cols !== undefined && !Spaces.isCols(cols))) return false;
    patchWs({ modes: Spaces.withMode(ws.modes, isSpace(n) ? n : ws.space, { layout: wanted, cols }) });
    announce();
    return true;
  }

  /** Alt+Shift+Y: Flaude's movement on or off, for every page. */
  function setMotion(on) {
    patchWs({ motion: Boolean(on) });
    announce();
    return true;
  }

  /** Alt+Shift+1..9: the tile goes to another workspace, and you go with it (as Omarchy does). */
  function moveTile(id, n) {
    if (!isOpen(id) || !isSpace(n)) return false;
    patchWs({ space: n, spaces: Spaces.send(ws.spaces, id, n) });
    look();
    announce();
    return true;
  }

  function forget(id) {
    // The Html documents it showed go with it.
    const shown = ws.convs[id] ? conv(id).renders() : [];
    if (shown.length && forConversation.dropRenders) forConversation.dropRenders(shown);
    const { [id]: gone, ...rest } = ws.convs;
    const { [id]: made, ...others_ } = live;
    if (made) made.shutdown();
    live = others_;
    patchWs({ convs: rest });
    try { store.dropConv(id); } catch { /* a file that is not there is already forgotten */ }
  }

  /** @returns {Promise<{ok:true, conv:string, id:string}|{error:string}>} */
  async function send(target, input) {
    // One conversation is never run in two places at once.
    const held = heldOutside(target);
    if (held) return { error: heldNote(held.pid) };
    const found = await resolve(target);
    if (found.error) return found;
    const stuck = await leftover.clear(found.id);
    if (stuck) return stuck;
    if (input.carry && !conv(found.id).carried(input.carry)) return { error: '旁邊的看法換了或還沒好，再按一次 Alt+C', nothing: true };
    patchMeta(found.id, { unreadAt: 0, at: now() });
    return { ok: true, conv: found.id, id: submitTo(found.id, input) };
  }

  /**
   * The Html tool's frame and read-back go on the tool line that called it. The line is written from the
   * stream a moment before the call arrives; it is looked for a few times before the frame is let go.
   */
  function attachHtml(target, toolUseId, fields, tries = 10) {
    if (!ws.convs[target]) return;
    if (conv(target).attachHtml(toolUseId, fields) || tries <= 1) return;
    setTimeout(() => attachHtml(target, toolUseId, fields, tries - 1), 200);
  }

  /**
   * A `!` line the person typed in a tile: run as their own command in its folder (lib/bang.js). Only the
   * page's send route, for a line marked as typed, ever comes here.
   * @returns {{ok:true, conv:string, id:string}|{error:string}}
   */
  function command(target, text) {
    if (!ws.convs[target]) return { error: '找不到這場對話' };
    patchMeta(target, { at: now() });
    const done = conv(target).command(text);
    return done.error ? done : { ok: true, conv: target, id: done.id };
  }

  /**
   * A conversation that is open in a terminal goes on here instead: the process that holds it there is ended
   * (lib/takeover.js checks it first), then it is resumed. With a sentence it is said at once, in the background
   * when it has no tile; with none it is opened as a tile.
   * @param {{input?:object, force?:boolean}} [how] force: it is at work there, and that was asked about
   * @returns {Promise<{ok:true, id:string}|{error:string, busy?:boolean}>}
   */
  async function takeOver(target, { input, force = false } = {}) {
    const mine = ws.convs[target] ? target : isUuid(target) ? ownerOf(target) : '';
    const wasHeld = Boolean(heldOutside(target));
    // Before anything is ended there: could it be carried on here at all?
    if (!mine) {
      if (!isUuid(target)) return { error: '找不到這場對話' };
      const read = await readable(target);
      if (read.error) return read;
    }
    for (let held = heldOutside(target), tries = 0; held; held = heldOutside(target), tries += 1) {
      if (held.status === 'busy' && !force) return { error: BUSY_THERE, busy: true };
      const done = tries < 3 ? await takeover.take(held, { force }) : { error: `終端機那邊一直有程序開著它（PID ${held.pid}），沒有接過來。` };
      if (done.busy) return { error: BUSY_THERE, busy: true };
      if (done.error) return done;
    }
    const found = await resolve(target);
    if (found.error) return found;
    // Flaude's own copy stopped where the terminal took it up: what was said there is read from its record.
    const record = mine && wasHeld ? await sessions.load(sessionOf(mine)) : null;
    if (record && conv(mine).openSession(record)) emit('items', { conv: mine, items: conv(mine).snapshot().items });
    if (wasHeld) conv(found.id).note('從終端機接過來，在這裡繼續');
    if (!input || !input.text) { show(found.id); return { ok: true, id: found.id }; }
    const stuck = await leftover.clear(found.id);
    if (stuck) return stuck;
    patchMeta(found.id, { unreadAt: 0, at: now(), kept: Boolean(ws.convs[found.id].kept) || !isOpen(found.id) });
    submitTo(found.id, input);
    refresh(found.id);
    return { ok: true, id: found.id };
  }

  /** Ctrl+N in the U panel: a conversation started from the list, asked its first thing at once, with no tile. */
  async function begin(input) {
    const id = add(chatDir ? { cwd: ws.workDir, chat: true } : { cwd: ws.workDir, chat: false });
    patchMeta(id, { kept: true });
    return { ok: true, conv: id, id: submitTo(id, input) };
  }

  /**
   * A conversation started out of sight with its first sentence, named by `title`: work in a folder, or a chat.
   * @returns {string} its id
   */
  // meta: what else is kept of it (a 健檢's check, lib/checks.js); model: the one it starts on, as `/model` would set it.
  function startKept({ cwd = '', title = '', meta = {}, model = '' }, input) {
    const id = add(cwd ? { cwd, chat: false } : { cwd: ws.workDir, chat: Boolean(chatDir) }, { title: clip(title, NAME_MAX) });
    patchMeta(id, { ...meta, kept: true });
    if (model) submitTo(id, { text: `/model ${model}` });
    submitTo(id, input);
    return id;
  }

  /** Asks a conversation something out of sight (lib/trywork.js); short answers are answers too. */
  function askAside(id, how) {
    if (!ws.convs[id]) return Promise.resolve({ error: '找不到這場對話' });
    if (heldOutside(id)) return Promise.resolve({ error: '它正開在終端機裡，先接過來（Enter）' });
    return askApart(id, { ...how, accept: (text) => String(text).trim() });
  }

  /** One conversation as the list has it, with the whole of its latest answer; null when it is gone. */
  function row(id) {
    const base = summary(id);
    if (!base) return null;
    const items = conv(id).snapshot().items;
    const from = items.map((item) => item.kind).lastIndexOf('user');
    const answer = items.slice(from + 1).filter((item) => item.kind === 'text' && item.text).pop();
    return { ...base, answer: answer ? answer.text : '' };
  }

  /** Everything in a conversation's thread, as the page has it; null when it is gone. */
  const items = (id) => (ws.convs[id] ? conv(id).snapshot().items : null);

  /** What a fork starts from: a conversation's own seed, or a session not taken in, read from its record and left where it is. */
  async function seedOf(target) {
    if (ws.convs[target]) return { seed: conv(target).seed(), name: summary(target).name };
    const mine = isUuid(target) ? ownerOf(target) : '';
    if (mine) return seedOf(mine);
    const loaded = isUuid(target) ? await sessions.load(target) : null;
    if (!loaded) return { error: '找不到這場對話' };
    const chat = Boolean(chatDir) && sameDir(loaded.cwd, chatDir);
    const alive = fleet.outside().find((one) => one.id === target);
    return { seed: { cwd: chat ? ws.workDir : loaded.cwd, chat, turns: loaded.turns, baggage: loaded.baggage, items: loaded.items, forkOf: loaded.id },
      name: (alive && alive.name) || loaded.title || baseName(loaded.cwd) };
  }

  const stop = (id) => Boolean(ws.convs[id]) && conv(id).stop();
  /** 收下, 結束 or 否決 on a piece of work handed over (lib/job.js). */
  async function jobAct(id, act, index) {
    if (!ws.convs[id]) return { error: '找不到這場對話' };
    const job = conv(id).snapshot().state.job;
    // A veto is said to Claude: as any sentence, never to a conversation alive in a terminal.
    if (act === 'veto') {
      const held = heldOutside(id);
      if (held) return { error: heldNote(held.pid) };
      const stuck = await leftover.clear(id);
      if (stuck) return stuck;
    }
    const done = conv(id).jobAct(act, index);
    // Taken or ended: the tile it was handed over from hears what it came to, and its talk goes on from there.
    const from = ws.convs[id].jobFrom;
    if (done.ok && act !== 'veto' && job && from && ws.convs[from]) {
      const handCard = ws.convs[id].handCard;
      if (handCard) {
        conv(from).tell(cameTo(job, act));
        conv(from).patchHanded(handCard, { state: act === 'take' ? 'taken' : 'ended' });
      } else conv(from).tell(cameTo(job, act), `旁邊那格的交辦${act === 'take' ? '已收下' : '已結束'}：${job.goal || summary(id).name}`);
      patchMeta(id, { jobFrom: '' });
    }
    // Taken is over: its tile goes, and it waits in the board's 今天收下的 to be opened again.
    if (done.ok && act === 'take') { patchMeta(id, { unreadAt: 0 }); refresh(id); close(id); }
    return done;
  }

  /** The person's answer to what claude asked in a tile. Answering is also having read it. */
  function answer(id, askId, pick) {
    if (!ws.convs[id]) return { error: '找不到這場對話' };
    const done = conv(id).answer(askId, pick);
    if (done.ok) { patchMeta(id, { unreadAt: 0, movedAt: now() }); refresh(id); }
    return done;
  }

  function setPermission(id, mode) {
    return ws.convs[id] ? conv(id).setPermMode(mode) : { error: '找不到這場對話' };
  }

  /** The folder a work conversation runs in; '' for a chat (it has none) or an id that is nobody's. */
  /** A card of Flaude's own in a conversation's thread (lib/actionpage.js): put in, changed, read back. */
  const thread = { note: (id, text) => Boolean(ws.convs[id]) && conv(id).note(text), card: (id, fields, tell) => (ws.convs[id] ? conv(id).card(fields, tell) : ''), patch: (id, item, patch, tell) => Boolean(ws.convs[id]) && conv(id).patchCard(item, patch, tell),
    item: (id, item) => (ws.convs[id] ? conv(id).snapshot().items.find((one) => one.id === item) || null : null),
    items: (id) => (ws.convs[id] ? conv(id).snapshot().items : []),
    // A sentence still waiting its turn, taken back before Claude has it: null when it is no longer waiting.
    takeBack: (id, item) => {
      const back = ws.convs[id] ? conv(id).takeBack(item) : null;
      // The page drops a sentence only when told the thread without it.
      if (back) emit('items', { conv: id, items: conv(id).snapshot().items });
      return back;
    } };
  const workFolder = (id) => (ws.convs[id] && !summary(id).chat ? summary(id).cwd || '' : '');

  /** The / commands for a work conversation: its own process's when it has said, else the last ones any process said. */
  /** For the sheet of what a tile's Claude carries: its folder, and what its latest turn said it started with. */
  function startedWithOf(id) {
    if (!ws.convs[id]) return null;
    const now = summary(id);
    return { cwd: now.cwd || homeDir, chat: Boolean(now.chat), loaded: conv(id).startedWith() };
  }

  function commands(id) {
    if (!ws.convs[id] || summary(id).chat) return [];
    const own = live[id] ? live[id].commands() : [];
    return own.length > 0 ? own : ws.menu || [];
  }

  /** A new conversation that begins with all of this one's and goes its own way; the first is left as it is. */
  async function fork(target, input) {
    const from = await seedOf(target);
    if (from.error) return from;
    const id = add(from.seed, { name: clip(`${bareName(from.name)} ⑂`, NAME_MAX + 2) });
    // Asked its first thing from the list, it starts in the background; with nothing to ask it opens as a tile.
    if (input && input.text) { patchMeta(id, { kept: true }); submitTo(id, input); } else show(id);
    return { id };
  }

  const HANDED_HERE = '（Flaude 自動附註，不是使用者說的：使用者按了「好，交給它做完」，你上一則提議要做的事，已經交給旁邊另一格的 Claude 在同一個資料夾裡做到完。這一格不要再做那件事，也不要再問要不要做；使用者接下來在這裡說的，是另外的事或討論。）';

  /** What a piece of work handed over came to, for the tile it was handed over from. */
  function cameTo(job, act) {
    const rows = (job.done || []).map((row) => `- ${row.text}`).join('\n');
    const verb = act === 'take' ? '做完了，使用者已經收下' : '使用者結束了，沒有做完';
    return `（Flaude 自動附註，不是使用者說的：旁邊那格交辦的事${verb}。目的：${job.goal || '（沒寫）'}${rows ? `\n結果：\n${rows}` : ''}${act === 'take' ? '\n改好的已經在資料夾裡，要用就直接讀，不要重做。' : '\n它做到一半，資料夾裡可能有改到一半的檔。'}）`;
  }

  /**
   * 交辦 from a work tile (lib/job.js): the work goes on in a new tile beside it, with all that was said so far, and
   * this tile stays where it is, for the person to talk on. The two work in the same folder.
   * @returns {Promise<{id:string}|{error:string}>} the tile the work goes on in
   */
  async function handOver(target, input) {
    if (!ws.convs[target]) return { error: '找不到這場對話' };
    if (heldOutside(target)) return { error: '它正開在終端機裡，先接過來（Enter），再交辦' };
    // Only once, on an answer that has just been given: a second press (another tab) finds the note left here.
    const now = conv(target).snapshot();
    const last = now.items[now.items.length - 1];
    if (now.state.mode !== 'idle' || now.state.queued > 0 || !last || last.kind !== 'text') return { error: '這個回答已經交辦過了，或它還在做' };
    if (!String(input.text || '').trim()) return { error: '沒有內容' };
    const from = await seedOf(target);
    if (from.error) return from;
    // The tile's permission mode goes with the work: one set to plan only does not start running things beside it.
    const id = add({ ...from.seed, permMode: now.state.permMode }, { name: clip(`${bareName(from.name)} · 交辦`, NAME_MAX + 5) });
    // Beside it, and the focus stays on the tile the person talks in; out of sight when that one has no tile.
    const n = spaceOf(ws.spaces, target);
    if (n) {
      const space = at(ws.spaces, n);
      const put = Spaces.put({ ...ws.spaces, [n]: { ...space, focus: target } }, n, id);
      patchWs({ spaces: { ...put, [n]: { ...put[n], focus: space.focus } } });
    } else patchMeta(id, { kept: true });
    submitTo(id, { text: input.text, quote: input.quote || '', source: input.source || '', images: [], job: true });
    emit('items', { conv: id, items: conv(id).snapshot().items });
    emit('conv', summary(id));
    announce();
    // Claude here is told too, not only the person: else it goes on asking about what is being done beside it.
    conv(target).tell(HANDED_HERE);
    // And the person sees it as a card that ticks as the work goes, and takes it back when done.
    const handCard = conv(target).handCard({ to: id, name: summary(id).name, state: 'run', goal: '', criteria: [], progress: [], done: null, card: null });
    patchMeta(id, { jobFrom: target, handCard });
    return { id };
  }

  /**
   * 帶去做事: the chat writes what it came to, and a work conversation in the project starts from that
   * alone. The chat stays as it is. The numbers say what was not carried.
   * @returns {Promise<{id:string}|{error:string}>} the work conversation
   */
  async function handoff(id, cwd, { back = false } = {}) {
    if (!ws.convs[id]) return { error: '找不到這場對話' };
    const from = summary(id);
    if (back) return carryBack(id);
    if (!from.chat) return talkOver(id, from);
    if (!cwd) return { error: '沒有資料夾' };
    const packed = await askApart(id);
    if (packed.error) return packed;
    if (!ws.convs[id]) return { error: '找不到這場對話' };
    patchWs({ workDir: cwd });
    const work = add({ cwd, chat: false }, { title: carriedName(baseName(cwd), from.name) });
    conv(work).note(`從聊天帶來 · 聊了 ${packed.turns} 回合、行李 ${wan(packed.baggage)}，只帶 ${packed.text.length} 字過來`);
    show(work);
    // The talk is over: what it came to is handed over whole (lib/job.js).
    submitTo(work, { text: handoffSentence(from.name, packed.text), job: true });
    // Where it went, so the chat's 帶去做事 button can say so and open it (public/tile.js).
    conv(id).note(`已帶到 ${baseName(cwd)} 做事`, { to: work });
    return { id: work };
  }

  /**
   * 帶去聊: the work conversation writes where it stands, and a lean chat opens beside it with only that.
   * The chat remembers where it came from, so its conclusion can go back to the same conversation.
   * @returns {Promise<{id:string}|{error:string}>} the chat
   */
  async function talkOver(id, from) {
    // One conversation is never run in two places at once: not for a sentence, not for this.
    if (heldOutside(id)) return { error: '它正開在終端機裡，先接過來（Enter），再帶去聊' };
    const packed = await askApart(id, { prompt: TALK_PROMPT, verb: '帶去聊', first: '先做幾句，再帶去聊' });
    if (packed.error) return packed;
    if (!ws.convs[id]) return { error: '找不到這場對話' };
    const chat = add({ cwd: ws.workDir, chat: true }, { title: from.name });
    patchMeta(chat, { fromWork: id });
    conv(chat).note(`從做事帶來 · 做了 ${packed.turns} 回合、行李 ${wan(packed.baggage)}，只帶 ${packed.text.length} 字過來`);
    conv(id).note('已帶去聊 · 有結論在那一格按 Alt+G 帶回來');
    show(chat);
    submitTo(chat, { text: talkSentence(from.name, packed.text) });
    return { id: chat };
  }

  /** What such a chat came to goes into the work conversation it came from. */
  async function carryBack(id) {
    const target = ws.convs[id].fromWork;
    if (!target) return { error: '這場聊天不是從做事帶來的' };
    if (!ws.convs[target]) return { error: '原本那場做事的對話不在了，選一個專案帶去' };
    if (heldOutside(target)) return { error: '原本那一格正開在終端機裡，先到那一格接過來' };
    const packed = await askApart(id, { prompt: BACK_PROMPT, verb: '帶回去' });
    if (packed.error) return packed;
    const stuck = await leftover.clear(target);
    if (stuck) return stuck;
    if (!ws.convs[id] || !ws.convs[target]) return { error: '找不到這場對話' };
    // It was picked up somewhere else while the chat was writing.
    if (heldOutside(target)) return { error: '原本那一格剛剛在終端機裡被打開了，結論沒有送過去。先到那一格接過來，再按一次' };
    conv(target).note(`從聊天帶回來 · 只帶 ${packed.text.length} 字`);
    show(target);
    submitTo(target, { text: backSentence(packed.text), job: true });
    conv(id).note(`已帶回 ${summary(target).name} 那一格`);
    return { id: target };
  }

  function rename(id, name) {
    if (!ws.convs[id]) return false;
    patchMeta(id, { name: String(name).trim().slice(0, NAME_MAX) });
    emit('conv', summary(id));
    return true;
  }

  function markRead(id) {
    const sessionId = ws.convs[id] ? sessionOf(id) : id;
    const outside = sessionId in ws.outside;
    if (!ws.convs[id] && !outside) return false;
    if (outside) { const { [sessionId]: read, ...rest } = ws.outside; patchWs({ outside: rest }); }
    if (ws.convs[id]) { patchMeta(id, { unreadAt: 0 }); emit('conv', summary(id)); }
    tellInbox();
    return true;
  }

  /** The list says which conversation is chosen in it ('' when it is put away). */
  function setChosen(id) {
    chosen = typeof id === 'string' ? id : '';
    return true;
  }

  const isChosen = (sessionId) => Boolean(chosen) && (chosen === sessionId || (Boolean(ws.convs[chosen]) && sessionOf(chosen) === sessionId));

  // Whether each session running outside (a terminal, a Claude app) was at work at the last look.
  let outsideBusy = null;
  /**
   * A session outside that starts or stops working is told as 'outside' (the phone's list follows it, and a phone
   * is knocked on when one is done, lib/phonepush.js); a finished one carries how its answer reads.
   */
  function tellOutside(alive) {
    const now = Object.fromEntries(alive.map((one) => [one.id, Boolean(one.busy)]));
    const was = outsideBusy;
    outsideBusy = now;
    // The first look after a start: the ones at work are told as they are (the phone notes them, and knocks when
    // they finish); nothing else is known to have changed. Without it a turn running across a restart of Flaude
    // would finish without a knock.
    const changed = was ? Object.keys(now).filter((id) => now[id] !== Boolean(was[id])) : Object.keys(now).filter((id) => now[id]);
    changed.forEach((id) => {
      const on = alive.find((one) => one.id === id);
      // One the Claude App runs (remote control) carries its link there: a tap on its notice goes to the app.
      const base = { id, kind: 'session', name: (on && on.name) || '', mode: now[id] ? 'chat' : 'idle', asking: 0, app: on && on.pid ? appLinkOf(on.pid) : '' };
      if (now[id]) { emit('outside', base); return; }
      sessions.load(id).then((read) => emit('outside', { ...base, ...previewOf(read ? read.items : []) }), () => emit('outside', base));
    });
  }

  /** One look at the sessions running outside: a turn that ended there is unread here. */
  function tick() {
    const { unread, alive } = fleet.step(ws.outside, (sessionId) => visible && isChosen(sessionId));
    tellOutside(alive || []);
    if (JSON.stringify(unread) !== JSON.stringify(ws.outside)) {
      const changed = Object.keys({ ...unread, ...ws.outside }).filter((id) => unread[id] !== ws.outside[id]);
      patchWs({ outside: unread });
      changed.map(ownerOf).filter(Boolean).forEach((id) => emit('conv', summary(id)));
    }
    recoverCut();
    tellInbox();
  }

  /**
   * A round that a restart cut off, whose claude went on by itself and finished: once nothing holds the session
   * any more, its answer is looked for in Claude's own record (a few times, not for ever) and put where the half
   * answer stood. It arrives as any answer does: unread.
   */
  function recoverCut() {
    const due = Object.keys(ws.convs).filter((id) => {
      const cut = live[id] ? (live[id].lost() || {}).cut : (ws.convs[id].summary || {}).cut;
      const looked = lookedFor[id] || { at: 0, tries: 0 };
      return cut && sessionOf(id) && looked.tries < RECOVER_TRIES && now() - looked.at >= RECOVER_EVERY_MS && !heldOutside(id);
    });
    if (due.length === 0) return;
    lookedFor = { ...lookedFor, ...Object.fromEntries(due.map((id) => [id, { at: now(), tries: ((lookedFor[id] || {}).tries || 0) + 1 }])) };
    recovery = recovery.then(() => Promise.all(due.map(async (id) => {
      const record = await Promise.resolve(sessions.load(sessionOf(id))).catch(() => null);
      if (!record || !ws.convs[id] || heldOutside(id) || !conv(id).recover(record)) return;
      patchMeta(id, { unreadAt: now(), at: now() });
      refresh(id);
      emit('items', { conv: id, items: conv(id).snapshot().items });
      emit('conv', summary(id));
      tellInbox();
    }))).catch(() => undefined);
  }

  /** How many answers are unread and how many conversations are at work, tiles or not, here or in a terminal. */
  function inbox() {
    const mine = Object.keys(ws.convs).map((id) => { const on = heldOutside(id); return on && on.status === 'busy' ? { ...summary(id), mode: 'chat' } : summary(id); });
    const known = Object.keys(ws.convs).map(sessionOf).filter(Boolean);
    const theirs = fleet.outside().filter((one) => !known.includes(one.id))
      .map((one) => ({ unreadAt: ws.outside[one.id] || 0, mode: one.busy ? 'chat' : 'idle' }));
    return inboxOf(mine.concat(theirs));
  }

  function tellInbox() {
    const counts = inbox();
    const key = JSON.stringify(counts);
    if (key === told) return;
    told = key;
    emit('inbox', counts);
  }

  /** The page moved things on one workspace: the same tiles in another order, another focus, or it went out of sight. */
  function setLayout({ space, tiles, focus, full, visible: seen }) {
    visible = Boolean(seen);
    const n = isSpace(space) ? space : ws.space;
    const next = Spaces.relaid(ws.spaces, n, { tiles, focus, full });
    if (!next) return false;
    patchWs({ spaces: next });
    return true;
  }

  const setWatched = (watched) => { if (!watched) { visible = false; chosen = ''; } };

  async function list() {
    const mine = Object.keys(ws.convs).map(summary).filter((row) => row.open || !row.empty).map((row) => ({ ...row, kind: 'conv' }));
    const known = Object.values(ws.convs).flatMap((meta) => meta.sessionIds);
    const alive = fleet.outside();
    const held = (sessionId) => alive.find((one) => one.id === sessionId);
    const found = (await sessions.list({ keep: alive.map((one) => one.id) })).filter((s) => !known.includes(s.id)).map((s) => {
      const on = held(s.id);
      // A name given in Claude Code (/rename) is the name; else the one the terminal shows, else the first sentence.
      return { kind: 'session', id: s.id, name: s.given || (on && on.name) || s.title || baseName(s.cwd), named: Boolean(s.given), at: s.at, cwd: s.cwd, chat: Boolean(chatDir) && sameDir(s.cwd, chatDir),
        turns: s.turns, baggage: s.baggage, level: s.level, said: s.said || '', reply: s.reply || '', waiting: false, open: false,
        live: Boolean(on), pid: on ? on.pid : 0, mode: on && on.busy ? 'chat' : 'idle', unreadAt: ws.outside[s.id] || 0,
        // Opened by the Claude app (`claude remote-control`): answered there, not typed into from here.
        app: on ? appLinkOf(on.pid) : '' };
    });
    // One of Flaude's own that was picked up in a terminal says so: it cannot be said to from here meanwhile.
    const own = mine.map((row) => { const on = held(row.sessionId); return on ? { ...row, outside: on.pid, mode: on.busy ? 'chat' : row.mode } : row; });
    return { rows: sortRows(own.concat(found)), inbox: inbox() };
  }

  /** The last exchange of a conversation or session: what was asked and what came back. */
  /** @param {string} target @param {{rounds?:number}} [opts] rounds: how many of the last exchanges, 1 the last alone */
  async function peek(target, { rounds = 1 } = {}) {
    // One of Flaude's own that is being carried on in a terminal is read from its record there: Flaude's copy stopped where it left.
    const record = ws.convs[target] ? (heldOutside(target) ? sessionOf(target) : '') : isUuid(target) ? target : '';
    const read = record ? await sessions.load(record) : null;
    const items = read ? read.items : ws.convs[target] ? conv(target).snapshot().items : [];
    const users = items.map((item, i) => (item.kind === 'user' ? i : -1)).filter((i) => i >= 0);
    if (rounds > 1) {
      // The last few exchanges, their end kept whole: cut says that there is more before them.
      const start = users.length ? users[Math.max(0, users.length - Math.min(rounds, ROUNDS_MAX))] : 0;
      const shown = items.slice(start).slice(-ROUNDS_ITEMS);
      return { items: shown, cut: shown.length < items.length };
    }
    const from = users.length ? users[users.length - 1] : -1;
    const exchange = items.slice(Math.max(0, from));
    // cut: the exchange goes on past what is shown, so its last words here are not what it ended with.
    return { items: exchange.slice(0, PEEK_ITEMS), cut: exchange.length > PEEK_ITEMS };
  }

  function snapshot() {
    return { ...layout(), inbox: inbox(), limits: limitsKeep ? limitsKeep.current() : limits, rests: others.rests ? others.rests() : {},
      convs: Object.fromEntries(openConvs().map((id) => [id, summary(id)])),
      items: Object.fromEntries(openConvs().map((id) => [id, conv(id).snapshot().items])),
      others: Object.fromEntries(openConvs().map((id) => [id, others.snapshot(id)])) };
  }

  function setSetup(status) {
    setup = status;
    announce();
  }

  function shutdown() {
    Object.values(live).forEach((one) => one.shutdown());
    const remembered = Object.keys(live).filter((id) => ws.convs[id]).map((id) => {
      const { mode, queued, asking, tasks, doing, ...kept } = fresh(id);
      return [id, { ...ws.convs[id], summary: kept }];
    });
    ws = { ...ws, convs: { ...ws.convs, ...Object.fromEntries(remembered) } };
    saveNow();
  }

  /** At a start: which of the recent conversations out of sight hold a sentence that never arrived, read from their own files. */
  function findLost() {
    Object.keys(ws.convs).filter((id) => !live[id] && now() - (ws.convs[id].at || 0) < LOST_LOOK_MS).forEach((id) => {
      let items = [];
      try { items = store.forConv(id).load().items || []; } catch { return; }
      const { lost, cut } = previewOf(items);
      const known = ws.convs[id].summary || {};
      if (lost !== (known.lost || '') || cut !== Boolean(known.cut)) patchMeta(id, { summary: { ...known, lost, cut } });
    });
  }

  /** What was saved last time; the one conversation of the Flaude before tiles is carried over as the first tile. */
  function start() {
    const { dropped, ...saved } = tidy(store.loadWorkspace(), homeDir);
    ws = saved;
    dropped.forEach((id) => { try { store.dropConv(id); } catch { /* already gone */ } });
    openConvs().forEach((id) => conv(id));
    findLost();
    if (openTiles().length > 0) return;
    const old = store.loadWorkspace() ? {} : store.load();
    const carried = Array.isArray(old.items) && (old.items.length > 0 || old.sessionId);
    if (!carried) { newTile({}); return; }
    const first = old.items.find((item) => item.kind === 'user');
    const id = add(old, { title: first ? clip(typedOf(first.text).split('\n')[0], NAME_MAX) : '' });
    if (old.sessionId) patchMeta(id, { sessionIds: [old.sessionId] });
    show(id);
  }

  start();
  /** Every conversation that is in memory now, as the list sees it. */
  const summaries = () => Object.keys(live).map(summary).filter(Boolean);

  return { startKept, askAside, heldOutside, rest: (id) => Boolean(ws.convs[id]) && conv(id).rest(), row, items, summaries, resend, resumeCut, recovering: () => recovery,
    /** Whether a Claude Code session is one of the conversations held here (now or earlier in their lives). */
    ownsSession: (sessionId) => Boolean(ownerOf(sessionId)) || Object.keys(ws.convs).some((id) => sessionOf(id) === sessionId), askOthers, snapshot, newTile, open, close, goSpace, moveTile, setMode, setSizes, setBlockEdit: keep.setBlockEdit, saveAnswer: keep.saveAnswer, setMotion, handoff, handCard: cards.press, send, command, attachHtml, begin, takeOver, stop, jobAct, handOver, answer, setPermission, commands, startedWithOf, openFile, openSite, isWatched, workFolder, thread, fork, rename, setSpaceName, markRead, setLayout, setWatched, setChosen, tick, inbox, list, peek, setSetup,
    announce, shutdown, summary, setCruised };
}

module.exports = { createWorkspace };
