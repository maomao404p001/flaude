const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createTakeover, readProbe, isThatClaude } = require('../lib/takeover');
const { createWorkspace } = require('../lib/workspace');
const { createStore } = require('../lib/store');
const { createOthers } = require('../lib/others');
const { readRunning } = require('../lib/running');
const { lineHint } = require('../public/inbox.js');
const { tempDir } = require('./fixtures/tmp');

const UUID = '11111111-2222-3333-4444-555555555555';
const STARTED = 1797120487418;
const entry = (patch = {}) => ({ pid: 4242, id: UUID, cwd: os.tmpdir(), name: '修上傳', status: 'idle', at: 9000, started: STARTED, ...patch });
const claudeInfo = (patch = {}) => ({ name: 'claude', startedMs: STARTED - 529, command: 'claude', ...patch });

/** A machine with processes on it: which are there, what each is, and which were ended. */
function machine(procs) {
  const state = { procs: { ...procs }, ended: [], stuck: false };
  const running = { list: () => state.list.filter((one) => state.procs[one.pid]) };
  state.list = [];
  const deps = {
    running,
    probe: async (pid) => state.procs[pid] || null,
    end: (pid) => { state.ended.push(pid); if (!state.stuck) { const { [pid]: gone, ...rest } = state.procs; state.procs = rest; } },
    isAlive: (pid) => Boolean(state.procs[pid]),
    waitMs: 30, stepMs: 5,
  };
  return { state, deps };
}

test('takeover: what the operating system says is read as a name, a start time and a command line', () => {
  assert.deepEqual(readProbe('claude|1797120486889|"C:\\bin\\claude.exe" --resume x|y\r\n'), { name: 'claude', startedMs: 1797120486889, command: '"C:\\bin\\claude.exe" --resume x|y' });
  assert.equal(readProbe(''), null);
  assert.equal(readProbe('claude|soon|x'), null);
});

test('takeover: only a claude process that started when the session file says is that session\'s process', () => {
  assert.equal(isThatClaude(claudeInfo(), entry()), true);
  assert.equal(isThatClaude(claudeInfo({ name: 'claude.exe' }), entry()), true);
  assert.equal(isThatClaude(claudeInfo({ name: 'node', command: 'node C:\\npm\\claude-code\\cli.js' }), entry()), true);
  assert.equal(isThatClaude(claudeInfo({ name: 'node', command: 'node server.js' }), entry()), false, 'some other node program');
  assert.equal(isThatClaude(claudeInfo({ name: 'chrome' }), entry()), false);
  assert.equal(isThatClaude(claudeInfo({ name: 'claude-desktop-helper' }), entry()), false, 'a program whose name only begins the same');
  assert.equal(isThatClaude(claudeInfo({ startedMs: STARTED + 3600000 }), entry()), false, 'the process id was handed to a later process');
  assert.equal(isThatClaude(claudeInfo({ startedMs: STARTED - 3600000 }), entry()), false);
  assert.equal(isThatClaude(claudeInfo(), entry({ started: 0 })), false, 'a session file that does not say when is not enough');
  assert.equal(isThatClaude(null, entry()), false);
});

test('takeover: ends that one process and nothing else, after asking what it is; anything doubtful is left alone', async () => {
  const m = machine({ 4242: claudeInfo(), 4243: claudeInfo() });
  m.state.list = [entry(), entry({ pid: 4243, id: '99999999-2222-3333-4444-555555555555' })];
  assert.deepEqual(await createTakeover(m.deps).take({ pid: 4242, id: UUID }), { ok: true });
  assert.deepEqual(m.state.ended, [4242]);
  assert.ok(m.state.procs[4243], 'the other session is untouched');
  // The id now belongs to something else.
  const reused = machine({ 4242: claudeInfo({ name: 'notepad' }) });
  reused.state.list = [entry()];
  const refused = await createTakeover(reused.deps).take({ pid: 4242, id: UUID });
  assert.match(refused.error, /PID 4242/);
  assert.deepEqual(reused.state.ended, []);
  // A session id that is not the one that process holds: not ended on that account either.
  const other = machine({ 4242: claudeInfo() });
  other.state.list = [entry({ id: '99999999-2222-3333-4444-555555555555' })];
  assert.deepEqual(await createTakeover(other.deps).take({ pid: 4242, id: UUID }), { ok: true }, 'nothing holds this session there');
  assert.deepEqual(other.state.ended, []);
  // It would not end: said, and nothing is claimed.
  const stuck = machine({ 4242: claudeInfo() });
  stuck.state.list = [entry()];
  stuck.state.stuck = true;
  assert.match((await createTakeover(stuck.deps).take({ pid: 4242, id: UUID })).error, /沒有停下來/);
  const denied = machine({ 4242: claudeInfo() });
  denied.state.list = [entry()];
  assert.match((await createTakeover({ ...denied.deps, end: () => { throw new Error('EPERM'); } }).take({ pid: 4242, id: UUID })).error, /EPERM/);
  // Already gone by the time it is asked for.
  const gone = machine({});
  gone.state.list = [entry()];
  assert.deepEqual(await createTakeover(gone.deps).take({ pid: 4242, id: UUID }), { ok: true });
});

