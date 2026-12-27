const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createWorkspace } = require('../lib/workspace');
const { createStore } = require('../lib/store');
const { createOthers } = require('../lib/others');
const { readRunning } = require('../lib/running');
const Unread = require('../public/unread.js');
const { sortRows, trayOf, trays, inboxOf, tagOf, nextUnread } = require('../public/preview.js');
const { tempDir } = require('./fixtures/tmp');

const UUID = '11111111-2222-3333-4444-555555555555';
const OTHER = '99999999-2222-3333-4444-555555555555';

function fakeClaude() {
  const procs = [];
  let pid = 500;
  const spawnClaude = (opts) => {
    pid += 1;
    const proc = { pid, opts, sent: [], closed: false, send: (text) => { proc.sent.push(text); }, interrupt() {}, close: () => { proc.closed = true; } };
    procs.push(proc);
    return proc;
  };
  const reply = (proc, text, sessionId = 'x') => {
    proc.opts.onRow({ type: 'system', subtype: 'init', session_id: sessionId });
    proc.opts.onRow({ type: 'assistant', message: { id: `m${Math.random()}`, content: [{ type: 'text', text }], usage: { input_tokens: 1000 } } });
    proc.opts.onRow({ type: 'result', is_error: false, result: text });
  };
  return { procs, spawnClaude, reply };
}

const SESSION = { id: UUID, at: 5, title: '終端機開的', cwd: os.tmpdir(), turns: 3, baggage: 70000, level: 'ok', said: '問', reply: '答' };
const sessionsOf = (list) => ({
  list: async () => list,
  load: async (id) => (list.some((s) => s.id === id) ? { id, cwd: os.tmpdir(), turns: 3, baggage: 70000, title: '終端機開的',
    items: [{ id: 'h0', kind: 'user', text: '問', era: 0 }, { id: 'h1', kind: 'text', text: '答', era: 0 }] } : null),
});

function setup({ running = [], sessions = [SESSION], dataDir } = {}) {
  const dir = dataDir || tempDir('flaude-fleet-');
  const claude = fakeClaude();
  const events = [];
  const emit = (type, data) => events.push({ type, data });
  const state = { running };
  let n = 0;
  let k = 0;
  let clock = 1000;
  // The first session Flaude itself begins is UUID; later ones are told apart by their first digits.
  const newId = () => { k += 1; return k === 1 ? UUID : `${String(k).padStart(8, '0')}-2222-3333-4444-555555555555`; };
  const ws = createWorkspace({
    newId,
    store: createStore(dir), emit, others: createOthers({ emit }), spawnClaude: claude.spawnClaude, relayAt: 250000,
    homeDir: 'C:\\home', chatDir: 'C:\\data\\chat', saveBaton: () => 'baton.md', sessions: sessionsOf(sessions),
    running: { list: () => state.running },
    newConvId: () => { n += 1; return `c-${n}`; }, now: () => { clock += 1000; return clock; }, keepImage: () => 'img', saveDelayMs: 0,
  });
  return { ws, claude, events, state, dataDir: dir, of: (type) => events.filter((e) => e.type === type).map((e) => e.data) };
}

const live = (patch = {}) => ({ pid: 4242, id: UUID, cwd: os.tmpdir(), name: '修上傳', status: 'idle', at: 9000, ...patch });

test('running: the sessions Claude Code says are alive, read from its own files; a process that is gone is left out', () => {
  const dir = tempDir('flaude-run-');
  const put = (pid, body) => fs.writeFileSync(path.join(dir, `${pid}.json`), typeof body === 'string' ? body : JSON.stringify(body));
  put(11, { pid: 11, sessionId: UUID, cwd: 'C:\\proj', name: '修上傳', status: 'busy', updatedAt: 70, kind: 'interactive' });
  put(12, { pid: 12, sessionId: OTHER, cwd: 'C:\\x', status: 'idle', updatedAt: 60 });
  put(13, { pid: 13, sessionId: 'not-a-uuid', cwd: 'C:\\x', status: 'idle' });
  put(14, '{ half a file');
  put(15, { pid: 15, sessionId: OTHER, cwd: 'C:\\gone', status: 'busy' });
  fs.writeFileSync(path.join(dir, '11.abc.key'), 'x');
  const found = readRunning(dir, (pid) => pid !== 15);
  assert.deepEqual(found, [
    { pid: 11, id: UUID, cwd: 'C:\\proj', name: '修上傳', status: 'busy', at: 70, started: 0 },
    { pid: 12, id: OTHER, cwd: 'C:\\x', name: '', status: 'idle', at: 60, started: 0 },
  ]);
  assert.deepEqual(readRunning(path.join(dir, 'nowhere'), () => true), []);
});

