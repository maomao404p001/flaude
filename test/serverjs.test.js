/**
 * The real server.js, started as a process on a free port with a scratch data folder and a stand-in claude,
 * asked once per family of routes. The other tests build the app with create() and their own options, so a
 * mistake in how server.js wires the options (70de7e7: the file wall passed as `files`, which is the @
 * completion's finder) passes them all; here it cannot.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

// Not a port another test's server can be handed at the same time (test/fixtures/port.js).
const { quietPort: freePort } = require('./fixtures/port');
const { tempDir } = require('./fixtures/tmp');

/** A claude that says its version and otherwise waits quietly: no turn is ever taken here. */
function standInClaude(dir) {
  const script = path.join(dir, 'claude-standin.js');
  fs.writeFileSync(script, "if (process.argv.includes('--version')) { process.stdout.write('2.1.346 (Claude Code)\\n'); process.exit(0); }\nprocess.stdin.resume();\n");
  if (process.platform === 'win32') fs.writeFileSync(path.join(dir, 'claude.cmd'), `@"${process.execPath}" "${script}" %*\r\n`);
  else { fs.writeFileSync(path.join(dir, 'claude'), `#!/bin/sh\nexec "${process.execPath}" "${script}" "$@"\n`); fs.chmodSync(path.join(dir, 'claude'), 0o755); }
}

async function startServer() {
  const scratch = tempDir('flaude-serverjs-');
  const bin = path.join(scratch, 'bin');
  const dataDir = path.join(scratch, 'data');
  const work = path.join(scratch, 'webshop');
  [bin, dataDir, work].forEach((dir) => fs.mkdirSync(dir));
  standInClaude(bin);
  fs.writeFileSync(path.join(work, 'cart.js'), 'module.exports = 1;\n');
  fs.writeFileSync(path.join(dataDir, 'note.md'), '# note\n');
  const port = await freePort();
  const env = { ...process.env, PATH: `${bin}${path.delimiter}${process.env.PATH || process.env.Path || ''}`, FLAUDE_PORT: String(port), FLAUDE_DATA_DIR: dataDir, FLAUDE_NO_BROWSER: '1' };
  ['FLAUDE_REAL_SESSIONS', 'FLAUDE_REAL_FILES', 'FLAUDE_FILES_ROOT', 'FLAUDE_NEW_ROOT', 'FLAUDE_TRANSCRIPTS_DIR'].forEach((name) => { delete env[name]; });
  delete env.Path;
  const child = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], { env, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
  let said = '';
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`server.js did not start: ${said}`)), 15000);
    const hear = (chunk) => { said += chunk; if (said.includes(`127.0.0.1:${port}`)) { clearTimeout(timer); resolve(); } };
    child.stdout.on('data', hear);
    child.stderr.on('data', hear);
    child.on('exit', (code) => { clearTimeout(timer); reject(new Error(`server.js ended (${code}): ${said}`)); });
  });
  const base = `http://127.0.0.1:${port}`;
  const stopped = new Promise((resolve) => child.on('exit', resolve));
  // Stopped the way its supervisor stops it, by letting go of the channel, so it runs its own stop: a kill on
  // Windows ends it with its pid file left and its folders perhaps still held, and the scratch area stays behind.
  const stop = async () => {
    if (child.connected) child.disconnect();
    const late = setTimeout(() => child.kill(), 15000);
    await stopped;
    clearTimeout(late);
    assert.equal(fs.existsSync(path.join(dataDir, 'flaude.pid')), false, 'it ran its own stop');
  };
  return { base, work, dataDir, stop };
}