test('takeover: work that began there while the process was being looked at is not cut off without the second yes', async () => {
  const m = machine({ 4242: claudeInfo() });
  m.state.list = [entry()];
  // It was idle when asked about; by the time the system has said what the process is, a sentence was typed in the terminal.
  const probe = async (pid) => { m.state.list = [entry({ status: 'busy' })]; return m.state.procs[pid]; };
  const take = createTakeover({ ...m.deps, probe }).take;
  assert.deepEqual(await take({ pid: 4242, id: UUID }), { busy: true });
  assert.deepEqual(m.state.ended, []);
  assert.deepEqual(await take({ pid: 4242, id: UUID }, { force: true }), { ok: true });
  assert.deepEqual(m.state.ended, [4242]);
});

test('running: a session file says when its process started', () => {
  const dir = tempDir('flaude-run-');
  fs.writeFileSync(path.join(dir, '4242.json'), JSON.stringify({ pid: 4242, sessionId: UUID, cwd: 'C:\\p', status: 'idle', startedAt: STARTED }));
  assert.equal(readRunning(dir, () => true)[0].started, STARTED);
  fs.rmSync(dir, { recursive: true });
});

function fakeClaude() {
  const procs = [];
  let pid = 500;
  const spawnClaude = (opts) => {
    pid += 1;
    const proc = { pid, opts, sent: [], send: (text) => { proc.sent.push(text); }, interrupt() {}, close() {} };
    procs.push(proc);
    return proc;
  };
  const reply = (proc, text, sessionId) => {
    proc.opts.onRow({ type: 'system', subtype: 'init', session_id: sessionId });
    proc.opts.onRow({ type: 'assistant', message: { id: `m${Math.random()}`, content: [{ type: 'text', text }], usage: { input_tokens: 1000 } } });
    proc.opts.onRow({ type: 'result', is_error: false, result: text });
  };
  return { procs, spawnClaude, reply };
}

const RECORD = { id: UUID, cwd: os.tmpdir(), turns: 3, baggage: 70000, title: '終端機開的',
  items: [{ id: 'h0', kind: 'user', text: '問', era: 0 }, { id: 'h1', kind: 'text', text: '在終端機裡答的', era: 0 }] };

function setup({ record = RECORD } = {}) {
  const m = machine({ 4242: claudeInfo() });
  m.state.list = [entry()];
  const claude = fakeClaude();
  const events = [];
  const emit = (type, data) => events.push({ type, data });
  let n = 0;
  let clock = 1000;
  const ws = createWorkspace({
    newId: () => UUID, store: createStore(tempDir('flaude-take-')), emit, others: createOthers({ emit }),
    spawnClaude: claude.spawnClaude, relayAt: 250000, homeDir: 'C:\\home', chatDir: 'C:\\data\\chat', saveBaton: () => 'baton.md',
    sessions: { list: async () => [{ id: UUID, at: 5, title: record.title, cwd: record.cwd, turns: 3, baggage: 70000, level: 'ok', said: '問', reply: '答' }],
      load: async (id) => (id === UUID ? record : null) },
    running: m.deps.running, takeover: createTakeover(m.deps),
    newConvId: () => { n += 1; return `c-${n}`; }, now: () => { clock += 1000; return clock; }, keepImage: () => 'img', saveDelayMs: 0,
  });
  return { ws, claude, events, m };
}

test('a conversation open in a terminal is taken over: that process is ended, and it goes on here with the sentence that was typed', async () => {
  const t = setup();
  assert.match((await t.ws.send(UUID, { text: '接著做' })).error, /終端機/, 'saying to it is still refused: taking over is asked for by name');
  const taken = await t.ws.takeOver(UUID, { input: { text: '接著做' } });
  assert.equal(taken.ok, true);
  assert.deepEqual(t.m.state.ended, [4242]);
  assert.deepEqual([t.claude.procs.length, t.claude.procs[0].opts.resume, t.claude.procs[0].sent[0]], [1, UUID, '接著做']);
  const row = (await t.ws.list()).rows.find((r) => r.id === taken.id);
  assert.deepEqual([row.kind, row.kept, row.open, Boolean(row.outside)], ['conv', true, false, false], 'taken over from the list with a sentence, it works in the background');
  assert.ok(t.ws.peek(taken.id));
  // With nothing typed, it is opened as a tile, the whole talk on it.
  const o = setup();
  const opened = await o.ws.takeOver(UUID, {});
  assert.equal(o.ws.snapshot().tiles.includes(opened.id), true);
  assert.equal(o.ws.snapshot().items[opened.id].some((item) => item.text === '在終端機裡答的'), true);
  assert.equal(o.claude.procs.length, 0, 'nothing is started until something is said');
});