test('unread rules: a turn that ends is unread unless it was looked at as it ended; at work again reads it', () => {
  const idle = { id: 'a', busy: false };
  const busy = { id: 'a', busy: true };
  const one = Unread.step({}, {}, [busy], 10, null);
  assert.deepEqual(one, { working: { a: 10 }, unread: {}, came: [] });
  const two = Unread.step(one.working, one.unread, [idle], 25, null);
  assert.deepEqual([two.working, two.unread, two.came.map((c) => [c.id, c.worked, c.watched])], [{}, { a: 25 }, [['a', 15, false]]]);
  assert.deepEqual(Unread.step(two.working, two.unread, [idle], 30, () => true).unread, { a: 25 }, 'looking at it later reads nothing');
  assert.deepEqual(Unread.step(two.working, two.unread, [busy], 40, null).unread, {}, 'answered: at work again');
  assert.deepEqual(Unread.step(one.working, {}, [idle], 25, (s) => s.id === 'a').unread, {}, 'seen to end');
  assert.deepEqual(Unread.prune({ a: 1, b: 2 }, ['b']), { b: 2 });
  assert.deepEqual(Unread.without({ a: 1, b: 2 }, 'a'), { b: 2 });
});

test('a session at work in a terminal is in the list as alive, with its own name and whether it is at work', async () => {
  const t = setup({ running: [live({ status: 'busy' })] });
  const row = (await t.ws.list()).rows.find((r) => r.id === UUID);
  assert.deepEqual([row.kind, row.live, row.mode, row.name, row.pid], ['session', true, 'chat', '修上傳', 4242]);
  t.state.running = [live()];
  const idle = (await t.ws.list()).rows.find((r) => r.id === UUID);
  assert.deepEqual([idle.live, idle.mode], [true, 'idle']);
  t.state.running = [];
  const gone = (await t.ws.list()).rows.find((r) => r.id === UUID);
  assert.deepEqual([gone.live, gone.name], [false, '終端機開的']);
});

test('one conversation is never run in two places: a session alive in a terminal is not said to and not opened; a fork is its own', async () => {
  const t = setup({ running: [live()] });
  const sent = await t.ws.send(UUID, { text: '接著做' });
  assert.match(sent.error, /終端機/);
  assert.match(sent.error, /4242/);
  assert.equal(t.claude.procs.length, 0, 'nothing was started');
  assert.equal((await t.ws.list()).rows.find((r) => r.id === UUID).kind, 'session', 'and it was not taken in');
  assert.match((await t.ws.open(UUID)).error, /終端機/);
  const forked = await t.ws.fork(UUID);
  assert.ok(forked.id);
  await t.ws.send(forked.id, { text: '走另一條路' });
  assert.deepEqual([t.claude.procs[0].opts.resume, t.claude.procs[0].opts.fork], [UUID, true]);
  t.state.running = [];
  assert.equal((await t.ws.send(UUID, { text: '現在可以了' })).ok, true);
});

test('a conversation of Flaude\'s own that was picked up in a terminal is not said to while it is alive there; its own process does not count', async () => {
  const t = setup({ sessions: [] });
  await t.ws.send('c-1', { text: '一' });
  t.claude.reply(t.claude.procs[0], 'a', UUID);
  t.state.running = [live({ pid: t.claude.procs[0].pid })];
  assert.equal((await t.ws.send('c-1', { text: '二' })).ok, true, 'the one process on it is Flaude\'s own');
  t.claude.reply(t.claude.procs[0], 'b', UUID);
  t.state.running = [live({ pid: t.claude.procs[0].pid }), live({ pid: 7777 })];
  const refused = await t.ws.send('c-1', { text: '三' });
  assert.match(refused.error, /7777/);
  assert.equal(t.claude.procs[0].sent.length, 2);
  const row = (await t.ws.list()).rows.find((r) => r.id === 'c-1');
  assert.equal(row.outside, 7777);
  // The one in the terminal is the one named, whichever of the two has the lower process id.
  t.state.running = [live({ pid: 77 }), live({ pid: t.claude.procs[0].pid })];
  assert.match((await t.ws.send('c-1', { text: '三' })).error, /PID 77）/);
  t.state.running = [live({ pid: t.claude.procs[0].pid }), live({ pid: 7777 })];
  // Named by its session instead of its own id, it is refused all the same.
  assert.match((await t.ws.send(UUID, { text: '四' })).error, /7777/);
  assert.equal(t.claude.procs[0].sent.length, 2);
  // Looking at its tile is not running it.
  assert.ok((await t.ws.open(UUID)).id);
});

