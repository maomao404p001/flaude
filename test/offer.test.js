/**
 * 帶去做事 as a button: a chat's Claude ends an answer with one fixed line naming the project, the page shows
 * it as a button, and a click or Alt+G carries the conclusion there through the hand-off that already exists.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { offerOf, carryPlan, offerHtml, liveOffer } = require('../public/offer.js');
const { projectNamed, chatPromptText } = require('../lib/chatprompt');
const { create } = require('../app');
const { tempDir } = require('./fixtures/tmp');

test('offer: only the answer\'s last line, in the fixed form, is an offer; the rest of the answer is shown as it was', () => {
  const said = '結論：要改 Flaude 的 CSS，這裡改不了。\n\n帶去做事：flaude';
  assert.deepEqual(offerOf(said), { name: 'flaude', body: '結論：要改 Flaude 的 CSS，這裡改不了。' });
  assert.deepEqual(offerOf('要動手了。\n帶去做事:  `webshop`  \n'), { name: 'webshop', body: '要動手了。' }, 'either colon, a name in backticks');
  assert.deepEqual(offerOf('要動手了。\n帶去做事：'), { name: '', body: '要動手了。' }, 'no project fits: an offer without a name');
  assert.equal(offerOf('帶去做事：webshop\n然後再說。'), null, 'not the last line: prose');
  assert.equal(offerOf('按 Alt+G 帶去做事：選 webshop'), null, 'a sentence that mentions it is prose');
  assert.equal(offerOf('```\n帶去做事：webshop'), null, 'inside an unclosed code block it is code');
  assert.equal(offerOf('帶去做事：a b; rm -rf /'), null, 'a name is one folder name, nothing else');
  assert.equal(offerOf('帶去做事：..'), null);
  assert.equal(offerOf(''), null);
});

test('offer: the button says where it goes and its key; a name not known on this machine becomes the plain picker', () => {
  assert.match(offerHtml({ name: 'webshop' }, true), /帶去 webshop 做事/);
  assert.match(offerHtml({ name: 'webshop' }, true), /Alt\+G/);
  assert.match(offerHtml({ name: '' }, true), /帶去做事/);
  assert.doesNotMatch(offerHtml({ name: '' }, true), /帶去  做事/);
  assert.match(offerHtml({ name: 'webshop' }, true), /data-name="webshop"/);
  assert.match(offerHtml({ name: '<x>' }, true), /&lt;x&gt;/);
});

test('offer: beside it, always, 開新的 with its own key; no guess marking, nothing to swap', () => {
  const html = offerHtml({ name: 'webshop' }, true);
  assert.match(html, /<button type="button" class="offer live"[^>]*>.*帶去 webshop 做事.*<\/button><button type="button" class="offer new live"[^>]*><span class="ow">開新的<\/span><kbd>Alt\+Shift\+G<\/kbd><\/button>/);
  assert.match(offerHtml({ name: '' }, true), /class="offer new live"/, 'also when no project was named');
  assert.match(offerHtml({ name: 'webshop' }, false), /class="offer new" disabled/, 'spent with the other');
  assert.doesNotMatch(html, /換一個|猜/);
});

test('offer: the name of a new project is checked on the page as the server does, and the path shown is the parent and the name', () => {
  const { newPath } = require('../public/offer.js');
  assert.deepEqual(newPath('C:\\code', '\\', ' shop2 '), { ok: true, path: 'C:\\code\\shop2', name: 'shop2' });
  assert.deepEqual(newPath('/home/a/code/', '/', 'x'), { ok: true, path: '/home/a/code/x', name: 'x' });
  assert.equal(newPath('C:\\code', '\\', 'a/b').ok, false);
  assert.equal(newPath('C:\\code', '\\', '..').ok, false);
  assert.equal(newPath('', '\\', 'x').ok, false);
});

test('offer: Alt+G goes straight to the project only while the chat\'s latest answer offers a known one', () => {
  const chat = { chat: true, turns: 3 };
  assert.deepEqual(carryPlan(chat, { name: 'webshop' }, ['webshop', 'blog']), { kind: 'project', name: 'webshop' });
  assert.deepEqual(carryPlan(chat, { name: 'nowhere' }, ['webshop']), { kind: 'pick' }, 'a name not on the list: the picker');
  assert.deepEqual(carryPlan(chat, { name: '' }, ['webshop']), { kind: 'pick' });
  assert.deepEqual(carryPlan(chat, null, ['webshop']), { kind: 'pick' }, 'no offer: Alt+G as it was');
  assert.deepEqual(carryPlan({ chat: false, turns: 3 }, { name: 'webshop' }, ['webshop']), { kind: 'talk' }, 'from work it goes the other way, as before');
  assert.deepEqual(carryPlan({ chat: true, turns: 0 }, null, []), { kind: 'none' });
});

test('offer: only a chat\'s own latest answer, at rest, has a live offer; once anything follows it, it is spent', () => {
  const said = { id: 'a', kind: 'text', text: '改 CSS 要在專案裡。\n帶去做事：flaude' };
  const chat = { chat: true, mode: 'idle' };
  assert.deepEqual(liveOffer([{ id: 'u', kind: 'user', text: '改字' }, said], chat), { id: 'a', name: 'flaude', body: '改 CSS 要在專案裡。' });
  assert.equal(liveOffer([said, { id: 'l', kind: 'line', text: '已帶到 flaude 做事' }], chat), null, 'carried already');
  assert.equal(liveOffer([said, { id: 'u', kind: 'user', text: '再說' }], chat), null, 'the talk went on');
  assert.equal(liveOffer([said], { chat: false, mode: 'idle' }), null, 'a work tile has no such button');
  assert.equal(liveOffer([said], { chat: true, mode: 'chat' }), null, 'not while it is still writing');
  assert.equal(liveOffer([{ id: 'b', kind: 'text', text: '沒有要做的事。' }], chat), null);
});

const ROWS = [{ cwd: 'C:\\code\\webshop', name: 'webshop', at: 5 }, { cwd: 'C:\\code\\Blog', name: 'Blog', at: 4 }, { cwd: 'C:\\Users\\me', name: 'me', at: 0, home: true }];

test('offer: the server takes a name only from its own project list; never a path, never the home folder', () => {
  assert.equal(projectNamed(ROWS, 'webshop'), 'C:\\code\\webshop');
  assert.equal(projectNamed(ROWS, 'blog'), 'C:\\code\\Blog', 'as a person would type it');
  assert.equal(projectNamed(ROWS, 'me'), '', 'the home folder is not a project');
  assert.equal(projectNamed(ROWS, 'C:\\code\\webshop'), '');
  assert.equal(projectNamed(ROWS, '../webshop'), '');
  assert.equal(projectNamed(ROWS, 'nowhere'), '');
});

test('offer: the chat is told the fixed line and the names of the projects, names only', () => {
  const text = chatPromptText('BASE', ROWS);
  assert.ok(text.startsWith('BASE'));
  assert.match(text, /webshop, Blog/);
  assert.doesNotMatch(text, /C:\\\\code/, 'no paths');
  assert.doesNotMatch(text, /\bme\b/, 'not the home folder');
  assert.equal(chatPromptText('BASE', []), 'BASE', 'nothing to name: as it was');
});

test('offer: POST /api/handoff with a project name opens work there; a name not on the list is refused', async () => {
  const procs = [];
  const spawnClaude = (opts) => { const proc = { pid: 1, opts, sent: [], send: (text) => proc.sent.push(text), interrupt() {}, close() {}, control: () => 'c', respond() {}, refuse() {} }; procs.push(proc); return proc; };
  const dir = tempDir('flaude-offer-');
  const shop = tempDir('webshop-');
  const app = create({ dataDir: dir, spawnClaude, checkClaude: async () => 'ok', detectModels: async () => ({ names: [], ask: async () => '' }),
    sessions: { list: async () => [], load: async () => null }, scout: async () => '', handoffTimeoutMs: 2000,
    projects: { list: async () => [{ cwd: shop, name: 'webshop', at: 1 }] } });
  await app.ready;
  const server = http.createServer(app.handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const call = async (url, body) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}${url}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return { status: res.status, body: await res.json() };
  };
  try {
    const chat = (await call('/api/new', {})).body.id;
    assert.equal((await call('/api/handoff', { id: chat, project: 'nowhere' })).status, 409);
    assert.equal((await call('/api/handoff', { id: chat, project: 'C:\\Windows' })).status, 409);
    await call('/api/send', { conv: chat, text: '首頁要不要加快取' });
    await new Promise((resolve) => setTimeout(resolve, 20));
    const proc = procs[0];
    const reply = (text) => {
      proc.opts.onRow({ type: 'system', subtype: 'init', session_id: '11111111-2222-3333-4444-555555555555' });
      proc.opts.onRow({ type: 'assistant', message: { id: `m${text.length}`, content: [{ type: 'text', text }], usage: { input_tokens: 10 } } });
      proc.opts.onRow({ type: 'result', is_error: false, result: text });
    };
    reply('要，放在反向代理那一層。\n\n帶去做事：webshop');
    const going = call('/api/handoff', { id: chat, project: 'webshop' });
    await new Promise((resolve) => setTimeout(resolve, 30));
    reply('要做什麼：幫首頁加上六十秒的快取。已經決定：放在反向代理那一層。');
    const made = await going;
    assert.equal(made.status, 200);
    assert.equal(procs[1].opts.cwd, shop, 'work opens in the folder the name stands for');
  } finally { app.close(); server.close(); }
});

test('offer: in the thread the line is a button, not words; the answer above it is drawn as it was', () => {
  global.self = { FlaudeMd: require('../public/md.js'), FlaudeAsking: require('../public/asking.js'), FlaudeDiff: require('../public/diff.js'), FlaudeAgents: require('../public/agents.js'), FlaudeOffer: require('../public/offer.js'), FlaudeHtml: require('../public/htmlframe.js'), FlaudeTestBar: require('../public/testbar.js'), FlaudeToolOut: require('../public/toolout.js'), FlaudeLive: require('../public/live.js'), FlaudeStamp: require('../public/stamp.js') };
  delete require.cache[require.resolve('../public/view.js')];
  require('../public/view.js');
  const { describe } = global.self.FlaudeView;
  const view = describe({ id: 'a', kind: 'text', text: '改 CSS 要在專案裡。\n\n帶去做事：flaude' });
  const html = view.parts.join('');
  assert.match(html, /改 CSS 要在專案裡/);
  assert.match(html, /class="offer" data-name="flaude" disabled/);
  assert.doesNotMatch(html.replace(/<button[\s\S]*<\/button>/, ''), /帶去做事/, 'the line itself is not shown as prose');
  assert.equal(describe({ id: 'b', kind: 'text', text: '沒有要做的事。' }).parts.join('').includes('offer'), false);
});

test('offer: the line is never carried as text, even when the chat ends its hand-off with it', () => {
  const { usable } = require('../lib/handoff');
  const body = '要做什麼：改首頁的 CSS。已經決定：只改 tiles.css。步驟：改顏色，重新整理看。';
  assert.equal(usable(`${body}\n\n帶去做事：flaude`), body);
  assert.equal(usable(`${body}\n帶去做事：`), body);
  assert.equal(usable('帶去做事：flaude'), '', 'nothing left to carry');
});

test('offer: 回報問題 as a button, from one fixed last line, its sentence kept as words', () => {
  const { reportOfferOf, reportOfferHtml } = require('../public/offer.js');
  assert.deepEqual(reportOfferOf('聽起來是 Flaude 本身的問題。\n\n回報問題：按 Alt+R 之後畫面一直轉'), { say: '按 Alt+R 之後畫面一直轉', body: '聽起來是 Flaude 本身的問題。' });
  assert.equal(reportOfferOf('回報問題：x\n之後再說'), null, 'not the last line: prose');
  assert.equal(reportOfferOf('```\n回報問題：x'), null, 'inside an unclosed code block it is code');
  assert.equal(reportOfferOf('帶去做事：webshop'), null);
  const html = reportOfferHtml({ say: '<b>壞了</b>' });
  assert.match(html, /回報這個問題/);
  assert.ok(!html.includes('<b>壞了'), 'the sentence is escaped');
});

test('offer: the chat prompt lets Claude offer a report of Flaude\'s own faults, once a conversation', () => {
  const text = fs.readFileSync(path.join(__dirname, '..', 'lib', 'chat-prompt.md'), 'utf8');
  assert.match(text, /`回報問題：/);
  assert.match(text, /at most once in a conversation/i);
});
