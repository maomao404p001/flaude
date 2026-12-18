/**
 * 回報問題: the scrub, the new-issue address and its length fallback, the draft with and without Claude, and
 * that Flaude itself sends nothing anywhere (the only request on the way is the chat Claude's one turn).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const Face = require('../public/reportface.js');
const { draftReport, askOnce, logErrors } = require('../lib/report');
const { create } = require('../app');
const { tempDir } = require('./fixtures/tmp');

const WHO = { home: 'C:\\Users\\mei', user: 'mei', projects: ['shopfront', 'garden-notes', 'ab'] };

test('report: the scrub takes out the home folder, the user name, project names, paths and anything like a token', () => {
  const text = [
    'Error: ENOENT C:\\Users\\mei\\code\\shopfront\\index.js',
    'at /home/mei/garden-notes/a.js and C:/Users/mei/x',
    'mei opened shopfront, then garden-notes; a tab and ab stayed',
    'token sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123 and ghp_abcdefghijklmnopqrstuvwxyz012345',
    'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N',
    'Bearer abcdef123456 and password=hunter22',
    'D:\\work\\private-thing\\file.txt and \\\\server\\share\\x',
  ].join('\n');
  const out = Face.scrub(text, WHO);
  ['mei', 'shopfront', 'garden-notes', 'sk-ant', 'ghp_', 'eyJ', 'abcdef123456', 'hunter22', 'private-thing', 'server\\share']
    .forEach((gone) => assert.ok(!out.toLowerCase().includes(gone.toLowerCase()), `${gone} is still in:\n${out}`));
  assert.match(out, /~/, 'the home folder becomes ~');
  assert.match(out, /a tab and ab stayed/, 'short words are not taken for project names');
  assert.match(out, /Error: ENOENT/, 'what the error was is kept');
});

test('report: the scrub keeps ordinary words, Chinese included', () => {
  const said = '按 Alt+R 之後畫面一直轉，等了一分鐘';
  assert.equal(Face.scrub(said, WHO), said);
});

test('report: the new-issue address carries the draft, and past the length GitHub takes, only the title', () => {
  const issues = 'https://github.com/example/flaude/issues';
  const short = Face.issueUrl(issues, { title: '畫面不動了', body: 'a & b = c' });
  assert.equal(short.copy, false);
  assert.ok(short.url.startsWith(`${issues}/new?title=`));
  const back = new URL(short.url);
  assert.deepEqual([back.searchParams.get('title'), back.searchParams.get('body')], ['畫面不動了', 'a & b = c']);
  const long = Face.issueUrl(issues, { title: 'long', body: '字'.repeat(3000) });
  assert.equal(long.copy, true);
  assert.equal(new URL(long.url).searchParams.get('body'), null, 'the body goes by the clipboard');
  assert.ok(long.url.length <= Face.URL_MAX);
});

test('report: without Claude the draft is his sentence and the facts as they are', async () => {
  const facts = { commit: 'abc1234', date: '2026-12-15', install: 'npx', os: 'Windows_NT 10', node: 'v22.1.0', claude: '2.1.346', browser: 'Edge 142', lastError: '', log: [] };
  const made = await draftReport({ sentence: '按了送出沒反應，C:\\Users\\mei\\shopfront 那個', facts, who: WHO, ask: null });
  assert.equal(made.by, 'plain');
  assert.match(made.body, /> 按了送出沒反應/);
  assert.match(made.body, /- Installed as: npx/);
  assert.match(made.body, /- Last error shown: none/);
  assert.ok(!made.body.includes('mei') && !made.body.includes('shopfront') && !made.title.includes('shopfront'));
});

test('report: Claude writes the words, Flaude adds the facts; a failed Claude falls back to the plain draft', async () => {
  const facts = { commit: 'abc1234', install: 'npx', log: ['Error: listen EADDRINUSE'] };
  let asked = '';
  const written = await draftReport({ sentence: '開不起來', facts, who: WHO,
    ask: async (prompt) => { asked = prompt; return 'Flaude does not start\n\n### What happened\n\nIt does not open.\n\n> 開不起來'; } });
  assert.equal(written.by, 'claude');
  assert.equal(written.title, 'Flaude does not start');
  assert.match(written.body, /### Facts \(written by Flaude\)[\s\S]*EADDRINUSE/);
  assert.match(asked, /開不起來/);
  assert.ok(!/abc1234|EADDRINUSE/.test(asked), 'Claude is not given the facts: they are not its to write');
  const failed = await draftReport({ sentence: '開不起來', facts, who: WHO, ask: async () => { throw new Error('out of quota'); } });
  assert.equal(failed.by, 'plain');
});

test('report: one turn of the lean Claude, closed after its answer', async () => {
  let opened = null;
  let closed = false;
  const start = (opts) => {
    opened = opts;
    return { send: () => setTimeout(() => { opts.onRow({ type: 'assistant', message: { content: [{ type: 'text', text: 'T\n\nB' }] } }); opts.onRow({ type: 'result', result: 'T\n\nB' }); }, 5),
      close: () => { closed = true; } };
  };
  assert.equal(await askOnce({ start, cwd: os.tmpdir(), prompt: 'p' }), 'T\n\nB');
  assert.deepEqual([opened.lean, closed], [true, true]);
});

test('report: only the error lines of flaude.log, the last few', () => {
  const dir = tempDir('flaude-rep-');
  fs.writeFileSync(path.join(dir, 'flaude.log'), ['started', 'Error: one', 'fine', 'TypeError: two', 'listening'].join('\n'));
  assert.deepEqual(logErrors(dir), ['Error: one', 'TypeError: two']);
  assert.deepEqual(logErrors(path.join(dir, 'none')), []);
});

test('report: the route drafts without a word sent anywhere by Flaude itself', async () => {
  const outbound = [];
  const realFetch = global.fetch;
  const realRequest = http.request;
  const realGet = http.get;
  const https = require('https');
  const realHttps = https.request;
  const asks = [];
  const app = create({ dataDir: tempDir('flaude-rep-'), spawnClaude: () => ({ send() {}, close() {}, interrupt() {} }),
    checkClaude: async () => 'ok', projects: { list: async () => [{ name: 'shopfront', cwd: 'C:\\x\\shopfront' }, { name: 'Flaude', cwd: 'C:\\x\\Flaude' }] }, detectModels: async () => ({ names: [], ask: async () => '' }), sessions: { list: async () => [], load: async () => null }, scout: async () => '',
    reportAsk: async (prompt) => { asks.push(prompt); return 'Send does nothing\n\n### What happened\n\n> 送出沒反應'; }, reportVersion: async () => '2.1.346 (Claude Code)' });
  await app.ready;
  const server = http.createServer(app.handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = (body) => realFetch(`${base}/api/report/draft`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then((res) => res.json().then((json) => ({ status: res.status, json })));
  try {
    global.fetch = (...args) => { outbound.push(String(args[0])); return realFetch(...args); };
    http.request = (...args) => { outbound.push('http'); return realRequest(...args); };
    http.get = (...args) => { outbound.push('http'); return realGet(...args); };
    https.request = (...args) => { outbound.push('https'); return realHttps(...args); };
    const made = await post({ sentence: '送出沒反應，在 shopfront 裡', browser: 'Mozilla/5.0 Chrome/142.0.0.0 Edg/142.0', lastError: '連不到 Flaude' });
    assert.equal(made.status, 200);
    assert.equal(made.json.by, 'claude');
    assert.match(made.json.body, /- Browser: Edge 142/);
    assert.match(made.json.body, /- Last error shown: 連不到 Flaude/);
    assert.match(made.json.body, /- Claude Code: 2\.1\.346/);
    assert.match(made.json.issues, /\/issues$/);
    assert.equal(asks.length, 1);
    assert.ok(!asks[0].includes('shopfront'), 'a project name never reaches Claude either');
    assert.equal((await post({ sentence: '' })).status, 400);
    assert.deepEqual(outbound, [], 'Flaude made no request of its own');
  } finally {
    global.fetch = realFetch; http.request = realRequest; http.get = realGet; https.request = realHttps;
    app.close(); server.close();
  }
});
