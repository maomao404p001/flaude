const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { tidy } = require('../lib/tidy');
const { actionOf } = require('../public/keys');
const { tempDir } = require('./fixtures/tmp');

test('motion: on unless the workspace says off; the system\'s reduced-motion setting no longer decides', () => {
  assert.equal(tidy({}, 'C:\\home').motion, true);
  assert.equal(tidy({ motion: false }, 'C:\\home').motion, false);
  assert.equal(tidy({ motion: 'no' }, 'C:\\home').motion, true);
  const css = fs.readFileSync(path.join(__dirname, '..', 'public', 'style.css'), 'utf8');
  assert.doesNotMatch(css, /prefers-reduced-motion/);
  assert.match(css, /html\[data-motion="off"\] \*[^{]*\{ animation: none !important; transition: none !important; \}/);
});

test('motion: Alt+Shift+Y switches it', () => {
  const key = (code, extra = {}) => ({ code, altKey: true, ctrlKey: false, metaKey: false, shiftKey: false, ...extra });
  assert.deepEqual(actionOf(key('KeyY', { shiftKey: true })), { name: 'motion' });
  assert.deepEqual(actionOf(key('KeyY')), { name: 'type' });
});

test('motion: the server keeps the switch in the workspace and tells every page', async () => {
  const { create } = require('../app');
  const dataDir = tempDir('flaude-motion-');
  const app = create({ dataDir, spawnClaude: () => ({ send() {}, close() {}, interrupt() {} }), checkClaude: async () => 'ok',
    detectModels: async () => ({ names: [], ask: async () => '' }), sessions: { list: async () => [], load: async () => null }, scout: async () => '' });
  await app.ready;
  const server = http.createServer(app.handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = (body) => fetch(`${base}/api/motion`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  try {
    assert.equal((await (await fetch(`${base}/api/state`)).json()).motion, true);
    assert.equal((await post({ on: 'off' })).status, 400);
    assert.equal((await post({ on: false })).status, 200);
    assert.equal((await (await fetch(`${base}/api/state`)).json()).motion, false);
  } finally { app.close(); server.close(); }
});