test('a conversation of Flaude\'s own that is at work in a terminal counts as at work, and its record there is what the list shows', async () => {
  const t = setup({ sessions: [SESSION] });
  await t.ws.send('c-1', { text: '一' });
  t.claude.reply(t.claude.procs[0], 'a', UUID);
  t.ws.markRead('c-1');
  assert.equal(t.ws.inbox().busy, 0);
  assert.equal((await t.ws.peek('c-1')).items[0].text, '一');
  t.state.running = [live({ pid: t.claude.procs[0].pid }), live({ pid: 7777, status: 'busy' })];
  assert.equal(t.ws.inbox().busy, 1);
  assert.deepEqual((await t.ws.peek('c-1')).items.map((item) => item.text), ['問', '答']);
});

test('a session in a terminal whose turn ends is unread, with nothing of Flaude\'s running it; marked read, or at work again, reads it', async () => {
  const t = setup({ running: [live({ status: 'busy' })] });
  t.ws.tick();
  t.state.running = [live()];
  t.ws.tick();
  const row = (await t.ws.list()).rows.find((r) => r.id === UUID);
  assert.ok(row.unreadAt > 0);
  assert.deepEqual(t.of('inbox').pop(), { unread: 1, busy: 0, waiting: 0 });
  assert.equal(t.ws.markRead(UUID), true);
  assert.equal((await t.ws.list()).rows.find((r) => r.id === UUID).unreadAt, 0);
  t.state.running = [live({ status: 'busy' })];
  t.ws.tick();
  assert.deepEqual(t.of('inbox').pop(), { unread: 0, busy: 1, waiting: 0 });
  t.state.running = [live()];
  t.ws.tick();
  t.state.running = [live({ status: 'busy' })];
  t.ws.tick();
  assert.equal((await t.ws.list()).rows.find((r) => r.id === UUID).unreadAt, 0, 'at work again: answered where it runs');
});

test('what is unread in a terminal outlasts a restart, and goes when the session is closed there', async () => {
  const t = setup({ running: [live({ status: 'busy' })] });
  t.ws.tick();
  t.state.running = [live()];
  t.ws.tick();
  t.ws.shutdown();
  const again = setup({ running: [live()], dataDir: t.dataDir });
  assert.ok((await again.ws.list()).rows.find((r) => r.id === UUID).unreadAt > 0);
  again.state.running = [];
  again.ws.tick();
  assert.equal((await again.ws.list()).rows.find((r) => r.id === UUID).unreadAt, 0);
});

test('unread: seen to end while chosen in the list is read; going to its tile later reads nothing', async () => {
  const t = setup({ sessions: [] });
  t.ws.newTile({});
  t.ws.setLayout({ tiles: ['c-1', 'c-2'], focus: 'c-2', full: false, visible: true });
  await t.ws.send('c-1', { text: '背景的' });
  t.ws.setChosen('c-1');
  t.claude.reply(t.claude.procs[0], 'a');
  assert.equal(t.ws.snapshot().convs['c-1'].unreadAt, 0, 'chosen in the list as it ended');
  t.ws.setChosen('');
  await t.ws.send('c-1', { text: '再一句' });
  t.claude.reply(t.claude.procs[0], 'b');
  assert.ok(t.ws.snapshot().convs['c-1'].unreadAt > 0);
  t.ws.setLayout({ tiles: ['c-1', 'c-2'], focus: 'c-1', full: false, visible: true });
  assert.ok(t.ws.snapshot().convs['c-1'].unreadAt > 0, 'the focus passing over it is not reading it');
  t.ws.markRead('c-1');
  assert.equal(t.ws.snapshot().convs['c-1'].unreadAt, 0);
  // A session in a terminal, chosen in the list as its turn ends.
  const o = setup({ running: [live({ status: 'busy' })] });
  o.ws.setLayout({ tiles: ['c-1'], focus: 'c-1', full: false, visible: true });
  o.ws.tick();
  o.ws.setChosen(UUID);
  o.state.running = [live()];
  o.ws.tick();
  assert.equal((await o.ws.list()).rows.find((r) => r.id === UUID).unreadAt, 0);
});

