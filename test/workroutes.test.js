const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { create } = require('../app');
const { checkAnswer, checkPermission } = require('../lib/workroutes');
const { tempDir } = require('./fixtures/tmp');

const UUID = '11111111-2222-3333-4444-555555555555';

async function boot(extra = {}) {
  const procs = [];
  const spawnClaude = (opts) => {
    const proc = { pid: 900 + procs.length, opts, sent: [], controls: [], responses: [], send: (text) => { proc.sent.push(text); }, interrupt() {}, close() {},
      control: (request) => { proc.controls.push(request); return `c${proc.controls.length}`; },
      respond: (requestId, response) => { proc.responses.push({ requestId, response }); }, refuse() {} };
    procs.push(proc);
    return proc;
  };
  const app = create({ dataDir: tempDir('flaude-wr-'), spawnClaude, checkClaude: async () => 'ok',
    detectModels: async () => ({ names: [], ask: async () => '' }), sessions: { list: async () => [], load: async () => null }, scout: async () => '', ...extra });
  await app.ready;
  const server = http.createServer(app.handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (url, body) => {
    const res = await fetch(base + url, body === undefined ? undefined : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return { status: res.status, body: await res.json() };
  };
  return { call, procs, stop: () => { app.close(); server.close(); } };
}

const wait = () => new Promise((resolve) => setTimeout(resolve, 20));

test('checks: an answer and a permission mode are taken only in their shapes', () => {
  assert.equal(checkAnswer({ conv: 'c-1', ask: 'r1', choice: 'allow' }).ok, true);
  assert.deepEqual(checkAnswer({ conv: 'c-1', ask: 'r1', choice: 'deny', text: ' 不要 ' }).value, { conv: 'c-1', ask: 'r1', pick: { choice: 'deny', text: ' 不要 ', answers: [] } });
  assert.equal(checkAnswer({ conv: 'c-1', ask: 'r1', choice: 'allow', answers: [['Blue'], ['a', 'b']] }).ok, true);
  assert.equal(checkAnswer({ conv: UUID, ask: 'r1', choice: 'allow' }).ok, false, 'only a conversation of Flaude\'s is answered');
  assert.equal(checkAnswer({ conv: 'c-1', ask: '', choice: 'allow' }).ok, false);
  assert.equal(checkAnswer({ conv: 'c-1', ask: 'r1', choice: 'yes' }).ok, false);
  assert.equal(checkAnswer({ conv: 'c-1', ask: 'r1', choice: 'allow', answers: [[7]] }).ok, false);
  assert.equal(checkAnswer({ conv: 'c-1', ask: 'r1', choice: 'allow', answers: 'Blue' }).ok, false);
  assert.equal(checkAnswer({ conv: 'c-1', ask: 'r1', choice: 'deny', text: 'x'.repeat(5000) }).ok, false);
  assert.deepEqual(checkPermission({ id: 'c-1', mode: 'plan' }), { ok: true, value: { id: 'c-1', mode: 'plan' } });
  assert.equal(checkPermission({ id: 'c-1', mode: 'bypassPermissions' }).ok, false);
  assert.equal(checkPermission({ id: UUID, mode: 'plan' }).ok, false);
});

test('app: what claude asks in a tile is answered through the page', async () => {
  const t = await boot();
  try {
    const made = (await t.call('/api/new', { work: true })).body.id;
    await t.call('/api/send', { conv: made, text: '寫個檔' });
    await wait();
    const proc = t.procs[0];
    proc.opts.onRow({ type: 'system', subtype: 'init', session_id: UUID, permissionMode: 'auto' });
    proc.opts.onRow({ type: 'control_request', request_id: 'r1', request: { subtype: 'can_use_tool', tool_name: 'Bash', input: { command: 'git push' }, tool_use_id: 't' } });
    assert.equal((await t.call('/api/state')).body.convs[made].asking, 1);
    assert.equal((await t.call('/api/answer', { conv: made, ask: 'r1', choice: 'maybe' })).status, 400);
    assert.equal((await t.call('/api/answer', { conv: made, ask: 'zz', choice: 'allow' })).status, 409);
    const done = await t.call('/api/answer', { conv: made, ask: 'r1', choice: 'deny', text: '先不要推' });
    assert.equal(done.status, 200);
    assert.equal(proc.responses[0].response.behavior, 'deny');
    assert.match(proc.responses[0].response.message, /先不要推/);
    // The permission mode of the tile.
    assert.equal((await t.call('/api/permission', { id: made, mode: 'root' })).status, 400);
    assert.equal((await t.call('/api/permission', { id: made, mode: 'plan' })).status, 200);
    assert.equal((await t.call('/api/state')).body.convs[made].permMode, 'plan');
    assert.deepEqual(proc.controls.filter((c) => c.subtype === 'set_permission_mode'), [{ subtype: 'set_permission_mode', mode: 'plan' }]);
    // The / menu.
    proc.opts.onRow({ type: 'control_response', response: { subtype: 'success', request_id: 'c1', response: { commands: [{ name: 'compact', description: 'Free up context' }] } } });
    assert.deepEqual((await t.call(`/api/commands?id=${made}`)).body.commands, [{ name: 'compact', description: 'Free up context', hint: '' }]);
    assert.equal((await t.call('/api/commands?id=nope')).status, 400);
  } finally { t.stop(); }
});

test('app: the files of a tile\'s folder are found for @, and only for a conversation that exists', async () => {
  const dir = tempDir('flaude-at-');
  fs.writeFileSync(path.join(dir, 'notes.md'), 'x');
  const asked = [];
  const t = await boot({ files: { find: async (cwd, query) => { asked.push([cwd, query]); return ['notes.md']; } } });
  try {
    const made = (await t.call('/api/new', { cwd: dir })).body.id;
    assert.deepEqual((await t.call(`/api/files?id=${made}&q=no`)).body, { files: ['notes.md'] });
    assert.deepEqual(asked, [[dir, 'no']]);
    assert.equal((await t.call('/api/files?id=c-zzz&q=no')).status, 404);
    assert.equal((await t.call(`/api/files?id=${made}&q=${'x'.repeat(300)}`)).status, 400);
  } finally { t.stop(); }
});

test('app: a conversation in a terminal is taken over with one call; at work it wants to be told twice', async () => {
  const held = { gone: false };
  const taken = [];
  const running = { list: () => (held.gone ? [] : [{ pid: 4321, id: UUID, cwd: os.tmpdir(), name: '', status: 'busy', at: 5, started: 5 }]) };
  const takeover = { take: async (one) => { taken.push(one.pid); held.gone = true; return { ok: true }; } };
  const sessions = { list: async () => [{ id: UUID, cwd: os.tmpdir(), title: '在終端機聊的', at: 5 }],
    load: async () => ({ id: UUID, cwd: os.tmpdir(), items: [{ kind: 'user', text: '之前說的' }], turns: 1, baggage: 10 }) };
  const t = await boot({ running, takeover, sessions });
  try {
    assert.equal((await t.call('/api/takeover', { id: 'what' })).status, 400);
    assert.equal((await t.call('/api/takeover', { id: UUID, text: 7 })).status, 400);
    const first = await t.call('/api/takeover', { id: UUID, text: '接著做' });
    assert.deepEqual([first.status, first.body.busy, taken.length], [409, true, 0]);
    const second = await t.call('/api/takeover', { id: UUID, text: '接著做', force: true });
    assert.equal(second.status, 200);
    assert.deepEqual(taken, [4321]);
    // The sentence goes once the project's picture is taken (lib/actiontool.js ready), not within the call.
    for (let n = 0; n < 500 && t.procs[0].sent.length === 0; n += 1) await wait();
    assert.deepEqual(t.procs[0].sent, ['接著做']);
    assert.equal(t.procs[0].opts.resume, UUID);
  } finally { t.stop(); }
});