test('server.js: each family of routes answers as wired by the real server', { timeout: 60000 }, async () => {
  const server = await startServer();
  const { base } = server;
  const json = async (url, options) => { const res = await fetch(`${base}${url}`, options); return { status: res.status, body: await res.json().catch(() => null), headers: res.headers }; };
  const post = (url, body) => json(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  try {
    const page = await fetch(`${base}/`);
    assert.equal(page.status, 200);
    assert.doesNotMatch(page.headers.get('content-security-policy'), /unsafe-inline/, 'the page keeps its own policy');
    assert.equal((await json('/api/state')).status, 200);
    const id = (await post('/api/new', { cwd: server.work })).body.id;
    assert.match(id, /^c-/);
    const found = await json(`/api/files?id=${id}&q=cart`);
    assert.equal(found.status, 200, '@ completion');
    assert.ok(JSON.stringify(found.body.files).includes('cart.js'));
    assert.equal((await json(`/api/commands?id=${id}`)).status, 200, '/ commands');
    assert.equal((await json('/api/installed')).status, 200, 'installed things');
    assert.equal((await json('/api/newproject')).status, 200, '開新的');
    const managed = await json('/api/manager');
    assert.equal(managed.status, 200, 'the file manager');
    assert.ok(managed.body.rows.every((row) => row.cwd.startsWith(server.dataDir) || row.cwd.startsWith(path.dirname(server.dataDir))), 'a test copy sees only its own area');
    assert.equal((await post('/api/saveanswer', { id, msg: 'i1-1' })).status, 403, '存檔 only on a person\'s press');
    assert.equal((await post('/api/saveanswer', { id, msg: 'i1-1', typed: true })).status, 400, 'not an answer of this conversation');
    assert.equal((await post('/api/blockedit', { id, msg: 'i1-1', i: 0, text: 'x' })).status, 200, 'a block edit');
    assert.equal((await post('/api/blockedit', { id, msg: '../x', i: 0, text: 'x' })).status, 400);
    const inside = path.join(server.dataDir, 'note.md');
    const read = await json(`/api/file?path=${encodeURIComponent(inside)}`, { headers: { 'x-flaude': 'page' } });
    assert.equal(read.status, 200, 'a file in the copy\'s own folder');
    assert.equal(read.body.kind, 'text');
    assert.equal((await json(`/api/file?path=${encodeURIComponent(inside)}`)).status, 403, 'not without the page header');
    fs.writeFileSync(path.join(server.dataDir, 'installed-secrets.json'), '{"KEY":"not-real"}');
    assert.equal((await json(`/api/file?path=${encodeURIComponent(path.join(server.dataDir, 'installed-secrets.json'))}`, { headers: { 'x-flaude': 'page' } })).status, 403, 'the secrets file, though inside the copy\'s own folder');
    assert.equal((await json(`/api/file?path=${encodeURIComponent(path.join(server.work, 'cart.js'))}`, { headers: { 'x-flaude': 'page' } })).status, 403, 'a test copy is walled to its own folder');
    // The action system: the library; a sentence from the tile's line is run as an action only on the person's Enter and only from this page; the tools only by a key Flaude gave.
    const actions = await json('/api/actions');
    assert.equal(actions.status, 200, 'the action library');
    assert.ok(actions.body.actions.some((one) => one.name === 'css-color' && one.used === 0), 'the starters are there on a first run');
    fs.writeFileSync(path.join(server.work, 'site.css'), ':root { --accent: red; }\n');
    const run = { id, text: '把 --accent 換成 #2563eb' };
    assert.equal((await post('/api/actions/line', run)).status, 403, 'a sentence is an action only on a person\'s Enter');
    const hostile = await json('/api/actions/line', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example' }, body: JSON.stringify({ ...run, typed: true }) });
    assert.equal(hostile.status, 403, 'another site\'s page cannot run one');
    assert.equal(fs.readFileSync(path.join(server.work, 'site.css'), 'utf8'), ':root { --accent: red; }\n');
    const asked = await post('/api/actions/line', { id, text: '主色為什麼是紅的', typed: true });
    assert.deepEqual([asked.status, asked.body.ran], [200, false], 'a question is left to Claude');
    const ran = await post('/api/actions/line', { ...run, typed: true });
    assert.equal(ran.status, 200, JSON.stringify(ran.body));
    assert.equal(ran.body.ran, true, JSON.stringify(ran.body));
    assert.equal(fs.readFileSync(path.join(server.work, 'site.css'), 'utf8'), ':root { --accent: #2563eb; }\n');
    const ledger = await json(`/api/ledger?id=${id}`);
    assert.equal(ledger.status, 200, 'the project\'s ledger');
    assert.deepEqual(ledger.body.lines.map((line) => [line.action, line.said, line.changed]), [['css-color', '把 --accent 換成 #2563eb', ['site.css']]]);
    // The card is in the thread, and its key takes the run back.
    assert.equal((await post('/api/actions/undo', { id, item: ran.body.item })).status, 403, 'only on the person\'s own key');
    const back = await post('/api/actions/undo', { id, item: ran.body.item, typed: true });
    assert.equal(back.status, 200, JSON.stringify(back.body));
    assert.equal(fs.readFileSync(path.join(server.work, 'site.css'), 'utf8'), ':root { --accent: red; }\n');
    assert.equal((await post('/tool/act', { key: 'not-a-key', tool: 'Act', args: { name: 'css-color', params: { from: '--accent', color: 'red' } } })).status, 403, 'the tools answer only a claude process of Flaude\'s');
    const editor = await fetch(`${base}/editor.html`);
    assert.equal(editor.status, 200);
    assert.match(editor.headers.get('content-security-policy'), /style-src 'self' 'unsafe-inline'.*worker-src 'self'/);
    assert.equal((await fetch(`${base}/vendor/monaco/vs/loader.js`)).status, 200, 'the editor itself');
    assert.equal((await fetch(`${base}/vendor/monaco/../../server.js`)).status, 404, 'nothing outside the editor folder');
  } finally { await server.stop(); }
});
