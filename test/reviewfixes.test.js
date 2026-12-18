// Findings of the second-model review (2026-12-14) of installed sends and file tiles, each held by a test.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { createOutbound, fill } = require('../lib/outbound');
const { createFileRoutes } = require('../lib/fileroutes');
const { createGate, readFileFor } = require('../lib/filedoc');
const { serveStatic } = require('../lib/http');
const { webUrl } = require('../lib/installed');
const { createWebWin } = require('../public/webwin.js');
const { tempDir } = require('./fixtures/tmp');

const dir = () => tempDir('flaude-review-');

function receiver(handle) {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => { req.resume(); req.on('end', () => handle(req, res)); });
    server.listen(0, '127.0.0.1', () => resolve({ server, base: `http://127.0.0.1:${server.address().port}` }));
  });
}

test('review: a secret the receiver echoes back in JSON escapes is blanked too, not decoded back into the page', async () => {
  const secret = 'k/ey"with\\odd';
  const data = dir();
  fs.writeFileSync(path.join(data, 'installed-secrets.json'), JSON.stringify({ KEY: secret }));
  // As PHP and others write JSON: the slash escaped too.
  const echoed = JSON.stringify({ error: `bad key ${secret}`, items: [secret] }).replace(/\//g, '\\/');
  const { server, base } = await receiver((req, res) => { res.statusCode = 401; res.end(echoed); });
  try {
    const out = createOutbound(data);
    const answer = await out.request({ method: 'POST', url: base, headers: { Authorization: 'Bearer {secret:KEY}' }, body: { t: '{text}' } }, { text: 'hi' });
    assert.equal(answer.ok, false);
    assert.ok(!answer.error.includes(secret), answer.error);
    const { server: two, base: other } = await receiver((req, res) => res.end(echoed));
    const fine = await out.request({ method: 'GET', url: other, headers: { Authorization: '{secret:KEY}' } });
    two.close();
    assert.ok(!JSON.stringify(fine.json).includes(JSON.stringify(secret).slice(1, -1)) && !JSON.stringify(fine.json).includes('odd"'), JSON.stringify(fine.json));
    assert.ok(!fine.json.items[0].includes(secret));
  } finally { server.close(); }
});

test('review: a body written as one string takes the text escaped for the kind it says it is', () => {
  const json = fill('{"content":"{text}","to":"{option:room}"}', { text: 'a","to":"elsewhere', options: { room: 'r"1' } }, 'application/json');
  assert.deepEqual(JSON.parse(json), { content: 'a","to":"elsewhere', to: 'r"1' });
  const form = fill('content={text}&to={option:room}', { text: 'a&to=elsewhere', options: { room: 'r 1' } }, 'application/x-www-form-urlencoded');
  assert.deepEqual(Object.fromEntries(new URLSearchParams(form)), { content: 'a&to=elsewhere', to: 'r 1' });
  assert.equal(fill('plain {text}', { text: 'a"b' }), 'plain a"b', 'plain text as it is');
});

test('review: a web address with a name and password in it is refused (the sheet shows only the host)', () => {
  assert.equal(webUrl('https://trusted.example@evil.example/'), '');
  assert.equal(webUrl('https://user:pass@host.example/'), '');
  assert.equal(webUrl('https://host.example/a?b=c'), 'https://host.example/a?b=c');
});

test('review: a site opened from the kit cannot reach back and send Flaude\'s window elsewhere', () => {
  const handle = { closed: false, href: 'about:blank', opener: { fake: 'flaude' }, focus() {}, close() {} };
  handle.location = { get href() { return handle.href; }, replace(to) { handle.href = to; } };
  const win = { screen: { availWidth: 1920, availHeight: 1040, availLeft: 0, availTop: 0 }, outerWidth: 1920, outerHeight: 1040, screenX: 0, screenY: 0,
    matchMedia: () => ({ matches: false }), resizeTo() {}, moveTo() {}, open: () => handle };
  createWebWin(win, { every: () => 0 }).open({ name: 'Docs', open: 'https://example.com/' });
  assert.equal(handle.opener, null);
  assert.equal(handle.href, 'https://example.com/');
});

test('review: the data folder\'s secrets and door token are never read out through a file tile', () => {
  const data = dir();
  fs.writeFileSync(path.join(data, 'installed-secrets.json'), '{"KEY":"x"}');
  fs.writeFileSync(path.join(data, 'door.token'), 'tok');
  fs.writeFileSync(path.join(data, 'notes.md'), 'fine');
  const made = createFileRoutes({ walled: false, roots: [], hidden: [path.join(data, 'installed-secrets.json'), path.join(data, 'door.token')], emit() {}, openTile: () => ({ id: 'f-000000000001' }) });
  const get = (file) => { let answer = null; made.get({ headers: { 'x-flaude': 'page' } }, {}, new URL(`/api/file?path=${encodeURIComponent(file)}`, 'http://127.0.0.1'), (status, json) => { answer = { status, json }; }); return answer; };
  assert.equal(get(path.join(data, 'installed-secrets.json')).status, 403);
  if (process.platform === 'win32') assert.equal(get(path.join(data, 'INSTALLED-SECRETS.JSON')).status, 403, 'the same file by another case');
  assert.equal(get(path.join(data, 'door.token')).status, 403);
  assert.equal(get(path.join(data, 'notes.md')).status, 200);
  assert.equal(made.post('/api/file/open', { path: path.join(data, 'door.token') }).status, 403);
});

test('review: inside the wall means the real place: a new name under a folder that leads out is outside', () => {
  const root = dir();
  const away = dir();
  // A junction needs no special right on Windows; a folder link elsewhere.
  fs.symlinkSync(away, path.join(root, 'out'), 'junction');
  const gate = createGate({ walled: true, roots: [root] });
  assert.equal(gate.allows(path.join(root, 'out', 'new-folder')), false, 'a name not there yet, under a folder that leads out');
  assert.equal(gate.allows(path.join(root, 'out')), false);
  assert.equal(gate.allows(path.join(root, 'new-folder', 'deeper')), true);
});

test('review: a saved file behind a link is written where it really is, never beside the link outside the wall', (t) => {
  const root = dir();
  const away = dir();
  fs.writeFileSync(path.join(root, 'a.txt'), 'in');
  try { fs.symlinkSync(path.join(root, 'a.txt'), path.join(away, 'link.txt'), 'file'); } catch { t.skip('a file link needs a right this account has not'); return; }
  const made = createFileRoutes({ walled: true, roots: [root], emit() {}, openTile: () => ({ id: 'f-000000000001' }) });
  const text = readFileFor(path.join(root, 'a.txt'));
  const saved = made.post('/api/file/save', { path: path.join(away, 'link.txt'), text: 'changed', version: text.version, typed: true });
  assert.deepEqual(fs.readdirSync(away), ['link.txt'], 'nothing written beside the link, outside the wall');
  assert.equal(saved.status, 200);
  assert.equal(fs.readFileSync(path.join(root, 'a.txt'), 'utf8'), 'changed');
  assert.ok(fs.lstatSync(path.join(away, 'link.txt')).isSymbolicLink(), 'the link stays a link');
});

test('review: a broken address under the editor\'s files is a 404, not the end of the server', () => {
  let answer = null;
  const res = { writeHead: (status) => { answer = status; }, end() {}, setHeader() {} };
  assert.doesNotThrow(() => serveStatic(res, { stamp: 's', file: () => null }, '/vendor/monaco/%'));
  assert.equal(answer, 404);
});

test('review: only a plain file is read: a device name or a folder never blocks the server', () => {
  if (process.platform !== 'win32') return;
  const root = dir();
  const answer = readFileFor(path.join(root, 'CON'));
  assert.notEqual(answer.kind, 'text');
});
