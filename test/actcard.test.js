/**
 * The card of an action run from the tile's line (public/actcard.js), the offer to keep a repeated change, and
 * the tool line of Claude's own Act and Keep.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const card = require('../public/actcard.js');
const { actionOf, KEYS } = require('../public/keys.js');
const { interpretRow } = require('../lib/rows');
const md = require('../public/md.js');

function loadView() {
  global.self = { FlaudeMd: md, FlaudeAsking: require('../public/asking.js'), FlaudeDiff: require('../public/diff.js'), FlaudeAgents: require('../public/agents.js'), FlaudeOffer: require('../public/offer.js'), FlaudeHtml: require('../public/htmlframe.js'), FlaudeTestBar: require('../public/testbar.js'), FlaudeToolOut: require('../public/toolout.js'), FlaudeLive: require('../public/live.js'), FlaudeStamp: require('../public/stamp.js'), FlaudeActCard: card };
  delete require.cache[require.resolve('../public/view.js')];
  require('../public/view.js');
  const view = global.self.FlaudeView;
  delete global.self;
  return view;
}

const RAN = { id: 'i7', kind: 'act', said: '把主色換成<紅色>', act: { name: 'css-color', says: '換一個顏色：指定 CSS 變數', file: '/data/actions/css-color/run.js' }, params: { from: '--accent', color: 'red' },
  project: 'tea-house', changed: [{ path: 'style.css', status: 'M', added: 1, removed: 1 }, { path: 'new.css', status: 'A', added: 3, removed: 0 }], files: 2 };

test('action card: the sentence, what was run, the files, 0 token, and the key that takes it back', () => {
  const view = loadView();
  const drawn = view.describe(RAN);
  assert.equal(drawn.className, 'msg act');
  assert.match(drawn.html, /<div class="ac-said">把主色換成&lt;紅色&gt;<\/div>/, 'what the person typed, escaped');
  assert.match(drawn.html, /<span class="tn">動作<\/span><span class="ts fl" data-path="\/data\/actions\/css-color\/run\.js" title="換一個顏色：指定 CSS 變數">套了 換一個顏色<\/span>/, 'in a few words; the whole of it on hover');
  assert.match(drawn.html, /from = --accent · color = red/);
  assert.match(drawn.html, /<li>style\.css \+1 −1<\/li><li>new\.css（新的） \+3 −0<\/li>/);
  assert.match(drawn.html, /<span class="ac-zero">0 token<\/span>/);
  assert.match(drawn.html, /data-undo="i7"><b>Ctrl\+Z<\/b> 還原/);
  const many = card.html({ ...RAN, changed: Array.from({ length: 6 }, (unused, n) => ({ path: `p${n}.html`, status: 'M', added: 1, removed: 1 })), files: 9 });
  assert.match(many, /還有 3 個/);
  const gone = view.describe({ ...RAN, undone: true, left: ['new.css'] });
  assert.equal(gone.className, 'msg act undone');
  assert.match(gone.html, /已還原/);
  assert.match(gone.html, /這些後來又改過，沒有動：new\.css/);
  assert.doesNotMatch(gone.html, /data-undo|0 token/);
});

test('action card: the offer to keep a change made by hand again is one quiet line with one key', () => {
  const view = loadView();
  const drawn = view.describe({ id: 'i9', kind: 'act', offer: true, said: '把主色改成藍色', times: 2 });
  assert.equal(drawn.className, 'msg act keepit');
  assert.match(drawn.html, /這件事動手做過 2 次了。<button type="button" class="ac-key" data-keep="i9"><b>Enter<\/b> 留成動作<\/button>/);
  assert.equal(card.keepSentence('把主色改成藍色'), '把「把主色改成藍色」這件事記成動作：照剛才動手改的那一次寫成有空格的 run.js，用 Keep 存起來。');
});

test('action card: which line is offered to the actions, which run Ctrl+Z takes back, which offer Enter accepts', () => {
  const work = { mode: 'idle', queued: 0, chat: false };
  assert.equal(card.mayAct('把主色換成紅色', work), true);
  assert.equal(card.mayAct('把主色換成紅色', { ...work, chat: true }), false, 'a chat tile has no project');
  assert.equal(card.mayAct('把主色換成紅色', { ...work, mode: 'working' }), false, 'a turn is running');
  assert.equal(card.mayAct('把主色換成紅色', { ...work, queued: 1 }), false);
  assert.equal(card.mayAct('!git status', work), false);
  assert.equal(card.mayAct('/clear', work), false);
  assert.equal(card.mayAct('一行\n兩行', work), false);
  assert.equal(card.mayAct('   ', work), false);
  assert.equal(card.mayAct('把主色換成紅色', null), false);
  const user = { id: 'u1', kind: 'user', text: 'x' };
  assert.equal(card.undoable([user, RAN]).id, 'i7');
  assert.equal(card.undoable([user, { ...RAN, undone: true }]), null);
  assert.equal(card.undoable([RAN, user]), null, 'something was said since: Ctrl+Z is not for an old run');
  assert.equal(card.undoable([user, { id: 'o', kind: 'act', offer: true }]), null);
  assert.equal(card.standingOffer([user, { id: 'o', kind: 'act', offer: true, said: 'x' }]).id, 'o');
  assert.equal(card.standingOffer([{ id: 'o', kind: 'act', offer: true }, user]), null, 'only while it is the last thing in the thread');
});

/** A tile's line and its buttons, as far as the card needs them. */
function tileOf({ summary, items, answers = {} }) {
  const posts = [];
  const notices = [];
  const input = { value: '', focus: () => {} };
  let click = null;
  const el = { addEventListener: (type, fn) => { click = fn; } };
  const post = async (url, body) => { posts.push([url, body]); const made = answers[url]; if (made instanceof Error) throw made; return made || {}; };
  const acts = card.create({ el, input, id: 'c-1', post, onNotice: (text) => notices.push(text), summary: () => summary, items: () => items });
  const press = (dataset) => click({ target: { closest: () => ({ dataset }) } });
  return { acts, posts, notices, input, press };
}
const idle = () => new Promise((resolve) => { setImmediate(resolve); });

