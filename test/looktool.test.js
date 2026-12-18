/**
 * The Look tool for real (lib/looktool.js with lib/headless.js): a fixture project served on a loopback port,
 * read by a headless Chrome or Edge. The read-back names the element that sticks out at 390 px and the
 * stylesheet line that sets its width; errors and failed requests come with their places; a redirect off this
 * machine and one to Flaude itself are stopped. The Html harness, which shares the reading, still reports.
 * Skipped where no Chrome or Edge is installed.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { createHeadless, findBrowser } = require('../lib/headless');
const { createLookTool } = require('../lib/looktool');
const { createRenders } = require('../lib/renders');
const { harnessTag } = require('../lib/harness');
const { wrapDocument } = require('../lib/htmldoc');
const { tempDir } = require('./fixtures/tmp');

const program = findBrowser();
const real = { skip: program ? false : 'no Chrome or Edge on this machine' };
const OWN_PORT = 4497;

const CSS = [
  '* { box-sizing: border-box; }',
  'body { margin: 0; font: 16px sans-serif; }',
  '.page { display: grid; grid-template-columns: 1fr; padding: 12px; }',
  '.hero { display: flex; gap: 12px; }',
  '.hero-text { flex: 1; }',
  '.hero-media {',
  '  height: 120px;',
  '  width: 520px;',
  '  background: #ccd;',
  '}',
].join('\n');
const PAGE = '<!doctype html><html><head><meta name="viewport" content="width=device-width"><link rel="stylesheet" href="/styles/article.css"></head>'
  + '<body><main class="page"><section class="hero"><div class="hero-text"><h1>Webshop</h1></div><div class="hero-media"></div></section></main></body></html>';
const MENU = '<!doctype html><html><head><meta name="viewport" content="width=device-width"><style>.drawer { display: none; width: 600px; } .drawer.open { display: block; }</style></head>'
  + '<body><button id="open" onclick="document.querySelector(\'.drawer\').classList.add(\'open\')">Menu</button><div class="drawer">Size guide</div>'
  + '<input id="q" onkeydown="if (event.key === \'Enter\') { var o = document.getElementById(\'out\'); o.textContent = \'searched: \' + this.value; o.className = \'done\'; }">'
  + '<p id="out"></p></body></html>';
const LIST = '<!doctype html><html><body><ul><li><a href="/a/1">First story</a></li><li>Second\n  story</li><li hidden>Third, hidden</li></ul><p class="price">NT$ 120</p></body></html>';
const NOISY = '<!doctype html><html><body><p>noisy</p>\n<script>\nconsole.warn("careful", 3);\nfetch("/missing");\nnope();\n</script></body></html>';

function project() {
  const server = http.createServer((req, res) => {
    const send = (status, type, body, headers = {}) => { res.writeHead(status, { 'Content-Type': type, ...headers }); res.end(body); };
    if (req.url === '/styles/article.css') return send(200, 'text/css', CSS);
    if (req.url === '/away') return send(302, 'text/plain', '', { Location: 'https://example.com/' });
    if (req.url === '/flaude') return send(302, 'text/plain', '', { Location: `http://127.0.0.1:${OWN_PORT}/api/state` });
    if (req.url === '/menu') return send(200, 'text/html', MENU);
    if (req.url === '/list') return send(200, 'text/html', LIST);
    if (req.url === '/noisy') return send(200, 'text/html', NOISY);
    if (req.url === '/html') return send(200, 'text/html', wrapDocument('<div style="width:900px">wide</div>', harnessTag({ id: 'x', waitMs: 50, measure: [] })));
    if (req.url === '/') return send(200, 'text/html', PAGE);
    return send(404, 'text/plain', 'no');
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

function setup() {
  const dir = tempDir('flaude-look-');
  const headless = createHeadless({ program, profileDir: path.join(dir, 'profile'), startMs: 60000 });
  const attached = [];
  const tool = createLookTool({ headless, shots: createRenders({ dir: path.join(dir, 'shots'), ext: 'shot' }), ownPort: OWN_PORT,
    convOf: (key) => (key === 'k' ? 'c1' : undefined), attach: (conv, tool, fields) => attached.push({ conv, tool, fields }) });
  return { headless, tool, attached };
}

test('looktool: an unknown key is turned away, and a page off this machine is refused before any browser starts', async () => {
  const t = setup();
  assert.deepStrictEqual(await t.tool.call({ key: 'nope', args: { url: 'http://localhost:3000' } }), { status: 403 });
  const out = await t.tool.call({ key: 'k', toolUseId: 'tu', args: { url: 'https://example.com/' } });
  assert.strictEqual(out.result.isError, true);
  assert.match(out.result.content[0].text, /only pages served on this machine/);
  assert.strictEqual(t.headless.running(), false);
});

test('looktool: at 390 px the read-back names what sticks out and the stylesheet line that sets it, with a real screenshot', real, async () => {
  const server = await project();
  const t = setup();
  const url = `http://127.0.0.1:${server.address().port}/`;
  try {
    const out = await t.tool.call({ key: 'k', toolUseId: 'tu', args: { url, viewports: [390, 1280] } });
    const text = out.result.content[0].text;
    assert.strictEqual(out.result.isError, false, text);
    assert.match(text, /at 390×900 as a phone/);
    assert.match(text, /div\.hero-media/);
    assert.match(text, /div\.hero-media: width: 520px from \/styles\/article\.css:8 \(rule \.hero-media\)/);
    assert.match(text, /\nAt 1280×900; the document is 1280×900:\n/);
    const images = out.result.content.filter((part) => part.type === 'image');
    assert.strictEqual(images.length, 2);
    assert.strictEqual(images[0].mimeType, 'image/png');
    const last = t.attached[t.attached.length - 1].fields;
    assert.strictEqual(last.shots.length, 2);
    assert.match(last.read.line, /版面問題/);
  } finally {
    await t.headless.stop();
    server.close();
  }
});

test('looktool: errors, console lines and failed requests come with their places', real, async () => {
  const server = await project();
  const t = setup();
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const text = (await t.tool.call({ key: 'k', toolUseId: 'tu', args: { url: `${base}/noisy` } })).result.content[0].text;
    assert.match(text, new RegExp(`Errors \\(1\\):\\n  ${base}/noisy:5:1 ReferenceError: nope is not defined`));
    assert.match(text, new RegExp(`GET ${base}/missing → 404 Not Found \\(Fetch\\)`));
    assert.match(text, new RegExp(`\\[warning\\] careful 3 \\(${base}/noisy:3:9\\)`));
  } finally {
    await t.headless.stop();
    server.close();
  }
});

test('looktool: `read` gives the text of every element a selector matches, so a page can be read without a script', real, async () => {
  const server = await project();
  const t = setup();
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const text = (await t.tool.call({ key: 'k', toolUseId: 'tu', args: { url: `${base}/list`, read: ['li', '.price', '.none', 'li[['] } })).result.content[0].text;
    assert.match(text, /Text of li \(3 matched\):\n  1\. First story\n  2\. Second story\n  3\. \(not shown\) Third, hidden/);
    assert.match(text, /Text of \.price \(1 matched\):\n  1\. NT\$ 120/);
    assert.match(text, /Text of \.none: nothing matches\./);
    assert.match(text, /Text of li\[\[: not a selector/);
  } finally {
    await t.headless.stop();
    server.close();
  }
});

test('looktool: a redirect off this machine, or to Flaude itself, is stopped there', real, async () => {
  const server = await project();
  const t = setup();
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const away = (await t.tool.call({ key: 'k', toolUseId: 'tu', args: { url: `${base}/away` } })).result;
    assert.strictEqual(away.isError, true);
    assert.match(away.content[0].text, /^Look stopped at https:\/\/example\.com\/: it is not a page on this machine/);
    const own = (await t.tool.call({ key: 'k', toolUseId: 'tu', args: { url: `${base}/flaude` } })).result;
    assert.match(own.content[0].text, new RegExp(`^Look stopped at http://127\\.0\\.0\\.1:${OWN_PORT}/api/state: that is Flaude itself`));
    const closed = await project();
    const port = closed.address().port;
    await new Promise((resolve) => closed.close(resolve));
    const none = (await t.tool.call({ key: 'k', toolUseId: 'tu', args: { url: `http://127.0.0.1:${port}/` } })).result;
    assert.match(none.content[0].text, new RegExp(`^Nothing answered at http://127\\.0\\.0\\.1:${port}/`));
  } finally {
    await t.headless.stop();
    server.close();
  }
});

test('harness: the Html document\'s harness, which shares the reading with Look, still reports its problems', real, async () => {
  const server = await project();
  const headless = createHeadless({ program, profileDir: tempDir('flaude-harness-'), startMs: 60000 });
  try {
    const report = await headless.use(async (page) => {
      await page.send('Page.enable');
      await page.send('Page.addScriptToEvaluateOnNewDocument', { source: 'addEventListener("message", (e) => { window.__got = e.data; });' });
      await page.send('Emulation.setDeviceMetricsOverride', { width: 600, height: 400, deviceScaleFactor: 1, mobile: false });
      await page.send('Page.navigate', { url: `http://127.0.0.1:${server.address().port}/html` });
      for (let n = 0; n < 50; n += 1) {
        const got = await page.send('Runtime.evaluate', { expression: 'window.__got || null', returnByValue: true });
        if (got.result.value) return got.result.value;
        await new Promise((r) => setTimeout(r, 100));
      }
      return null;
    });
    assert.strictEqual(report.flaude, 'html-report');
    assert.strictEqual(report.report.problems[0].kind, 'wide');
    assert.strictEqual(report.report.problems[0].chain[0].box[2], 900);
    assert.strictEqual(report.report.elements, undefined);
    assert.match(report.picture, /^data:image\/png/);
  } finally {
    await headless.stop();
    server.close();
  }
});

test('looktool: steps click, fill, press and wait as a person would, then the page is read as it is behind them', real, async () => {
  const server = await project();
  const t = setup();
  const url = `http://127.0.0.1:${server.address().port}/menu`;
  try {
    const steps = [{ click: '#open' }, { fill: '#q', text: 'wool' }, { press: 'Enter' }, { wait_for: '#out.done' }];
    const text = (await t.tool.call({ key: 'k', toolUseId: 'tu', args: { url, viewports: [390], steps } })).result.content[0].text;
    assert.match(text, /\nStep 1: clicked #open at \d+,\d+\nStep 2: filled #q with "wool"\nStep 3: pressed Enter\nStep 4: #out.done is there\n/);
    assert.match(text, /Wider than its container: div\.drawer\.open/);
    assert.match(text, /div\.drawer\.open: width: 600px from a <style> in the page, line 1 \(rule \.drawer\)/);
    assert.match(text, /searched: wool/);
    const stopped = (await t.tool.call({ key: 'k', toolUseId: 'tu', args: { url, steps: [{ click: '#nothing' }, { click: '#open' }] } })).result.content[0].text;
    assert.match(stopped, /Step 1: click #nothing: nothing matches it\. The steps stopped here; the page was read as it was\./);
    assert.doesNotMatch(stopped, /Step 2/);
  } finally {
    await t.headless.stop();
    server.close();
  }
});