test('a conversation can be started and forked from the list without a tile', async () => {
  const t = setup({ sessions: [] });
  const made = await t.ws.begin({ text: '背景開始' });
  assert.equal(made.ok, true);
  assert.deepEqual(t.ws.snapshot().tiles, ['c-1'], 'no tile was opened');
  assert.equal(t.claude.procs[0].sent[0], '背景開始');
  t.claude.reply(t.claude.procs[0], '好', UUID);
  const row = (await t.ws.list()).rows.find((r) => r.id === made.conv);
  assert.deepEqual([row.open, row.reply, row.unreadAt > 0, row.alive], [false, '好', true, true]);
  const forked = await t.ws.fork(made.conv, { text: '另一條路' });
  assert.deepEqual(t.ws.snapshot().tiles, ['c-1'], 'a fork asked something at once stays in the background');
  assert.deepEqual([t.claude.procs[1].opts.resume, t.claude.procs[1].opts.fork, t.claude.procs[1].sent[0]], [UUID, true, '另一條路']);
  assert.equal((await t.ws.list()).rows.find((r) => r.id === forked.id).name, '背景開始 ⑂');
});

test('a conversation in the background stays there when its process is put to rest; closing it from the list is what closes it', async () => {
  const t = setup({ sessions: [] });
  const made = await t.ws.begin({ text: '背景開始' });
  t.claude.reply(t.claude.procs[0], '好', UUID);
  t.ws.markRead(made.conv);
  const rowNow = async () => (await t.ws.list()).rows.find((r) => r.id === made.conv);
  assert.deepEqual([(await rowNow()).kept, trayOf(await rowNow()), tagOf(await rowNow(), 0)], [true, 'read', '背景']);
  // Its process given back (idle long enough, or a restart): it is still a conversation in the background.
  const again = setup({ sessions: [], dataDir: t.dataDir });
  const rested = (await again.ws.list()).rows.find((r) => r.id === made.conv);
  assert.deepEqual([rested.alive, rested.kept, trayOf(rested), tagOf(rested, 0)], [false, true, 'read', '背景']);
  // Let go while at work: it leaves the background all the same, and may finish what it was doing.
  const busy = await again.ws.begin({ text: '還在跑' });
  assert.equal(again.ws.close(busy.conv), true);
  again.claude.reply(again.claude.procs[0], '好', '00000008-2222-3333-4444-555555555555');
  again.ws.markRead(busy.conv);
  assert.equal(trayOf((await again.ws.list()).rows.find((r) => r.id === busy.conv)), 'closed');
  assert.equal(again.ws.close(made.conv), true);
  const closed = (await again.ws.list()).rows.find((r) => r.id === made.conv);
  assert.deepEqual([closed.kept, trayOf(closed)], [false, 'closed']);
  // Opened as a tile and that tile closed, it is closed like any other.
  const other = await again.ws.begin({ text: '第二場' });
  again.claude.reply(again.claude.procs[1], '好', '00000009-2222-3333-4444-555555555555');
  again.ws.markRead(other.conv);
  await again.ws.open(other.conv);
  again.ws.close(other.conv);
  assert.equal(trayOf((await again.ws.list()).rows.find((r) => r.id === other.conv)), 'closed');
});

test('the list in trays: unread, at work, open in a terminal, read, closed; each with its count', () => {
  const rows = [
    { id: 'old', kind: 'session', live: false, at: 9 },
    { id: 'closed', kind: 'conv', open: false, mode: 'idle', unreadAt: 0, at: 5 },
    { id: 'term', kind: 'session', live: true, mode: 'idle', unreadAt: 0, at: 4 },
    { id: 'open', kind: 'conv', open: true, mode: 'idle', unreadAt: 0, at: 1 },
    { id: 'termbusy', kind: 'session', live: true, mode: 'chat', unreadAt: 0, at: 2 },
    { id: 'busy', kind: 'conv', open: false, mode: 'chat', unreadAt: 0, at: 3 },
    { id: 'unread', kind: 'conv', open: false, mode: 'idle', unreadAt: 7, at: 3 },
    { id: 'termunread', kind: 'session', live: true, mode: 'idle', unreadAt: 8, at: 3 },
  ];
  // One with no tile whose process is still there is in the background, not closed (the U panel's 背景).
  const bg = { id: 'bg', kind: 'conv', open: false, kept: true, alive: false, mode: 'idle', unreadAt: 0, at: 1 };
  // Its tile was shut while it was at work: once it has finished and been read it is in the closed tray, process or not.
  assert.equal(trayOf({ ...bg, kept: false, alive: true }), 'closed');
  assert.deepEqual([trayOf(bg), tagOf(bg, 0), tagOf({ ...bg, open: true, space: 3 }, 0), tagOf(rows[2], 0), tagOf(rows[5], 0)], ['read', '背景', '工作區 3', '終端機', '在跑']);
  assert.deepEqual([nextUnread(rows, 'unread'), nextUnread(rows, 'termunread'), nextUnread([bg], 'bg')], ['termunread', 'unread', '']);
  assert.deepEqual(sortRows(rows).map((r) => r.id), ['termunread', 'unread', 'busy', 'termbusy', 'term', 'open', 'closed', 'old']);
  assert.deepEqual(rows.map(trayOf), ['closed', 'closed', 'terminal', 'read', 'busy', 'busy', 'unread', 'terminal']);
  assert.deepEqual(trays(rows).map((t) => [t.name, t.title, t.rows.length]), [['terminal', '終端機開著的', 2], ['unread', '沒讀的', 1], ['busy', '在跑', 2], ['read', '讀過的', 1], ['closed', '已關閉', 2]]);
  assert.deepEqual(sortRows(rows, 'busy').slice(0, 2).map((r) => r.id), ['busy', 'termbusy'], 'those at work can be set first');
  assert.deepEqual(inboxOf(rows), { unread: 2, busy: 2, waiting: 0 });
});

