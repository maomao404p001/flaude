const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { create } = require('../app');
const { tempDir } = require('./fixtures/tmp');

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40, 1)]).toString('base64');

/** The app on a free port of this machine, with a stand-in for claude. */
async function boot() {
  const procs = [];
  const spawnClaude = (opts) => {
    const proc = { opts, sent: [], images: [], send: (text, images) => { proc.sent.push(text); proc.images.push(images || []); }, interrupt() {}, close() {} };
    procs.push(proc);
    return proc;
  };
  const app = create({ dataDir: tempDir('flaude-app-'), spawnClaude, checkClaude: async () => 'ok',
    detectModels: async () => ({ names: [], ask: async () => '' }), sessions: { list: async () => [], load: async () => null }, scout: async () => '' });
  await app.ready;
  const server = http.createServer(app.handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (url, body) => {
    const res = await fetch(base + url, body === undefined ? undefined
      : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return { status: res.status, type: res.headers.get('content-type'), body: res.headers.get('content-type').includes('json') ? await res.json() : Buffer.from(await res.arrayBuffer()) };
  };
  const stop = () => { app.close(); server.close(); };
  return { call, procs, stop, base };
}

test('app: a tile is opened, said to with a picture, and closed, all by id', async () => {
  const t = await boot();
  try {
    const first = (await t.call('/api/state')).body;
    assert.equal(first.tiles.length, 1);
    const made = await t.call('/api/new', {});
    assert.equal(made.status, 200);
    const sent = await t.call('/api/send', { conv: made.body.id, text: '[圖1] 看這張', images: [{ type: 'image/png', data: PNG }] });
    assert.equal(sent.status, 202);
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.deepEqual(t.procs[0].sent, ['[圖1] 看這張']);
    assert.deepEqual(t.procs[0].images[0], [{ type: 'image/png', data: PNG }]);
    const state = (await t.call('/api/state')).body;
    assert.deepEqual(state.tiles, [first.tiles[0], made.body.id]);
    const shown = state.items[made.body.id][0].images[0];
    const picture = await t.call(`/api/image?id=${shown.id}`);
    assert.deepEqual([picture.status, picture.type, picture.body.length], [200, 'image/png', 48]);
    assert.equal((await t.call('/api/close', { id: first.tiles[0] })).status, 200);
    assert.deepEqual((await t.call('/api/state')).body.tiles, [made.body.id]);
    const rows = (await t.call('/api/list')).body.rows;
    assert.deepEqual(rows.map((row) => row.id), [made.body.id]);
  } finally { t.stop(); }
});

test('app: what does not hold at the boundary is turned away', async () => {
  const t = await boot();
  try {
    const id = (await t.call('/api/state')).body.tiles[0];
    assert.equal((await t.call('/api/send', { conv: id, text: 'x', images: [{ type: 'image/png', data: 'AAAA' }] })).status, 400);
    assert.equal((await t.call('/api/send', { conv: '../x', text: 'x' })).status, 400);
    assert.equal((await t.call('/api/send', { conv: 'c-nosuch', text: 'x' })).status, 404);
    assert.equal((await t.call('/api/send', { text: 'x' })).status, 400);
    assert.equal((await t.call('/api/layout', { tiles: 'x', focus: id })).status, 400);
    assert.equal((await t.call('/api/rename', { id, name: 7 })).status, 400);
    assert.equal((await t.call('/api/new', { cwd: 'Z:\\no\\such\\folder' })).status, 400);
    assert.equal((await t.call('/api/image?id=..%2Fx')).status, 404);
    assert.equal((await t.call('/api/peek?id=nope')).status, 400);
    // A sentence sent in another encoding (a shell on a Big5 code page) is turned away, not kept as broken letters.
    const big5 = Buffer.concat([Buffer.from(`{"conv":"${id}","text":"`), Buffer.from('a575a65ea440add3a672a147a66e', 'hex'), Buffer.from('"}')]);
    const wrong = await fetch(`${t.base}/api/send`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: big5 });
    assert.equal(wrong.status, 400);
    assert.match((await wrong.json()).error, /UTF-8/);
    assert.equal(t.procs.length, 0);
    // The same sentence as the page sends it reaches claude letter for letter, and is read back the same.
    assert.equal((await t.call('/api/send', { conv: id, text: '只回一個字：好' })).status, 202);
    assert.equal(t.procs[0].sent[0], '只回一個字：好');
    assert.equal((await t.call(`/api/peek?id=${id}`)).body.items[0].text, '只回一個字：好');
    const foreign = await fetch(`${t.base}/api/state`, { headers: { Origin: 'https://evil.example' } });
    assert.equal(foreign.status, 403);
  } finally { t.stop(); }
});

test('app: every page file is served, and the page may show a pasted picture but nothing from outside', async () => {
  const t = await boot();
  try {
    const page = await fetch(`${t.base}/`);
    const html = await page.text();
    assert.match(page.headers.get('content-security-policy'), /img-src 'self' blob:/);
    const files = Array.from(html.matchAll(/(?:src|href)="(\/[\w.-]+)"/g)).map((m) => m[1]);
    assert.ok(files.length >= 10);
    const statuses = await Promise.all(files.map(async (file) => (await fetch(t.base + file)).status));
    assert.deepEqual(statuses.filter((status) => status !== 200), []);
  } finally { t.stop(); }
});

test('app: 全收 is asked over HTTP and answers (the screen asks every second; an answer not awaited once took Flaude down)', async () => {
  const t = await boot();
  try {
    const got = await t.call('/api/checks/harvest');
    assert.equal(got.status, 200);
    assert.deepEqual([got.body.watch, Array.isArray(got.body.feed)], [false, true]);
    assert.equal((await t.call('/api/checks/harvest')).status, 200, 'still up');
    assert.equal((await t.call('/api/checks/harvest', { watch: false })).status, 200);
    assert.equal((await t.call('/api/checks/harvest', {})).status, 200, 'what it would do');
    assert.equal((await t.call('/api/checks')).status, 200);
  } finally { t.stop(); }
});
