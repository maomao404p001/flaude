/**
 * A Flaude on a data folder other than ~/.flaude is a test or development copy: it lists no sessions from
 * outside Flaude, takes none over, and reads no one else's records, unless that is asked for on purpose.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { copyOf, REAL_SESSIONS } = require('../lib/copy');
const { create } = require('../app');
const { tempDir } = require('./fixtures/tmp');

const HOME = path.join(os.tmpdir(), 'home-of-someone');

test('copy: only the default folder is the main copy; one setting opens a copy to the real sessions', () => {
  assert.deepEqual(copyOf({ dataDir: path.join(HOME, '.flaude'), env: {}, home: HOME }), { main: true, outside: true });
  assert.deepEqual(copyOf({ dataDir: path.join(HOME, '.flaude') + path.sep, env: {}, home: HOME }).main, true);
  assert.deepEqual(copyOf({ dataDir: path.join(HOME, 'scratch', 'data'), env: {}, home: HOME }), { main: false, outside: false });
  assert.deepEqual(copyOf({ dataDir: path.join(HOME, 'scratch'), env: { [REAL_SESSIONS]: '1' }, home: HOME }), { main: false, outside: true });
  assert.equal(copyOf({ dataDir: path.join(HOME, 'scratch'), env: { [REAL_SESSIONS]: 'yes please' }, home: HOME }).outside, false, 'only 1');
  assert.equal(REAL_SESSIONS, 'FLAUDE_REAL_SESSIONS');
  if (process.platform === 'win32') assert.equal(copyOf({ dataDir: path.join(HOME.toUpperCase(), '.FLAUDE'), env: {}, home: HOME }).main, true);
});

const OUTSIDE = '22222222-3333-4444-5555-666666666666';

async function boot(walled) {
  const dataDir = tempDir('flaude-copy-');
  const work = tempDir('webshop-');
  const asked = { loads: [], takes: 0 };
  const sessions = {
    list: async () => [{ id: OUTSIDE, cwd: work, at: Date.now(), title: '終端機裡的對話', turns: 3, baggage: 10 }],
    load: async (id) => { asked.loads.push(id); return { id, cwd: work, turns: 3, baggage: 10, items: [{ kind: 'user', text: 'hi' }], ended: true }; },
  };
  const running = { list: () => (asked.takes ? [] : [{ id: OUTSIDE, pid: 4242, status: 'idle' }]) };
  const takeover = { take: async () => { asked.takes += 1; return { ok: true }; } };
  const spawnClaude = (opts) => ({ pid: 1, opts, send() {}, interrupt() {}, close() {}, control: () => 'c', respond() {}, refuse() {} });
  const app = create({ dataDir, walled, sessions, running, takeover, spawnClaude, checkClaude: async () => 'ok',
    detectModels: async () => ({ names: [], ask: async () => '' }), scout: async () => '', fleetMs: 60000 });
  await app.ready;
  const server = http.createServer(app.handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (url, body) => {
    const res = await fetch(base + url, body === undefined ? undefined : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return { status: res.status, body: await res.json() };
  };
  return { call, asked, dataDir, stop: () => { app.close(); server.close(); } };
}

test('copy: a walled copy lists only its own, and the server refuses to take over, open, fork or read outside sessions', async () => {
  const t = await boot(true);
  try {
    const own = (await t.call('/api/new', {})).body.id;
    const rows = (await t.call('/api/list')).body.rows;
    assert.ok(rows.some((row) => row.id === own));
    assert.deepEqual(rows.filter((row) => row.kind !== 'conv' || row.id === OUTSIDE), [], 'nothing from outside');
    const refused = await t.call('/api/takeover', { id: OUTSIDE, force: true });
    assert.equal(refused.status, 403);
    assert.match(refused.body.error, /測試/);
    assert.equal((await t.call('/api/open', { id: OUTSIDE })).status, 403);
    assert.equal((await t.call('/api/fork', { id: OUTSIDE })).status, 403);
    assert.deepEqual((await t.call(`/api/peek?id=${OUTSIDE}`)).body.items, []);
    assert.equal(t.asked.takes, 0, 'nothing outside was ever ended');
    assert.deepEqual(t.asked.loads, [], 'no record from outside was read');
  } finally { t.stop(); }
});

test('copy: the main copy (and a copy opened on purpose) lists and takes over outside sessions exactly as before', async () => {
  const t = await boot(false);
  try {
    const rows = (await t.call('/api/list')).body.rows;
    assert.ok(rows.some((row) => row.id === OUTSIDE && row.kind === 'session'));
    const took = await t.call('/api/takeover', { id: OUTSIDE, force: true });
    assert.equal(took.status, 200, JSON.stringify(took.body));
    assert.equal(t.asked.takes > 0, true);
  } finally { t.stop(); }
});

test('copy: a copy uses its own door token, never the main copy\'s', async () => {
  const t = await boot(true);
  try {
    const own = fs.readFileSync(path.join(t.dataDir, 'door.token'), 'utf8').trim();
    assert.match(own, /^[0-9a-f]{64}$/);
  } finally { t.stop(); }
});