test('action card: Enter asks Flaude first, with the person\'s own Enter marked; anything but a run is sent to Claude', async () => {
  const ran = tileOf({ summary: { mode: 'idle', queued: 0 }, items: [], answers: { '/api/actions/line': { ran: true, item: 'i7' } } });
  assert.equal(await ran.acts.beforeSend(' 把主色換成紅色 '), true);
  assert.deepEqual(ran.posts, [['/api/actions/line', { id: 'c-1', text: '把主色換成紅色', typed: true }]]);
  const not = tileOf({ summary: { mode: 'idle', queued: 0 }, items: [], answers: { '/api/actions/line': { ran: false, why: 'a question' } } });
  assert.equal(await not.acts.beforeSend('主色為什麼是藍的'), false);
  const down = tileOf({ summary: { mode: 'idle', queued: 0 }, items: [], answers: { '/api/actions/line': new Error('no') } });
  assert.equal(await down.acts.beforeSend('把主色換成紅色'), false, 'a failure to ask is no reason not to send');
  assert.deepEqual(down.notices, [], 'and nothing is said of it');
  // An action that takes a while to run: the line is told so and given back; the answer still counts when it comes.
  let answer = null;
  const slow = tileOf({ summary: { mode: 'idle', queued: 0 }, items: [], answers: {} });
  const waited = [];
  const posted = card.create({ el: { addEventListener() {} }, input: {}, id: 'c-1', post: () => new Promise((resolve) => { answer = resolve; }), onNotice: (text) => slow.notices.push(text), summary: () => ({ mode: 'idle', queued: 0 }), items: () => [] })
    .beforeSend('把主色換成紅色', () => waited.push('free'));
  await new Promise((resolve) => { setTimeout(resolve, 400); });
  assert.deepEqual(waited, ['free']);
  assert.deepEqual(slow.notices, ['這是做過的動作，直接做，不經過 Claude…']);
  answer({ ran: true });
  assert.equal(await posted, true);
  const busy = tileOf({ summary: { mode: 'working', queued: 0 }, items: [] });
  assert.equal(await busy.acts.beforeSend('把主色換成紅色'), false);
  assert.deepEqual(busy.posts, [], 'a tile at work is not even asked');
});

test('action card: Ctrl+Z in an empty line takes the latest run back; with text in the line it is left to the line', async () => {
  const user = { id: 'u1', kind: 'user', text: 'x' };
  const tile = tileOf({ summary: { mode: 'idle' }, items: [user, RAN] });
  const key = { ctrlKey: true, code: 'KeyZ' };
  tile.input.value = 'typing';
  assert.equal(tile.acts.onKey(key), false);
  tile.input.value = '';
  assert.equal(tile.acts.onKey({ code: 'KeyZ' }), false);
  assert.equal(tile.acts.onKey({ ...key, shiftKey: true }), false);
  assert.equal(tile.acts.onKey(key), true);
  assert.equal(tile.acts.onKey(key), true, 'held, but asked once: the first is still on its way');
  await idle();
  assert.deepEqual(tile.posts, [['/api/actions/undo', { id: 'c-1', item: 'i7', typed: true }]]);
  tile.press({ undo: 'i7' });
  await idle();
  assert.equal(tile.posts.length, 2, 'the card\'s button does the same');
  const none = tileOf({ summary: { mode: 'idle' }, items: [RAN, user] });
  assert.equal(none.acts.onKey(key), false);
  const refused = tileOf({ summary: { mode: 'idle' }, items: [user, RAN], answers: { '/api/actions/undo': new Error('那些檔案後來又被改過，沒有動它們') } });
  refused.acts.onKey(key);
  await idle();
  assert.deepEqual(refused.notices, ['那些檔案後來又被改過，沒有動它們']);
});