test('the list: one where Claude waits for an answer says so, not that it is running', () => {
  const waiting = { id: 'ask', kind: 'conv', open: true, space: 1, mode: 'chat', asking: 1, unreadAt: 0, at: 3 };
  assert.equal(tagOf(waiting, 0), '等你回答');
  assert.equal(tagOf({ ...waiting, asking: 0 }, 0), '在跑', 'nothing asked: it is only at work');
  assert.equal(trayOf(waiting), 'wait', 'it stands first, with all that waits for him');
});

test('a round a restart cut off, that the claude it was said to finished by itself: its answer is read from Claude\'s record', async () => {
  const first = setup();
  await first.ws.send('c-1', { text: '做到一半的事' });
  first.claude.procs[0].opts.onRow({ type: 'system', subtype: 'init', session_id: UUID });
  // The server goes away here. The claude it started is still at work on the round.
  const record = { id: UUID, cwd: os.tmpdir(), turns: 4, baggage: 80000, title: 't', ended: false,
    items: [{ id: 'h0', kind: 'user', text: '做到一半的事', era: 0 }, { id: 'h1', kind: 'tool', name: 'Bash', summary: 'ls', era: 0 }] };
  const loads = [];
  const sessions = { list: async () => [], load: async (id) => { loads.push(id); return id === UUID ? record : null; } };
  const state = { running: [live({ status: 'busy' })] };
  let clock = 5000;
  const events = [];
  const ws = createWorkspace({ store: createStore(first.dataDir), emit: (type, data) => events.push({ type, data }), others: createOthers({ emit: () => {} }),
    spawnClaude: first.claude.spawnClaude, relayAt: 250000, homeDir: 'C:\\home', chatDir: 'C:\\data\\chat', saveBaton: () => 'b.md', sessions,
    running: { list: () => state.running }, now: () => { clock += 30000; return clock; }, keepImage: () => 'img', saveDelayMs: 0 });
  const cutItem = () => ws.items('c-1').find((it) => it.kind === 'user');
  assert.equal(cutItem().cut, true);
  ws.tick();
  await ws.recovering();
  assert.equal(cutItem().cut, true, 'still at work elsewhere: left alone');
  assert.deepEqual(loads, []);
  // It is done and gone; but the record does not end with a finished answer yet.
  state.running = [];
  ws.tick();
  await ws.recovering();
  assert.equal(cutItem().cut, true);
  record.ended = true;
  record.items = record.items.concat({ id: 'h2', kind: 'text', text: '做完了：三個檔都改好。', era: 0 });
  ws.tick();
  await ws.recovering();
  assert.equal(Boolean(cutItem().cut), false);
  assert.deepEqual(ws.items('c-1').map((it) => [it.kind, it.text || it.name]), [['user', '做到一半的事'], ['tool', 'Bash'], ['text', '做完了：三個檔都改好。']]);
  const row = ws.row('c-1');
  assert.equal(row.answer, '做完了：三個檔都改好。');
  assert.ok(row.unreadAt > 0, 'an answer that came while nobody looked is unread');
  assert.equal(Boolean(row.lost), false);
  assert.ok(events.some((e) => e.type === 'items' && e.data.conv === 'c-1'));
  // Nothing more is read once it is back.
  const read = loads.length;
  ws.tick();
  await ws.recovering();
  assert.equal(loads.length, read);
});

