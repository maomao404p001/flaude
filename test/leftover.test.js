/** A claude process Flaude let go of, and that is still there: it is Flaude's own, never "a terminal". */
const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('os');
const { createWorkspace } = require('../lib/workspace');
const { createFleet } = require('../lib/fleet');
const { createStore } = require('../lib/store');
const { createOthers } = require('../lib/others');
const { tempDir } = require('./fixtures/tmp');

const UUID = '11111111-2222-3333-4444-555555555555';
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const until = async (check, ms = 10000) => {
  for (const end = Date.now() + ms; Date.now() < end; await wait(5)) if (check()) return true;
  return false;
};

function setup({ idleMs = 10, take } = {}) {
  const procs = [];
  const taken = [];
  const state = { running: [] };
  const spawnClaude = (opts) => {
    const proc = { pid: 501 + procs.length, opts, sent: [], closed: false, send: (text) => { proc.sent.push(text); }, interrupt() {}, close: () => { proc.closed = true; } };
    procs.push(proc);
    return proc;
  };
  const emit = () => {};
  const takeover = { take: async (held) => {
    taken.push(held.pid);
    if (take) return take(held);
    await wait(5);
    state.running = state.running.filter((one) => one.pid !== held.pid);
    return { ok: true };
  } };
  let n = 0;
  const ws = createWorkspace({ store: createStore(tempDir('flaude-left-')), emit, others: createOthers({ emit }), spawnClaude, relayAt: 250000, idleMs,
    newId: () => UUID, homeDir: os.tmpdir(), chatDir: 'C:\\data\\chat', saveBaton: () => 'baton.md', sessions: { list: async () => [], load: async () => null },
    running: { list: () => state.running }, takeover, newConvId: () => { n += 1; return `c-${n}`; }, keepImage: () => 'img', saveDelayMs: 0 });
  const tasks = (proc, count) => proc.opts.onRow({ type: 'system', subtype: 'background_tasks_changed', tasks: Array.from({ length: count }, (_, i) => ({ task_id: `b${i}` })) });
  const reply = (proc) => {
    proc.opts.onRow({ type: 'system', subtype: 'init', session_id: UUID });
    proc.opts.onRow({ type: 'assistant', message: { id: `m${Math.random()}`, content: [{ type: 'text', text: '好' }], usage: { input_tokens: 1000 } } });
    proc.opts.onRow({ type: 'result', is_error: false, result: '好' });
  };
  return { ws, procs, taken, state, tasks, reply };
}
// Through a shell shim the id in Claude Code's own file is not the one Flaude spawned.
const there = (pid) => ({ pid, id: UUID, cwd: os.tmpdir(), name: '', status: 'idle', at: 9000, started: 1 });

test('leftover: while a command claude left running is still running, its process is not let go for being idle', async () => {
  const t = setup();
  await t.ws.send('c-1', { text: '開預覽' });
  t.tasks(t.procs[0], 1);
  t.reply(t.procs[0]);
  t.state.running = [there(5544)];
  await wait(80);
  assert.equal(t.procs[0].closed, false);
  assert.equal((await t.ws.send('c-1', { text: '選第五個' })).ok, true);
  assert.deepEqual([t.procs.length, t.procs[0].sent], [1, ['開預覽', '選第五個']]);
  t.tasks(t.procs[0], 0);
  t.reply(t.procs[0]);
  assert.equal(await until(() => t.procs[0].closed), true, 'nothing runs any more: it is let go as before');
});

test('leftover: a heavy conversation is not relayed while a helper it started still runs: its report would go to the old session', async () => {
  const t = setup({ idleMs: 100000 });
  await t.ws.send('c-1', { text: '開五個助手' });
  const heavy = (proc) => {
    proc.opts.onRow({ type: 'system', subtype: 'init', session_id: UUID });
    proc.opts.onRow({ type: 'assistant', message: { id: `m${Math.random()}`, content: [{ type: 'text', text: '開了' }], usage: { input_tokens: 300000 } } });
    proc.opts.onRow({ type: 'result', is_error: false, result: '開了' });
  };
  t.tasks(t.procs[0], 1);
  heavy(t.procs[0]);
  await wait(50);
  assert.deepEqual([t.procs.length, t.procs[0].sent, t.procs[0].closed], [1, ['開五個助手'], false], 'no baton asked for, nothing let go');
  t.tasks(t.procs[0], 0);
  await t.ws.send('c-1', { text: '好了嗎' });
  heavy(t.procs[0]);
  assert.equal(await until(() => t.procs[0].sent.length > 2), true, 'once nothing runs, the relay goes as before');
});

test('leftover: closing the tile does not let go of a process with a command still running either', async () => {
  const t = setup({ idleMs: 60000 });
  await t.ws.send('c-1', { text: '開預覽' });
  t.tasks(t.procs[0], 1);
  t.reply(t.procs[0]);
  t.ws.close('c-1');
  assert.equal(t.procs[0].closed, false);
});

test('leftover: a process let go that has not gone is not called a terminal; it is ended before the session is resumed', async () => {
  const t = setup();
  await t.ws.send('c-1', { text: '一' });
  t.reply(t.procs[0]);
  t.state.running = [there(5544)];
  await until(() => t.procs[0].closed);
  const row = (await t.ws.list()).rows.find((one) => one.id === 'c-1');
  assert.equal(row.outside, 0);
  const sent = await Promise.all([t.ws.send('c-1', { text: '二' }), t.ws.send('c-1', { text: '三' })]);
  assert.deepEqual(sent.map((one) => one.error), [undefined, undefined]);
  assert.deepEqual([t.taken, t.procs.length, t.procs[1].opts.resume, t.procs[1].sent], [[5544], 2, UUID, ['二']]);
  t.reply(t.procs[1]);
  assert.deepEqual(t.procs[1].sent, ['二', '三'], 'in the order they were said');
});

test('leftover: when it cannot be ended nothing is started beside it, and the words do not say a terminal', async () => {
  const t = setup({ take: async () => ({ error: 'no' }) });
  await t.ws.send('c-1', { text: '一' });
  t.reply(t.procs[0]);
  t.state.running = [there(5544)];
  await until(() => t.procs[0].closed);
  const sent = await t.ws.send('c-1', { text: '二' });
  assert.match(sent.error, /5544/);
  assert.doesNotMatch(sent.error, /終端機/);
  assert.equal(t.procs.length, 1);
});

test('leftover: once it has gone by itself, a process on the session is a terminal again and is never ended', async () => {
  const t = setup();
  await t.ws.send('c-1', { text: '一' });
  t.reply(t.procs[0]);
  await until(() => t.procs[0].closed);
  t.procs[0].opts.onExit(0, '');
  t.state.running = [there(7777)];
  assert.match((await t.ws.send('c-1', { text: '二' })).error, /終端機.*7777/);
  assert.deepEqual(t.taken, []);
});

test('leftover: the fleet leaves out as many unknown processes as Flaude has on a session, and no more', () => {
  const list = [there(10), there(20), there(30)];
  const of = (pids, count) => createFleet({ running: { list: () => list }, now: () => 0, ownPids: () => pids, holds: () => count }).holders(UUID).map((one) => one.pid);
  assert.deepEqual(of([], 0), [10, 20, 30]);
  assert.deepEqual(of([20], 1), [10, 30]);
  assert.deepEqual(of([20], 2), [30]);
  assert.deepEqual(of([], 2), [30]);
});
