/**
 * The headless browser the Look tool drives (lib/headless.js, lib/cdp.js), tried for real against a small
 * fixture server on a loopback port: it starts when asked, each call gets a fresh incognito context, it goes
 * after it has been idle, and it does not outlive the process that started it. Skipped where no Chrome or
 * Edge is installed.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');
const { PassThrough } = require('stream');
const { createCdp } = require('../lib/cdp');
const { createHeadless, findBrowser } = require('../lib/headless');
const { tempDir } = require('./fixtures/tmp');

const program = findBrowser();
const real = { skip: program ? false : 'no Chrome or Edge on this machine' };
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const until = async (check, ms) => {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await check()) return true; await new Promise((r) => setTimeout(r, 100)); }
  return check();
};

function fixture() {
  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end('<!doctype html><title>fixture page</title><p id="x">hello</p>');
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}
const scratch = () => tempDir('flaude-headless-');
const evaluate = (page, expression) => page.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }).then((r) => r.result.value);

test('cdp: commands and answers are NUL-ended JSON; events reach listeners; a closed pipe fails what waits', async () => {
  const toBrowser = new PassThrough();
  const fromBrowser = new PassThrough();
  const cdp = createCdp(toBrowser, fromBrowser, { timeoutMs: 2000 });
  const events = [];
  cdp.on((e) => events.push(e));
  const answer = cdp.send('Browser.getVersion');
  assert.deepStrictEqual(JSON.parse(toBrowser.read().toString().replace(/\0$/, '')), { id: 1, method: 'Browser.getVersion', params: {} });
  fromBrowser.write('{"method":"Target.targetCreated","params":{"a":1},"sessionId":"s"}\0{"id":1,"result":{"product":"X"}}\0');
  assert.deepStrictEqual(await answer, { product: 'X' });
  assert.deepStrictEqual(events, [{ method: 'Target.targetCreated', params: { a: 1 }, sessionId: 's' }]);
  const failing = cdp.send('Page.navigate', { url: 'x' }, 's');
  fromBrowser.write('{"id":2,"error":{"message":"nope"}}\0');
  await assert.rejects(failing, /Page.navigate: nope/);
  const left = cdp.send('Page.enable');
  fromBrowser.end();
  await assert.rejects(left, /the browser is gone/);
  await assert.rejects(cdp.send('Page.enable'), /the browser is gone/);
});

test('headless: with no browser installed, a call says so plainly', async () => {
  const headless = createHeadless({ program: null, profileDir: scratch() });
  await assert.rejects(headless.use(async () => 1), /No Chrome or Edge/);
  assert.strictEqual(headless.running(), false);
});

test('headless: a page of the fixture server is read, in a fresh incognito context each call', real, async () => {
  const server = await fixture();
  const headless = createHeadless({ program, profileDir: scratch(), idleMs: 60000, startMs: 60000 });
  const url = `http://127.0.0.1:${server.address().port}/`;
  try {
    const title = await headless.use(async (page) => {
      await page.send('Page.enable');
      const loaded = page.once('Page.loadEventFired');
      await page.send('Page.navigate', { url });
      await loaded;
      await evaluate(page, 'localStorage.setItem("k", "kept")');
      const shot = await page.send('Page.captureScreenshot', { format: 'png' });
      assert.ok(Buffer.from(shot.data, 'base64').subarray(1, 4).toString() === 'PNG');
      return evaluate(page, 'document.title');
    });
    assert.strictEqual(title, 'fixture page');
    const kept = await headless.use(async (page) => {
      await page.send('Page.enable');
      const loaded = page.once('Page.loadEventFired');
      await page.send('Page.navigate', { url });
      await loaded;
      return evaluate(page, 'localStorage.getItem("k")');
    });
    assert.strictEqual(kept, null);
    assert.strictEqual(headless.running(), true);
  } finally {
    await headless.stop();
    server.close();
  }
  assert.strictEqual(headless.running(), false);
});

test('headless: it stops by itself once idle, and starts again when asked', real, async () => {
  const headless = createHeadless({ program, profileDir: scratch(), idleMs: 300, startMs: 60000 });
  await headless.use(async () => true);
  const pid = headless.pid();
  assert.ok(alive(pid));
  assert.ok(await until(() => !alive(pid), 8000), 'the browser is gone after being idle');
  assert.strictEqual(headless.running(), false);
  await headless.use(async () => true);
  assert.notStrictEqual(headless.pid(), pid);
  await headless.stop();
});

test('headless: it does not outlive the process that started it, even one killed outright', real, async () => {
  const lib = path.join(__dirname, '..', 'lib', 'headless.js');
  const code = `const { createHeadless } = require(${JSON.stringify(lib)});
    const h = createHeadless({ program: ${JSON.stringify(program)}, profileDir: ${JSON.stringify(scratch())}, startMs: 60000 });
    h.use(async () => { process.stdout.write(String(h.pid()) + '\\n'); await new Promise(() => {}); });`;
  const parent = spawn(process.execPath, ['-e', code], { stdio: ['ignore', 'pipe', 'inherit'] });
  const pid = await new Promise((resolve) => parent.stdout.once('data', (d) => resolve(Number(String(d).trim()))));
  assert.ok(alive(pid));
  parent.kill('SIGKILL');
  assert.ok(await until(() => !alive(pid), 30000), 'the browser went with the process that started it');
});