test('action card: Enter on an empty line under an offer sends the request to keep it to this tile\'s Claude', async () => {
  const offer = { id: 'o1', kind: 'act', offer: true, said: '把主色改成藍色', times: 2 };
  const tile = tileOf({ summary: { mode: 'idle' }, items: [{ id: 'u1', kind: 'user', text: 'x' }, offer] });
  assert.equal(tile.acts.acceptOffer(), true);
  assert.equal(tile.acts.acceptOffer(), false, 'once');
  await idle();
  assert.deepEqual(tile.posts, [['/api/send', { conv: 'c-1', text: card.keepSentence('把主色改成藍色') }]]);
  assert.equal(tileOf({ summary: { mode: 'idle' }, items: [offer, { id: 'u2', kind: 'user', text: 'y' }] }).acts.acceptOffer(), false);
});

test('keys: Alt+N is no longer a key of the page, and the key sheet says what Enter and Ctrl+Z do with an action', () => {
  assert.equal(actionOf({ altKey: true, code: 'KeyN', preventDefault() {} }), null);
  const rows = KEYS;
  assert.ok(!rows.some((row) => row.keys === 'Alt+N' && /動作/.test(row.does)));
  assert.ok(rows.some((row) => row.keys === 'Enter' && /不經過 Claude/.test(row.does)));
  assert.ok(rows.some((row) => row.keys === 'Ctrl+Z' && /還原/.test(row.does)));
});

test('action tool line: it says 套了 or 記成動作 with the person\'s line, and its words open run.js', () => {
  const view = loadView();
  const run = 'C:\\data\\actions\\accent\\run.js';
  const acted = view.describe({ id: 't1', kind: 'tool', name: 'mcp__flaude__Act', summary: 'accent', detail: '{}', result: 'Applied', html: { act: { name: 'accent', says: '把主色換成<另一個>顏色', file: run } } }).html;
  assert.match(acted, /<span class="tn k-other">動作<\/span><span class="ts fl" data-path="C:\\data\\actions\\accent\\run\.js"[^>]*>套了 把主色換成&lt;另一個&gt;顏色<\/span>/);
  const kept = view.describe({ id: 't2', kind: 'tool', name: 'mcp__flaude__Keep', summary: 'x', detail: '{}', result: 'Kept', html: { act: { name: 'accent', says: '把主色換成另一個顏色', file: run, kept: true } } }).html;
  assert.match(kept, />記成動作：把主色換成另一個顏色<\/span>/);
  assert.doesNotMatch(kept, /hbox|hframe/, 'no frame under it: it is not an Html render');
  const refused = view.describe({ id: 't3', kind: 'tool', name: 'mcp__flaude__Keep', summary: '把主色換成另一個顏色', detail: '{}', result: 'Not kept.', isError: true }).html;
  assert.doesNotMatch(refused, /記成動作/, 'a keep that was turned away does not read as kept');
  assert.match(refused, /class="tool bad"/);
  assert.match(refused, /<span class="tn k-other">動作<\/span>/, 'named as the page names it, not by its MCP name');
  assert.match(view.describe({ id: 't4', kind: 'tool', name: 'mcp__flaude__Html', summary: 'HTML', detail: '{}' }).html, /<span class="tn k-other">mcp__flaude__Html<\/span>/, 'the other tools keep their names');
});

test('action tool line: before Flaude has answered, the line already says which action', () => {
  const row = (name, input) => ({ type: 'assistant', message: { id: 'm1', content: [{ type: 'tool_use', id: 't1', name, input }] } });
  const summary = (name, input) => interpretRow(row(name, input)).find((one) => one.op === 'tool').summary;
  assert.equal(summary('mcp__flaude__Act', { name: 'css-color', params: { color: 'red' } }), 'css-color');
  assert.equal(summary('mcp__flaude__Keep', { name: 'accent', says: '把主色換成另一個顏色', run: 'module.exports = 1' }), '把主色換成另一個顏色');
  assert.equal(summary('mcp__flaude__Actions', {}), '找動作');
  assert.equal(summary('mcp__flaude__Actions', { query: 'colour' }), '找動作：colour');
});
