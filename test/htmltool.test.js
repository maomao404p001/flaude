/**
 * The Html tool: Claude hands over a document, the person's real browser runs it in a sandboxed frame, and
 * what happened there comes back as the tool's result.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { wrapDocument, FRAME_HEADERS, checkCall } = require('../lib/htmldoc');
const { harnessTag } = require('../lib/harness');
const { readBack, checkReport } = require('../lib/readback');
const { createRenders } = require('../lib/renders');
const { createHtmlTool } = require('../lib/htmltool');
const { tempDir } = require('./fixtures/tmp');

test('htmldoc: a fragment is wrapped on one line, a whole document keeps its lines; the harness goes first', () => {
  const tag = '<script>H</script>';
  const fragment = wrapDocument('<div>a</div>\n<p>b</p>', tag);
  assert.ok(fragment.startsWith('<!DOCTYPE html><html><head><meta charset="utf-8"><script>H</script></head><body><div>a</div>\n<p>b</p>'));
  assert.equal(fragment.split('\n').length, 2, 'line 2 of what was sent is line 2 of the page');
  const whole = '<!doctype html>\n<html lang="en">\n<head>\n<title>x</title>\n</head>\n<body><script>boom()</script></body></html>';
  const done = wrapDocument(whole, tag);
  assert.equal(done.split('\n').length, whole.split('\n').length);
  assert.equal(done.split('\n')[2], '<head><script>H</script>');
  assert.match(wrapDocument('<html><body>x</body></html>', tag), /^<html><head><script>H<\/script><\/head><body>/);
  assert.match(wrapDocument('<!DOCTYPE html><body>x</body>', tag), /^<!DOCTYPE html><script>H<\/script><body>/);
});

test('htmldoc: the frame\'s own headers sandbox it wherever it is opened, and let nothing call out', () => {
  const csp = FRAME_HEADERS['Content-Security-Policy'];
  assert.match(csp, /^sandbox allow-scripts;/);
  assert.doesNotMatch(csp, /allow-same-origin|allow-top-navigation|allow-popups|allow-forms|allow-downloads/);
  ['connect-src', 'form-action', 'base-uri', 'frame-src', 'object-src'].forEach((rule) => assert.match(csp, new RegExp(`${rule} 'none'`)));
  assert.doesNotMatch(csp, /http:/);
  assert.match(csp, /script-src https: data: blob: 'unsafe-inline' 'unsafe-eval'/);
  assert.equal(FRAME_HEADERS['X-Content-Type-Options'], 'nosniff');
  assert.equal(FRAME_HEADERS['Cache-Control'], 'no-store');
  assert.equal(FRAME_HEADERS['Referrer-Policy'], 'no-referrer');
  assert.equal(FRAME_HEADERS['Cross-Origin-Resource-Policy'], 'same-origin');
});

test('htmldoc: a call is taken in its shapes, with sizes and the wait held to their limits', () => {
  assert.deepEqual(checkCall({ html: '<b>x</b>' }).value, { html: '<b>x</b>', width: 0, height: 480, waitMs: 1000, measure: [], viewports: [], title: '' });
  const big = checkCall({ html: '<b>x</b>', width: 99999, height: 5, wait_ms: 999999, measure: ['.card', 7, 'h1'], title: 'T' }).value;
  assert.deepEqual([big.width, big.height, big.waitMs, big.measure, big.title], [2000, 100, 10000, ['.card', 'h1'], 'T']);
  assert.equal(checkCall({}).ok, false);
  assert.equal(checkCall({ html: 'x'.repeat(256 * 1024 + 1) }).ok, false);
  assert.match(checkCall({ html: 'x'.repeat(256 * 1024 + 1) }).error, /256 KB/);
});

test('harness: one line that parses, carrying its settings without closing its own tag', () => {
  const tag = harnessTag({ id: 'abc', waitMs: 500, measure: ['</script><b>'] });
  assert.equal(tag.includes('\n'), false);
  assert.equal((tag.match(/<\/script>/g) || []).length, 1);
  const code = tag.replace(/^<script>/, '').replace(/<\/script>$/, '');
  assert.doesNotThrow(() => new Function(code));
  // A form is stopped by the sandbox before any event: the harness notes the attempt itself.
  assert.match(code, /directive: 'form-action'/);
});

const REPORT = {
  frame: { width: 800, height: 480 }, doc: { width: 960, height: 1240 },
  errors: [{ message: 'Uncaught TypeError: x is not a function', line: 12, col: 5 }],
  console: [{ level: 'warn', text: 'careful' }, { level: 'log', text: 'hello' }],
  failed: [{ tag: 'img', url: 'https://example.com/a.png' }],
  blocked: [{ url: 'http://127.0.0.1:4498/api/state', directive: 'connect-src' }],
  problems: require('./fixtures/causes/flex.json').problems,
  outline: [{ depth: 0, tag: 'div', cls: ['row'], box: [0, 0, 960, 50] }, { depth: 1, tag: 'div', id: 'x', cls: [], box: [0, 0, 10, 10] }],
  measured: [{ selector: '.price', count: 1, items: [{ box: [10, 20, 100, 40], font: '32px 700 Inter', color: 'rgb(0, 0, 0)', background: 'rgba(0, 0, 0, 0)' }] }],
  text: 'Pro $12 Team $30',
  counts: { elements: 41, images: 2, imagesLoaded: 1, imagesBroken: 1 },
  picture: { ok: true, missing: { images: 1, canvases: 0, videos: 0, fonts: 1 } },
};

test('readback: the first line says the picture is a redraw and what it lacks; then what went wrong, then what is there', () => {
  const text = readBack({ title: 'pricing', report: checkReport(REPORT) });
  const lines = text.split('\n');
  assert.match(lines[0], /redrawn from the page's DOM, not a screenshot/);
  assert.match(lines[0], /1 image/);
  assert.match(lines[0], /web font/);
  assert.match(text, /Rendered "pricing" in the user's browser at 800×480; the document is 960×1240/);
  assert.match(text, /line 12:5 Uncaught TypeError/);
  assert.match(text, /\[warn\] careful/);
  assert.match(text, /https:\/\/example\.com\/a\.png/);
  assert.match(text, /no network requests[\s\S]*connect-src: http:\/\/127/);
  assert.match(text, /Layout problems \(1\):\n- Wider than its container: p\.link/);
  assert.ok(text.indexOf('Layout problems') < text.indexOf('Errors (1)'), 'the problems come first');
  assert.match(text, /Structure as laid out[^\n]*\n {2}div\.row \[0,0 960×50\]\n {4}div#x \[0,0 10×10\]/);
  assert.match(readBack({ title: '', report: checkReport({ ...REPORT, problems: [] }) }), /Layout problems: none found/);
  assert.match(text, /\.price[\s\S]*32px 700 Inter/);
  assert.match(text, /Pro \$12 Team \$30/);
  assert.match(text, /41 elements; images: 1 loaded, 1 broken/);
  const none = readBack({ title: '', report: checkReport({ ...REPORT, picture: { ok: false, why: 'SecurityError' } }) });
  assert.match(none.split('\n')[0], /No picture: the redraw failed \(SecurityError\)/);
});

test('readback: what the page sends is held to its shapes and sizes', () => {
  const huge = checkReport({ ...REPORT, text: 'x'.repeat(50000), console: Array.from({ length: 500 }, (_, i) => ({ level: 'log', text: `l${i}` })),
    errors: [{ message: 7 }], frame: { width: 'wide' } });
  assert.ok(huge.text.length <= 3000);
  assert.ok(huge.console.length <= 50);
  assert.deepEqual(huge.errors, [{ message: '7', line: 0, col: 0 }]);
  assert.deepEqual(huge.frame, { width: 0, height: 0 });
  assert.ok(readBack({ title: "", report: huge }).length <= 16000);
});

test('renders: documents are kept under long random ids, read back by id only, and dropped with their item or past the cap', () => {
  const dir = tempDir('flaude-renders-');
  let clock = 1000;
  const renders = createRenders({ dir, maxCount: 3, now: () => { clock += 1; return clock; } });
  const a = renders.put('<p>a</p>');
  assert.match(a, /^[0-9a-f]{48}$/);
  assert.equal(renders.read(a), '<p>a</p>');
  assert.equal(renders.read('../workspace'), null);
  assert.equal(renders.read('0'.repeat(48)), null);
  const b = renders.put('<p>b</p>');
  renders.drop([a]);
  assert.equal(renders.read(a), null);
  renders.put('c'); renders.put('d'); renders.put('e');
  assert.equal(renders.read(b), null, 'the oldest beyond the cap is gone');
  assert.equal(fs.readdirSync(dir).length, 3);
});

function toolFor({ pages = 1 } = {}) {
  const dir = tempDir('flaude-tool-');
  const events = [];
  const attached = [];
  const tool = createHtmlTool({ renders: createRenders({ dir }), emit: (type, data) => events.push({ type, data }), pages: () => pages,
    attach: (conv, toolUseId, fields) => attached.push({ conv, toolUseId, fields }), graceMs: 50 });
  return { tool, events, attached };
}

test('htmltool: a call needs its process\'s key; it renders through an open page and answers with the read-back and the picture', async () => {
  const t = toolFor();
  const key = t.tool.issue('c-1');
  assert.match(key, /^[0-9a-f]{64}$/);
  assert.deepEqual(await t.tool.call({ key: 'nope', toolUseId: 'tu', args: { html: 'x' } }), { status: 403 });
  const going = t.tool.call({ key, toolUseId: 'tu1', args: { html: '<b>hi</b>', title: 'hi', wait_ms: 10 } });
  const job = t.events.find((e) => e.type === 'html').data;
  assert.equal(job.conv, 'c-1');
  assert.deepEqual(t.attached[0], { conv: 'c-1', toolUseId: 'tu1', fields: { id: job.id, title: 'hi', width: 0, height: 480 } });
  assert.equal(t.tool.report('wrong', REPORT, ''), false);
  assert.equal(t.tool.report(job.id, REPORT, 'data:image/png;base64,iVBORw0KGgo='), true);
  const done = await going;
  assert.equal(done.status, 200);
  assert.equal(done.result.isError, false);
  assert.equal(done.result.content[0].type, 'text');
  assert.match(done.result.content[0].text, /redrawn from the page's DOM/);
  assert.deepEqual(done.result.content[1], { type: 'image', data: 'iVBORw0KGgo=', mimeType: 'image/png' });
  assert.equal(t.attached[1].fields.read.errors, 1, 'the tile\'s quiet line learns how it went');
  assert.equal(t.tool.report(job.id, REPORT, ''), false, 'answered once');
  t.tool.release(key);
  assert.deepEqual(await t.tool.call({ key, toolUseId: 'tu', args: { html: 'x' } }), { status: 403 });
});

test('htmltool: no open page, a bad call and a page that never answers are honest tool errors', async () => {
  const away = toolFor({ pages: 0 });
  const key = away.tool.issue('c-1');
  const none = await away.tool.call({ key, toolUseId: 't', args: { html: 'x' } });
  assert.equal(none.result.isError, true);
  assert.match(none.result.content[0].text, /no Flaude page is open/i);
  const t = toolFor();
  const k = t.tool.issue('c-2');
  assert.match((await t.tool.call({ key: k, toolUseId: 't', args: {} })).result.content[0].text, /html/);
  const slow = await t.tool.call({ key: k, toolUseId: 't', args: { html: 'x', wait_ms: 1 } });
  assert.equal(slow.result.isError, true);
  assert.match(slow.result.content[0].text, /did not report back/);
  const picture = { ok: true, missing: {} };
  const bad = toolFor();
  const kb = bad.tool.issue('c-3');
  const going = bad.tool.call({ key: kb, toolUseId: 't', args: { html: 'x' } });
  bad.tool.report(bad.events[0].data.id, { ...REPORT, picture }, 'data:text/html;base64,PHNjcmlwdD4=');
  const answered = await going;
  assert.equal(answered.result.content.length, 1, 'only a png or jpeg is passed on as a picture');
});

test('htmlmcp: the stdio server lists Html honestly and passes a call to Flaude with its key and the tool line\'s id', async () => {
  const http = require('http');
  const { spawn } = require('child_process');
  const seen = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      seen.push(JSON.parse(body));
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ content: [{ type: 'text', text: 'read back' }], isError: false }));
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const child = spawn(process.execPath, [path.join(__dirname, '..', 'lib', 'htmlmcp.js')], {
    env: { ...process.env, FLAUDE_TOOL_URL: `http://127.0.0.1:${server.address().port}/tool/html`, FLAUDE_TOOL_KEY: 'k1' }, stdio: ['pipe', 'pipe', 'ignore'] });
  const replies = [];
  let buf = '';
  child.stdout.on('data', (d) => { buf += d; const lines = buf.split('\n'); buf = lines.pop(); lines.filter(Boolean).forEach((l) => replies.push(JSON.parse(l))); });
  const ask = (msg) => child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...msg })}\n`);
  const until = async (n) => { for (let i = 0; i < 200 && replies.length < n; i += 1) await new Promise((r) => setTimeout(r, 10)); };
  try {
    ask({ id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25' } });
    ask({ method: 'notifications/initialized' });
    ask({ id: 2, method: 'tools/list' });
    ask({ id: 3, method: 'tools/call', params: { name: 'Html', arguments: { html: '<b>x</b>' }, _meta: { 'claudecode/toolUseId': 'toolu_1' } } });
    await until(3);
    assert.equal(replies[0].result.protocolVersion, '2025-11-25');
    const tool = replies[1].result.tools[0];
    assert.equal(tool.name, 'Html');
    assert.deepEqual(tool.annotations, { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true });
    assert.match(tool.description, /real browser[\s\S]*read the read-back before saying it is done[\s\S]*fetch, XHR, WebSocket and forms are blocked/);
    assert.deepEqual(seen[0], { key: 'k1', toolUseId: 'toolu_1', args: { html: '<b>x</b>' } });
    assert.deepEqual(replies[2].result, { content: [{ type: 'text', text: 'read back' }], isError: false });
  } finally { child.stdin.end(); server.close(); }
});

test('claude: the tools file is added with --mcp-config, for work and chat alike, and nothing else changes', () => {
  const { claudeArgs } = require('../lib/claude');
  const id = '11111111-2222-3333-4444-555555555555';
  const plain = claudeArgs({ sessionId: id });
  const work = claudeArgs({ sessionId: id, mcpConfig: 'C:\\d\\mcp\\a.json' });
  assert.deepEqual(work.filter((arg) => !plain.includes(arg)), ['--mcp-config', 'C:\\d\\mcp\\a.json']);
  assert.ok(claudeArgs({ sessionId: id, lean: true, promptFile: 'p.md', mcpConfig: 'm.json' }).includes('--strict-mcp-config'));
  assert.ok(claudeArgs({ sessionId: id, lean: true, promptFile: 'p.md', mcpConfig: 'm.json' }).includes('m.json'));
  ['--bare', '--model', '--dangerously-skip-permissions', '--allowedTools'].forEach((flag) => assert.equal(work.includes(flag), false));
});

test('app: each claude process gets its own tools file and key; a call renders through the page and the frame is served sandboxed', async () => {
  const http = require('http');
  const { create } = require('../app');
  const procs = [];
  const spawnClaude = (opts) => { const proc = { pid: 1, opts, sent: [], send: (t) => proc.sent.push(t), interrupt() {}, close() {}, control: () => 'c', respond() {}, refuse() {} }; procs.push(proc); return proc; };
  const dataDir = tempDir('flaude-html-');
  const app = create({ dataDir, port: 1, spawnClaude, checkClaude: async () => 'ok', detectModels: async () => ({ names: [], ask: async () => '' }),
    sessions: { list: async () => [], load: async () => null }, scout: async () => '' });
  await app.ready;
  const server = http.createServer(app.handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (url, body, headers = {}) => {
    const res = await fetch(base + url, body === undefined ? { headers } : { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
    return { status: res.status, headers: res.headers, text: await res.text() };
  };
  const events = http.get(`${base}/events`);
  try {
    const conv = JSON.parse((await call('/api/new', { work: true })).text).id;
    await call('/api/send', { conv, text: '畫一張卡片' });
    await new Promise((r) => setTimeout(r, 30));
    const how = procs[0].opts;
    assert.equal(how.conv, conv);
    const tools = JSON.parse(fs.readFileSync(how.mcpConfig, 'utf8')).mcpServers.flaude;
    assert.equal(tools.env.FLAUDE_TOOL_URL, 'http://127.0.0.1:1/tool/html');
    assert.match(tools.env.FLAUDE_TOOL_KEY, /^[0-9a-f]{64}$/);
    assert.deepEqual(Object.keys(tools).sort(), ['args', 'command', 'env', 'type'], 'nothing an older Claude Code would not know');
    assert.equal(fs.statSync(path.dirname(how.mcpConfig)).isDirectory(), true);
    how.onRow({ type: 'assistant', message: { id: 'm1', content: [{ type: 'tool_use', id: 'toolu_9', name: 'mcp__flaude__Html', input: { html: '<b>x</b>' } }] } });
    assert.equal((await call('/tool/html', { key: 'f'.repeat(64), args: { html: 'x' } })).status, 403);
    const going = call('/tool/html', { key: tools.env.FLAUDE_TOOL_KEY, toolUseId: 'toolu_9', args: { html: '<b>x</b>', title: 'card', wait_ms: 0 } });
    let item;
    for (let i = 0; i < 100 && !item; i += 1) {
      await new Promise((r) => setTimeout(r, 20));
      item = JSON.parse((await call('/api/state')).text).items[conv].find((it) => it.toolId === 'toolu_9' && it.html);
    }
    assert.deepEqual([item.html.title, item.html.height], ['card', 480]);
    const frame = await call(`/html/${item.html.id}`);
    assert.equal(frame.status, 200);
    assert.match(frame.headers.get('content-security-policy'), /^sandbox allow-scripts;/);
    assert.equal(frame.headers.get('cross-origin-resource-policy'), 'same-origin');
    assert.match(frame.text, /^<!DOCTYPE html><html><head><meta charset="utf-8"><script>\(function harness/);
    assert.equal((await call(`/html/${item.html.id}`, {})).status, 404, 'GET only');
    assert.equal((await call('/api/html/report', { id: item.html.id, report: {} }, { Origin: 'null' })).status, 403, 'a frame cannot report for itself');
    assert.equal((await call('/api/html/report', { id: item.html.id, report: { frame: { width: 640, height: 480 } } })).status, 200);
    const answered = JSON.parse((await going).text);
    assert.match(answered.content[0].text, /at 640×480/);
    how.onExit(0, '');
    assert.equal(fs.existsSync(how.mcpConfig), false, 'the tools file goes with the process');
  } finally { events.destroy(); app.close(); server.close(); }
});

test('asks: Html asks with what it will render, and "always" is kept to this conversation, never written to the project', () => {
  const { askFields, answerFor } = require('../lib/asks');
  const op = { requestId: 'r1', tool: 'mcp__flaude__Html', input: { html: '<div>card</div>', title: 'pricing', width: 640, height: 400 },
    suggestions: [{ type: 'addRules', rules: [{ toolName: 'mcp__flaude__Html' }], behavior: 'allow', destination: 'localSettings' }] };
  const fields = askFields(op);
  assert.equal(fields.summary, '在瀏覽器裡畫「pricing」 640×400 · 15 字的 HTML');
  assert.equal(fields.detail, '<div>card</div>');
  assert.equal(fields.always, '這場對話裡不用再問');
  const kept = answerFor(op, { choice: 'always' }).response.updatedPermissions;
  assert.deepEqual(kept, [{ type: 'addRules', rules: [{ toolName: 'mcp__flaude__Html' }], behavior: 'allow', destination: 'session' }]);
  assert.equal(askFields({ ...op, input: { html: 'x' } }).summary, '在瀏覽器裡畫 格子寬×480 · 1 字的 HTML');
});

test('rows and asks: an Html line reads as its title, never as the markup; the yes-for-now says how far it reaches', () => {
  const { interpretRow } = require('../lib/rows');
  const readRow = (r) => interpretRow(r).filter((op) => op.op === 'tool');
  const { answerFor } = require('../lib/asks');
  const row = (input) => ({ type: 'assistant', message: { id: 'm', content: [{ type: 'tool_use', id: 't', name: 'mcp__flaude__Html', input }] } });
  assert.equal(readRow(row({ html: '<div id="box">hi</div>', title: 'blue box' }))[0].summary, 'blue box');
  assert.equal(readRow(row({ html: '<div id="box">hi</div>' }))[0].summary, 'HTML');
  const op = { requestId: 'r', tool: 'mcp__flaude__Html', input: { html: 'x' }, suggestions: [{ type: 'addRules', rules: [], behavior: 'allow', destination: 'localSettings' }] };
  assert.equal(answerFor(op, { choice: 'always' }).said, '允許，這場對話裡不用再問');
});

test('viewports: up to four widths besides the main one, each laid out and reported; a width that never reports is said, not fatal', async () => {
  assert.deepEqual(checkCall({ html: 'x' }).value.viewports, []);
  assert.deepEqual(checkCall({ html: 'x', viewports: [390, 1280, 390, 'x', 5000, 100, 768, 1024] }).value.viewports, [390, 1280, 2000, 200]);
  const t = toolFor();
  const key = t.tool.issue('c-1');
  const going = t.tool.call({ key, toolUseId: 'tu', args: { html: '<b>x</b>', width: 1000, viewports: [390], wait_ms: 10 } });
  const job = t.events.find((e) => e.type === 'html').data;
  assert.deepEqual(job.viewports, [390]);
  const phone = { ...require('./fixtures/causes/nowrap.json'), frame: { width: 390, height: 480 }, doc: { width: 412, height: 480 } };
  assert.equal(t.tool.report(job.id, phone, '', { width: 390, main: false }), true);
  assert.equal(t.tool.report(job.id, phone, '', { width: 390, main: false }), false, 'each width once');
  assert.equal(t.tool.report(job.id, { ...REPORT, problems: [] }, '', { width: 1000, main: true }), true);
  const text = (await going).result.content[0].text;
  assert.match(text, /Layout problems: none found[\s\S]*At 390 px wide \(the document is 412×480\):\n {2}Layout problems \(2\):\n {2}- Wider than its container: span\.tag/);
  const late = t.tool.call({ key, toolUseId: 'tu2', args: { html: 'x', viewports: [390], wait_ms: 1 } });
  const second = t.events.filter((e) => e.type === 'html')[1].data;
  t.tool.report(second.id, REPORT, '', { width: 800, main: true });
  const answered = await late;
  assert.equal(answered.result.isError, false);
  assert.match(answered.result.content[0].text, /At 390 px wide: that frame did not report back\./);
});

test('viewports: a width the main frame already has is not laid out or said twice', () => {
  const twice = readBack({ title: '', report: checkReport({ ...REPORT, frame: { width: 390, height: 480 } }),
    others: [{ width: 390, report: checkReport(REPORT) }, { width: 1280, report: checkReport({ ...REPORT, problems: [] }) }] });
  assert.equal((twice.match(/At 390 px wide/g) || []).length, 0);
  assert.match(twice, /At 1280 px wide/);
  assert.deepEqual(checkCall({ html: 'x', width: 390, viewports: [390, 1280] }).value.viewports, [1280]);
});
