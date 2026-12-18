const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createFileRoutes } = require('../lib/fileroutes');
const { tempDir } = require('./fixtures/tmp');

const dir = () => tempDir('flaude-fileroutes-');

function routes(over = {}) {
  const said = [];
  const opened = [];
  const made = createFileRoutes({ walled: false, roots: [], emit: (type, data) => said.push({ type, data }), openTile: (file) => { opened.push(file); return { id: 'f-000000000001' }; }, ...over });
  return { made, said, opened };
}

function getting(made, target, headers = { 'x-flaude': 'page' }) {
  let answer = null;
  const res = { writeHead: (status, head) => { answer = { status, head }; }, end: (bytes) => { answer = { ...answer, bytes }; } };
  const url = new URL(target, 'http://127.0.0.1');
  const handled = made.get({ headers }, res, url, (status, json) => { answer = { status, json }; });
  return { handled, ...answer };
}

test('fileroutes: a read needs the page\'s own header, so another site\'s <img> or <script> learns nothing', () => {
  const root = dir();
  const file = path.join(root, 'a.md');
  fs.writeFileSync(file, 'hi\n');
  const { made } = routes();
  const plain = getting(made, `/api/file?path=${encodeURIComponent(file)}`, {});
  assert.equal(plain.status, 403);
  const ok = getting(made, `/api/file?path=${encodeURIComponent(file)}`);
  assert.deepEqual([ok.status, ok.json.kind, ok.json.text], [200, 'text', 'hi\n']);
  assert.equal(getting(made, '/api/other').handled, false);
});

test('fileroutes: a picture is sent as itself, with nothing that could run in it', () => {
  const root = dir();
  const pic = path.join(root, 'p.svg');
  fs.writeFileSync(pic, '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
  const got = getting(routes().made, `/api/file/image?path=${encodeURIComponent(pic)}`);
  assert.equal(got.status, 200);
  assert.equal(got.head['Content-Type'], 'image/svg+xml');
  assert.match(got.head['Content-Security-Policy'], /default-src 'none'/);
  assert.equal(getting(routes().made, `/api/file/image?path=${encodeURIComponent(path.join(root, 'x.txt'))}`).status, 404);
});

test('fileroutes: a save needs a person\'s key, a version, and refuses what changed on disk with what is there', () => {
  const root = dir();
  const file = path.join(root, 'a.js');
  fs.writeFileSync(file, 'one\n');
  const { made } = routes();
  const version = getting(made, `/api/file?path=${encodeURIComponent(file)}`).json.version;
  assert.equal(made.post('/api/file/save', { path: file, text: 'x', version }).status, 403);
  assert.equal(made.post('/api/file/save', { path: file, text: 'x', version: 'nope', typed: true }).status, 400);
  fs.writeFileSync(file, 'two\n');
  const refused = made.post('/api/file/save', { path: file, text: 'mine\n', version, typed: true });
  assert.deepEqual([refused.status, refused.json.disk.text], [409, 'two\n']);
  const saved = made.post('/api/file/save', { path: file, text: 'mine\n', version: refused.json.disk.version, typed: true });
  assert.equal(saved.status, 200);
  assert.equal(fs.readFileSync(file, 'utf8'), 'mine\n');
});

test('fileroutes: a test copy opens, reads and saves nothing outside its own area', () => {
  const root = dir();
  const outside = dir();
  const file = path.join(outside, 'a.md');
  fs.writeFileSync(file, 'his\n');
  const { made, opened } = routes({ walled: true, roots: [root] });
  assert.equal(getting(made, `/api/file?path=${encodeURIComponent(file)}`).status, 403);
  assert.equal(made.post('/api/file/open', { path: file }).status, 403);
  assert.equal(made.post('/api/file/save', { path: file, text: 'x', version: 'f'.repeat(40), typed: true }).status, 403);
  assert.deepEqual(opened, []);
  assert.equal(fs.readFileSync(file, 'utf8'), 'his\n');
  const mine = path.join(root, 'b.md');
  fs.writeFileSync(mine, 'ok\n');
  assert.equal(made.post('/api/file/open', { path: mine }).status, 200);
});

test('fileroutes: no network share is opened, so no credentials go to another host', () => {
  const { made, opened } = routes();
  assert.equal(made.post('/api/file/open', { path: '\\\\evil\\share\\a.md' }).status, 400);
  assert.equal(getting(made, `/api/file?path=${encodeURIComponent('//evil/share/a.md')}`).status, 400);
  assert.deepEqual(opened, []);
});

test('fileroutes: a file open in a tile is watched, and a change on disk is told with its new version', async () => {
  const root = dir();
  const file = path.join(root, 'w.txt');
  fs.writeFileSync(file, 'a\n');
  const { made, said } = routes();
  made.sync([file]);
  assert.deepEqual(made.watching(), [file]);
  await new Promise((resolve) => setTimeout(resolve, 300));
  fs.writeFileSync(file, 'a\nb and more\n');
  const deadline = Date.now() + 5000;
  while (!said.length && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 100));
  made.close();
  assert.equal(said[0].type, 'file');
  assert.equal(said[0].data.path, file);
  assert.match(said[0].data.version, /^[0-9a-f]{40}$/);
  assert.deepEqual(made.watching(), []);
});

test('fileroutes: a sandboxed Html frame (an opaque origin, Origin: null) and another site are refused before any route', () => {
  const { isLocalRequest } = require('../lib/http');
  const req = (origin) => ({ headers: { host: '127.0.0.1:4497', ...(origin ? { origin } : {}) } });
  assert.equal(isLocalRequest(req('null')), false);
  assert.equal(isLocalRequest(req('https://example.com')), false);
  assert.equal(isLocalRequest(req('http://127.0.0.1:4497')), true);
  assert.equal(isLocalRequest({ headers: { host: 'evil.example:4497' } }), false, 'a name pointed at this machine');
});

test('file routes: the file wall is its own option; @ completion (opts.files) still answers beside it', async () => {
  const http = require('http');
  const { create } = require('../app');
  const dir = tempDir('flaude-wall-');
  const work = tempDir('flaude-wallwork-');
  fs.writeFileSync(path.join(work, 'cart.js'), 'x');
  const app = create({ dataDir: dir, checkClaude: async () => 'ok', spawnClaude: () => ({ send() {}, interrupt() {}, close() {} }),
    detectModels: async () => ({ names: [], ask: async () => '' }), sessions: { list: async () => [], load: async () => null }, scout: async () => '',
    fileWall: { walled: true, roots: [dir] } });
  await app.ready;
  const server = http.createServer(app.handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const id = (await (await fetch(`${base}/api/new`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ cwd: work }) })).json()).id;
    const found = await fetch(`${base}/api/files?id=${id}&q=cart`);
    assert.equal(found.status, 200);
    assert.deepEqual((await found.json()).files.map((one) => (one.path || one).toString()).some((one) => one.includes('cart.js')), true);
    const walled = await fetch(`${base}/api/file?path=${encodeURIComponent(path.join(work, 'cart.js'))}`, { headers: { 'x-flaude': 'page' } });
    assert.equal(walled.status, 403, 'the wall from fileWall holds');
  } finally { app.close(); server.close(); }
});