test('a conversation that could not be carried on here is not ended there: no record to read, or its folder is gone', async () => {
  const none = setup({ record: null });
  const failed = await none.ws.takeOver(UUID, { input: { text: '接著做' } });
  assert.match(failed.error, /找不到這場對話/);
  assert.deepEqual(none.m.state.ended, [], 'the terminal\'s copy is still running');
  const moved = setup({ record: { ...RECORD, cwd: path.join(os.tmpdir(), 'flaude-no-such-folder') } });
  assert.match((await moved.ws.takeOver(UUID, {})).error, /資料夾不在了/);
  assert.deepEqual(moved.m.state.ended, []);
});

test('taking back one of Flaude\'s own keeps the permission mode its tile was set to', async () => {
  const t = setup();
  t.m.state.list = [];
  const mine = (await t.ws.takeOver(UUID, {})).id;
  t.ws.setPermission(mine, 'manual');
  t.m.state.procs = { 4242: claudeInfo() };
  t.m.state.list = [entry()];
  await t.ws.takeOver(mine, { input: { text: '接著做' } });
  assert.equal(t.ws.snapshot().convs[mine].permMode, 'manual');
  assert.equal(t.claude.procs[0].opts.mode, 'manual');
});

test('taking over one that is at work is asked for twice; one that cannot be ended changes nothing', async () => {
  const t = setup();
  t.m.state.list = [entry({ status: 'busy' })];
  const first = await t.ws.takeOver(UUID, { input: { text: '換我' } });
  assert.equal(first.busy, true);
  assert.match(first.error, /還在跑/);
  assert.deepEqual([t.m.state.ended.length, t.claude.procs.length], [0, 0]);
  assert.equal((await t.ws.takeOver(UUID, { input: { text: '換我' }, force: true })).ok, true);
  assert.deepEqual(t.m.state.ended, [4242]);
  const s = setup();
  s.m.state.stuck = true;
  const failed = await s.ws.takeOver(UUID, { input: { text: '換我' } });
  assert.match(failed.error, /沒有停下來/);
  assert.equal(s.claude.procs.length, 0);
  assert.equal((await s.ws.list()).rows.find((r) => r.id === UUID).kind, 'session', 'it was not taken in');
});

test('one of Flaude\'s own that was carried on in a terminal is taken back with what was said there', async () => {
  const t = setup();
  t.m.state.list = [];
  await t.ws.send('c-1', { text: '問' });
  t.claude.reply(t.claude.procs[0], '在這裡答的', UUID);
  // Its own process is in Claude Code's files too, as the terminal's is.
  const own = t.claude.procs[0].pid;
  t.m.state.procs = { ...t.m.state.procs, [own]: claudeInfo() };
  t.m.state.list = [entry({ pid: own }), entry()];
  assert.equal(t.ws.snapshot().convs['c-1'].outside, 4242, 'its tile knows where it is');
  const taken = await t.ws.takeOver('c-1', { input: { text: '回來了' } });
  assert.equal(taken.id, 'c-1');
  const texts = t.ws.snapshot().items['c-1'].map((item) => item.text);
  assert.deepEqual(texts.slice(0, 2), ['問', '在終端機裡答的']);
  assert.equal(texts.includes('回來了'), true);
  assert.equal(t.ws.snapshot().convs['c-1'].outside, 0);
  assert.deepEqual(t.m.state.ended, [4242, own], 'the terminal\'s is ended first; its own, let go of for the record read from there, is not left beside the new one');
  assert.equal(t.claude.procs.length, 2);
});

test('the list\'s line for a conversation in a terminal offers taking it over and forking, never only watching', () => {
  const hint = lineHint({ kind: 'session', live: true }, '');
  assert.match(hint, /Enter 接過來/);
  assert.match(hint, /Alt\+B/);
  assert.doesNotMatch(hint, /只能看/);
  assert.match(lineHint({ kind: 'conv', outside: 4242 }, ''), /Enter 接過來/);
});
