const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { create } = require('../app');
const { loadPage } = require('../lib/page');
const { countBusy, busyLine, pagesLine, countPages, stopWhenQuiet } = require('../lib/resting');
const { tempDir } = require('./fixtures/tmp');

const tmp = (name) => tempDir(`flaude-${name}-`);

async function boot(extra = {}) {
  const procs = [];
  const spawnClaude = (opts) => {
    const proc = { opts, sent: [], send: (text) => { proc.sent.push(text); }, interrupt() {}, close() {} };
    procs.push(proc);
    return proc;
  };
  const app = create({ dataDir: tmp('rest'), spawnClaude, checkClaude: async () => 'ok',
    detectModels: async () => ({ names: [], ask: async () => '' }), sessions: { list: async () => [], load: async () => null }, scout: async () => '', ...extra });
  await app.ready;
  const server = http.createServer(app.handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (url, body) => {
    const res = await fetch(base + url, body === undefined ? undefined
      : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const type = res.headers.get('content-type') || '';
    return { status: res.status, body: type.includes('json') ? await res.json() : await res.text() };
  };
  return { call, procs, port: server.address().port, stop: () => { app.close(); server.close(); } };
}

test('the server serves the page it started with: a file changed on disk changes neither the page nor its stamp', async () => {
  const publicDir = tmp('public');
  fs.cpSync(path.join(__dirname, '..', 'public'), publicDir, { recursive: true });
  const t = await boot({ publicDir });
  try {
    const stamp = (await t.call('/api/state')).body.stamp;
    assert.match(stamp, /^[0-9a-f]{12}$/);
    const css = (await t.call('/style.css')).body;
    const page = (await t.call('/')).body;
    assert.ok(page.includes(`<meta name="flaude-stamp" content="${stamp}">`));

    fs.writeFileSync(path.join(publicDir, 'style.css'), '/* merged under a running server */');
    fs.writeFileSync(path.join(publicDir, 'client.js'), '/* new front end */');
    await new Promise((resolve) => setTimeout(resolve, 60));
    assert.equal((await t.call('/style.css')).body, css);
    assert.notEqual((await t.call('/client.js')).body, '/* new front end */');
    assert.equal((await t.call('/api/state')).body.stamp, stamp);
    assert.equal((await t.call('/')).body, page);
  } finally { t.stop(); }
});

test('the stamp is of what the files hold: the same files give the same stamp, another letter gives another', () => {
  const dir = tmp('page');
  fs.writeFileSync(path.join(dir, 'a.js'), 'one');
  const first = loadPage(dir, ['a.js', 'gone.js']);
  assert.equal(first.stamp, loadPage(dir, ['a.js', 'gone.js']).stamp);
  assert.equal(String(first.file('a.js')), 'one');
  assert.equal(first.file('gone.js'), null);
  fs.writeFileSync(path.join(dir, 'a.js'), 'two');
  assert.notEqual(loadPage(dir, ['a.js']).stamp, first.stamp);
  assert.equal(String(first.file('a.js')), 'one', 'what was read at the start is what is held');
});

test('one call says whether anything is at work, and a server about to be stopped takes no new sentence', async () => {
  const t = await boot();
  try {
    const id = (await t.call('/api/state')).body.tiles[0];
    assert.deepEqual((await t.call('/api/busy')).body, { atWork: 0, queued: 0, asking: 0, resting: false, convs: [], pages: { open: 0, behind: 0 } });

    assert.equal((await t.call('/api/send', { conv: id, text: '做一件事' })).status, 202);
    assert.equal((await t.call('/api/send', { conv: id, text: '再一件' })).status, 202);
    const busy = (await t.call('/api/busy')).body;
    assert.deepEqual([busy.atWork, busy.queued, busy.convs.length, busy.convs[0].id], [1, 1, 1, id]);
    assert.equal(typeof busy.convs[0].name, 'string');

    const refused = await t.call('/api/rest', {});
    assert.equal(refused.status, 409);
    assert.deepEqual([refused.body.ok, refused.body.atWork], [false, 1]);
    assert.equal((await t.call('/api/busy')).body.resting, false, 'a refused rest holds nothing back');

    t.procs[0].opts.onRow({ type: 'result', is_error: false, result: '好' });
    t.procs[0].opts.onRow({ type: 'result', is_error: false, result: '好' });
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal((await t.call('/api/busy')).body.atWork, 0);

    const rested = await t.call('/api/rest', {});
    assert.deepEqual([rested.status, rested.body.ok], [200, true]);
    const held = await t.call('/api/send', { conv: id, text: '這句不能掉' });
    assert.equal(held.status, 503);
    assert.equal(held.body.restarting, true);
    assert.equal((await t.call('/api/start', { text: '新的一場' })).status, 503);
    assert.equal(t.procs[0].sent.includes('這句不能掉'), false);

    assert.equal((await t.call('/api/rest', { off: true })).body.ok, true);
    assert.equal((await t.call('/api/send', { conv: id, text: '這句不能掉' })).status, 202);
  } finally { t.stop(); }
});

test('the count is made the same way from an older server that only has its list', () => {
  const rows = [{ kind: 'conv', id: 'c-a', name: '甲', mode: 'working', queued: 0 }, { kind: 'conv', id: 'c-b', name: '乙', mode: 'idle', queued: 2 },
    { kind: 'conv', id: 'c-c', name: '丙', mode: 'idle', queued: 0 }, { kind: 'session', id: 'x', live: true }];
  const busy = countBusy(rows);
  assert.deepEqual([busy.atWork, busy.queued, busy.convs.map((one) => one.id)], [1, 2, ['c-a', 'c-b']]);
  assert.match(busyLine(busy), /2 conversations/);
  assert.equal(busyLine(countBusy([])), 'nothing at work');
});

function fakeServer(script) {
  const calls = [];
  let step = 0;
  return { calls,
    ask: async (route, body) => { calls.push(body ? `POST ${route}` : `GET ${route}`); const answer = script[Math.min(step, script.length - 1)]; step += 1; return answer; } };
}

test('stopping waits for work to end, and stops the moment the server says it is quiet', async () => {
  const busy = { status: 409, body: { ok: false, atWork: 1, queued: 0, asking: 0, convs: [{ id: 'c-a', name: '甲' }] } };
  const server = fakeServer([busy, busy, { status: 200, body: { ok: true } }]);
  const said = [];
  let stopped = 0;
  let clock = 0;
  const done = await stopWhenQuiet({ ask: server.ask, stopNow: () => { stopped += 1; }, say: (line) => said.push(line),
    sleep: async (ms) => { clock += ms; }, now: () => clock, waitMs: 60000 });
  assert.deepEqual([done.stopped, stopped, server.calls.length], [true, 1, 3]);
  assert.equal(said.filter((line) => /at work/.test(line)).length, 1, 'said once, not at every look');
  assert.match(said[0], /甲/);
});

test('stopping gives up when work does not end in time, and stops nothing', async () => {
  const busy = { status: 409, body: { ok: false, atWork: 2, queued: 0, asking: 1, convs: [] } };
  const server = fakeServer([busy]);
  let stopped = 0;
  let clock = 0;
  const done = await stopWhenQuiet({ ask: server.ask, stopNow: () => { stopped += 1; }, say: () => {},
    sleep: async (ms) => { clock += ms; }, now: () => clock, waitMs: 5000 });
  assert.deepEqual([done.stopped, stopped, done.busy.atWork], [false, 0, 2]);
});

test('stopping at once does not ask; an older server is asked through its list; one that does not answer is stopped', async () => {
  let stopped = 0;
  const base = { stopNow: () => { stopped += 1; }, say: () => {}, sleep: async () => {}, now: () => 0, waitMs: 1000 };
  const never = fakeServer([{ status: 500, body: {} }]);
  assert.equal((await stopWhenQuiet({ ...base, ask: never.ask, atOnce: true })).stopped, true);
  assert.deepEqual(never.calls, []);

  const old = fakeServer([{ status: 404, body: {} }, { status: 200, body: { rows: [{ kind: 'conv', id: 'c-a', name: '甲', mode: 'idle', queued: 0 }] } }]);
  assert.equal((await stopWhenQuiet({ ...base, ask: old.ask })).stopped, true);
  assert.deepEqual(old.calls, ['POST /api/rest', 'GET /api/list']);

  const dead = { ask: async () => { throw new Error('ECONNREFUSED'); } };
  assert.equal((await stopWhenQuiet({ ...base, ask: dead.ask })).stopped, true);
  assert.equal(stopped, 3);
});

test('the server knows which version each open page runs, and status says how many are behind', async () => {
  assert.deepEqual(countPages(['aaa', 'bbb', '', 'aaa'], 'aaa'), { open: 4, behind: 2 }, 'a page that did not say counts as behind');
  assert.equal(pagesLine({ open: 2, behind: 1 }), 'pages: 2 open, 1 behind');
  assert.equal(pagesLine({ open: 1, behind: 0 }), 'pages: 1 open, 0 behind');
  assert.equal(pagesLine(undefined), '', 'an older server does not say');
  const t = await boot();
  const open = (query) => new Promise((resolve, reject) => {
    const req = http.get({ host: '127.0.0.1', port: t.port, path: `/events${query}` }, (res) => { res.once('data', () => resolve(req)); });
    req.on('error', reject);
  });
  try {
    const stamp = (await t.call('/api/state')).body.stamp;
    const now = await open(`?stamp=${stamp}`);
    const old = await open('?stamp=000000000000');
    const odd = await open(`?stamp=${'x'.repeat(500)}`);
    assert.deepEqual((await t.call('/api/busy')).body.pages, { open: 3, behind: 2 });
    old.destroy();
    odd.destroy();
    await new Promise((resolve) => setTimeout(resolve, 80));
    assert.deepEqual((await t.call('/api/busy')).body.pages, { open: 1, behind: 0 });
    now.destroy();
  } finally { t.stop(); }
});