test('a cut round whose record holds another sentence last, or no finished answer, is not touched', async () => {
  const { createConversation } = require('../lib/conversation');
  const saved = { cwd: os.tmpdir(), chat: false, sessionId: UUID, started: true, turns: 2, baggage: 100,
    items: [{ id: 'i1', kind: 'user', text: '第一句', era: 0 }, { id: 'i2', kind: 'text', text: '好', era: 0 }, { id: 'i3', kind: 'user', text: '> 引用的話\n\n第二句', era: 0, cut: true }, { id: 'i4', kind: 'text', text: '做到一', era: 0 }] };
  const make = () => createConversation({ spawnClaude: () => ({ send() {}, interrupt() {}, close() {} }), emit: () => {}, store: { load: () => saved, save: () => {} },
    others: { ask: () => {}, snapshot: () => ({}), names: () => [], clear: () => {} }, saveBaton: () => 'b.md', relayAt: 250000, homeDir: os.tmpdir() });
  const rec = (items, more = {}) => ({ id: UUID, cwd: os.tmpdir(), turns: 3, baggage: 500, ended: true, items: items.map((it, i) => ({ id: `h${i}`, era: 0, ...it })), ...more });
  assert.equal(make().recover(rec([{ kind: 'user', text: '別的話' }, { kind: 'text', text: '答' }])), false);
  assert.equal(make().recover(rec([{ kind: 'user', text: '不是第二句' }, { kind: 'text', text: '答' }])), false, 'another sentence that only ends the same way');
  assert.equal(make().recover(rec([{ kind: 'user', text: '> 引用的話\n\n第二句' }, { kind: 'text', text: '答' }], { ended: false })), false);
  assert.equal(make().recover(rec([{ kind: 'user', text: '> 引用的話\n\n第二句' }, { kind: 'tool', name: 'Bash' }])), false);
  assert.equal(make().recover(rec([{ kind: 'user', text: '> 引用的話\n\n第二句' }, { kind: 'text', text: '答' }], { id: OTHER })), false);
  const conv = make();
  assert.equal(conv.recover(rec([{ kind: 'user', text: '第一句' }, { kind: 'text', text: '好' }, { kind: 'user', text: '> 引用的話\n\n第二句' }, { kind: 'text', text: '做到一半的全文' }])), true);
  const items = conv.snapshot().items;
  assert.deepEqual(items.map((it) => it.text), ['第一句', '好', '> 引用的話\n\n第二句', '做到一半的全文'], 'the half answer gives way to the whole one');
  assert.equal(items[2].id, 'i3');
  assert.equal(Boolean(items[2].cut), false);
  assert.equal(new Set(items.map((it) => it.id)).size, 4);
  assert.deepEqual([conv.snapshot().state.turns, conv.lost()], [3, null]);
  assert.equal(conv.recover(rec([{ kind: 'user', text: '> 引用的話\n\n第二句' }, { kind: 'text', text: '答' }])), false, 'only once');
});

test('sessions: a record says whether its last round ran to its end', () => {
  const { endedTurn } = require('../lib/sessions');
  const user = (content) => ({ type: 'user', message: { role: 'user', content } });
  const said = (stop, content = [{ type: 'text', text: '好' }]) => ({ type: 'assistant', message: { content, stop_reason: stop } });
  assert.equal(endedTurn([user('問'), said('end_turn')]), true);
  assert.equal(endedTurn([user('問'), said('tool_use', [{ type: 'tool_use', id: 't', name: 'Bash' }])]), false);
  assert.equal(endedTurn([user('問'), said('tool_use'), user([{ type: 'tool_result', tool_use_id: 't', content: 'x' }])]), false);
  assert.equal(endedTurn([user('問'), said('end_turn'), user('又問')]), false);
  assert.equal(endedTurn([user('問'), said('end_turn'), { type: 'assistant', isSidechain: true, message: { content: [], stop_reason: 'tool_use' } }]), true);
  assert.equal(endedTurn([]), false);
});

test('the workspace knows which Claude Code sessions are its own conversations', async () => {
  const t = setup();
  await t.ws.send('c-1', { text: '一' });
  t.claude.reply(t.claude.procs[0], '好', UUID);
  assert.equal(t.ws.ownsSession(UUID), true);
  assert.equal(t.ws.ownsSession(OTHER), false);
});
