/** The day's sheet as it reads: rows, the typing line's words, the check, what is chosen first. */
const test = require('node:test');
const assert = require('node:assert/strict');
const Face = require('../public/dayface.js');
const { KEY_GROUPS, actionOf } = require('../public/keys.js');
const { BUILT_IN, PRESET } = require('../public/bar.js');

const line = (patch = {}) => ({ id: 'l-1', kind: 'result', text: '拍吧首頁改版上線', state: 'new', rows: [], looks: [], reply: '', done: 0, decision: '', ...patch });
const view = (lines, patch = {}) => ({ today: true, title: '12/13 週日', lines, counts: { done: lines.filter((l) => l.state === 'done').length, total: lines.length },
  blocks: [], check: null, rateLine: '', ...patch });
const conv = (patch = {}) => ({ id: 'c-1', who: 'Claude', where: 'webshop', mode: 'idle', asking: 0, queued: 0, unread: false, lead: '', ...patch });

test('a row says what the line is, where it stands in its holder\'s own first paragraph, its state and who has it', () => {
  const html = Face.rowHtml(line({ state: 'waiting', reply: 'c-1', rows: [conv({ unread: true, lead: '改好了，<還沒>上線。' })], fromWords: '昨天留下的' }), 0, true);
  assert.match(html, /class="row dl st-waiting on"/);
  assert.match(html, /▸/);
  assert.match(html, /改好了，&lt;還沒&gt;上線。/);
  assert.match(html, /等你/);
  assert.match(html, /Claude · webshop/);
  assert.match(html, /昨天留下的/);
  assert.match(Face.rowHtml(line({ state: 'done' }), 0, false), /✓/);
  assert.match(Face.rowHtml(line({ kind: 'decision', state: 'done', decision: '換' }), 0, false), /決定：換/);
  // Two holders: each named with what it is doing.
  const two = Face.rowHtml(line({ state: 'busy', reply: 'c-2', rows: [conv(), conv({ id: 'c-2', where: '聊天', mode: 'chat', lead: '在看' })], looks: [{ who: 'codex', status: 'done', lead: '查到了' }] }), 0, false);
  assert.match(two, /Claude · webshop · 回過了/);
  assert.match(two, /Claude · 聊天 · 在做/);
  assert.match(two, /codex · 查到了/);
  assert.match(two, /class="ru">在看</, 'the conclusion is the one a reply would go to');
});

test('the chosen row reads its holder\'s whole answer, as written; the others keep to their first paragraph', () => {
  const held = line({ state: 'waiting', reply: 'c-1', rows: [conv({ lead: '改好了。', whole: '改好了。\n\n- 改了 **三個** 檔\n- 測試 <全過>' })] });
  const chosen = Face.rowHtml(held, 0, true);
  assert.match(chosen, /class="ru whole"/);
  assert.match(chosen, /class="lb">改了 <strong>三個<\/strong> 檔</);
  assert.match(chosen, /&lt;全過&gt;/);
  const other = Face.rowHtml(held, 0, false);
  assert.match(other, /class="ru">改好了。</);
  assert.doesNotMatch(other, /三個/);
  assert.match(Face.rowHtml(line({ kind: 'decision', decision: '換', reply: 'c-1', rows: [conv({ whole: '選項一…' })] }), 0, true), /class="ru">決定：換</, 'a decision made stands as it was written');
});

test('a line begun from a pasted answer is named without the marks of markdown', () => {
  assert.match(Face.rowHtml(line({ text: '# 台灣網路商業史' }), 0, false), /class="dt">台灣網路商業史</);
  assert.match(Face.rowHtml(line({ text: '產生的**二階洞察**。用 `x1`' }), 0, false), /class="dt">產生的二階洞察。用 x1</);
  assert.match(Face.rowHtml(line({ text: 'C# 筆記 2*3' }), 0, false), /class="dt">C# 筆記 2\*3</);
});

test('the sheet\'s rows end with the place to write a line; a day looked back on has none', () => {
  assert.match(Face.rowsHtml(view([]), 0), /今天要拿到什麼結果/);
  assert.match(Face.rowsHtml(view([line()]), 1), /class="row dl add on"/);
  assert.doesNotMatch(Face.rowsHtml(view([line()], { today: false }), 0), /class="row dl add/);
  assert.match(Face.rowsHtml(view([], { today: false }), 0), /沒有寫下什麼/);
});

test('the typing line says what Enter does with what is chosen', () => {
  const v = view([line(), line({ id: 'l-2', state: 'answered', reply: 'c-1', rows: [conv()] }), line({ id: 'l-3', kind: 'decision', state: 'open' }),
    line({ id: 'l-4', state: 'done' }), line({ id: 'l-5', state: 'answered', looks: [{ who: 'codex', status: 'done', lead: 'x' }] })]);
  assert.match(Face.placeholder(v, 0, 'claude'), /Enter 交給 Claude（聊天）.*Alt\+P 選專案/);
  assert.match(Face.placeholder(v, 0, 'codex'), /Enter 交給 codex（只查不改）/);
  assert.match(Face.placeholder(v, 1, 'claude'), /回它一句.*不用打開.*打開成一格/);
  assert.match(Face.placeholder(v, 2, 'claude'), /寫下你的決定.*請 Claude 把選項攤開/);
  assert.match(Face.placeholder(v, 3, 'claude'), /Alt\+D 改回沒完成/);
  assert.match(Face.placeholder(v, 4, 'codex'), /請 codex 再查一次/);
  assert.match(Face.placeholder(v, 5, 'claude'), /一行一條.*\? 是要做的決定.*\+ 是要開的專案/);
  assert.match(Face.placeholder(v, Face.CHECK_ROW, 'claude'), /方向對嗎/);
  assert.match(Face.placeholder(view([line()], { today: false }), 0, 'claude'), /不能改/);
  assert.deepEqual(Face.keysFor(v, 5).map(([keys]) => keys), ['Enter', '↑↓', 'Ctrl+↑', 'Alt+Y', 'Esc']);
  assert.ok(Face.keysFor(v, 0).some(([keys, does]) => keys === 'Alt+D' && does === '完成'));
});

test('the check lays the day out; the foot has the one number and the hour blocks', () => {
  const html = Face.checkHtml({ hours: 4, done: ['甲'], busy: [], still: ['乙', '<丙>'], open: ['丁'] }, true);
  assert.match(html, /已經做了 4 小時/);
  assert.match(html, /<b>沒動 2<\/b>　乙、&lt;丙&gt;/);
  assert.doesNotMatch(html, /在做 0/);
  assert.equal(Face.checkHtml(null, false), '');
  const foot = Face.timeHtml(view([], { rateLine: '今天 2 個結果 / 4h00 = 每小時 0.5 個', blocks: [{ from: 9, to: 12, cells: '██▒░░░', ms: 70 * 60000, done: 2, handed: 1 }] }));
  assert.match(foot, /每小時 0\.5 個/);
  assert.match(foot, /09–12 {2}██▒░░░ {2}1h10 {2}完成 2 · 交出 1/);
  assert.equal(Face.capOf(view([line({ state: 'done' }), line()]), 'codex'), '今天 12/13 週日 · 1/2 · 交給 codex');
  assert.equal(Face.capOf(view([line()], { today: false }), 'claude'), '12/13 週日（回頭看） · 0/1');
});

test('what is chosen first, Tab to the next one waiting, and who is next to be handed a line', () => {
  const lines = [line(), line({ id: 'l-2', state: 'waiting' }), line({ id: 'l-3' }), line({ id: 'l-4', state: 'waiting' })];
  assert.equal(Face.firstRow(view(lines)), 1);
  assert.equal(Face.firstRow(view([line()])), 1, 'nothing waits: the place to write a line');
  assert.equal(Face.firstRow(view(lines, { check: { hours: 4 } })), Face.CHECK_ROW);
  assert.equal(Face.nextWaiting(view(lines), 1), 3);
  assert.equal(Face.nextWaiting(view(lines), 3), 1);
  assert.equal(Face.nextWaiting(view([line()]), 0), 0);
  assert.equal(Face.nextWaiting(view(lines), 4), 1, 'from the place to write a line');
  assert.deepEqual(['claude', 'codex', 'agy'].map((who) => Face.nextWho(who, ['codex', 'agy'])), ['codex', 'agy', 'claude']);
  assert.equal(Face.nextWho('claude', []), 'claude');
});

test('the sheet follows the server without moving what is chosen: a line by its name, the place to write a line as itself', () => {
  const before = view([line({ id: 'a' }), line({ id: 'b' })]);
  const grown = view([line({ id: 'x' }), line({ id: 'a' }), line({ id: 'b' })]);
  assert.equal(Face.keepRow(before, 1, grown), 2, 'the same line, wherever it is now');
  assert.equal(Face.keepRow(before, 2, grown), 3, 'still the place to write a line, not the line that arrived there');
  assert.equal(Face.keepRow(before, 1, view([line({ id: 'a' })])), 1, 'its line is gone: the place to write a line');
  assert.equal(Face.keepRow(view([line()], { check: { hours: 4 } }), Face.CHECK_ROW, view([line()])), 1, 'the check was settled: on to what is first');
  assert.equal(Face.keepRow(view([line()], { check: { hours: 4 } }), Face.CHECK_ROW, view([line()], { check: { hours: 4 } })), Face.CHECK_ROW);
  assert.equal(Face.keepRow(null, 0, grown), Face.firstRow(grown));
  const past = view([line({ id: 'a' }), line({ id: 'b' })], { today: false });
  assert.equal(Face.keepRow(past, 1, view([line({ id: 'a' })], { today: false })), 0);
});

test('a line whose conversation is asking a question is answered in its tile, where the choices are', () => {
  const asking = view([line({ state: 'waiting', reply: 'c-1', rows: [conv({ asking: 1 })] })]);
  assert.match(Face.placeholder(asking, 0, 'claude'), /Claude 在問你.*Enter 打開那一格回答/);
  assert.equal(Face.needsTile(asking.lines[0]), true);
  assert.equal(Face.needsTile(line({ state: 'waiting', reply: 'c-1', rows: [conv({ unread: true })] })), false);
  assert.equal(Face.needsTile(line()), false);
});

test('one key brings the day up; it is on the keys page and one of the bar\'s own items', () => {
  assert.deepEqual(actionOf({ code: 'KeyJ', key: 'j', altKey: true, ctrlKey: false, metaKey: false, shiftKey: false }), { name: 'day' });
  const rows = KEY_GROUPS.flatMap((group) => group.rows);
  assert.ok(rows.some((row) => row.keys === 'Alt+J' && /今天/.test(row.does)));
  assert.ok(KEY_GROUPS.some((group) => group.title === '今天'));
  assert.ok(BUILT_IN.includes('day'));
  assert.ok(PRESET.center.includes('day'));
});

test('face: a line being split says so; what came back stands under it, the next one to take marked', () => {
  const Face = require('../public/dayface.js');
  const line = (more) => ({ id: 'l-1', kind: 'result', text: '會員系統改版上線', state: 'new', rows: [], looks: [], reply: '', ...more });
  const view = (more) => ({ today: true, lines: [line(more)], counts: { done: 0, total: 1 } });
  assert.match(Face.rowsHtml(view({ splitting: true }), 0), /正在拆成幾個小的/);
  const html = Face.rowsHtml(view({ parts: ['登入頁 <b>改</b>', '搬資料頁'] }), 0);
  assert.match(html, /class="dp on"[^>]*>[^<]*登入頁 &lt;b&gt;改&lt;\/b&gt;/);
  assert.match(html, /class="dp"[^>]*>[^<]*搬資料頁/);
  assert.doesNotMatch(Face.rowsHtml(view({ parts: [] }), 0), /class="dp/);
  assert.match(Face.placeholder(view({ parts: ['登入頁'] }), 0, 'claude'), /Alt\+S 收下/);
  assert.deepEqual(Face.keysFor(view({ parts: ['登入頁'] }), 0).slice(0, 2), [['Alt+S', '收下這一條'], ['Alt+Shift+S', '不要這一條']]);
});

test('a line just marked done is marked once, for its stroke to draw itself; one already done, or a new day, is not', () => {
  const before = view([line({ id: 'a' }), line({ id: 'b', state: 'done' }), line({ id: 'c', state: 'busy' })]);
  const after = view([line({ id: 'a', state: 'done' }), line({ id: 'b', state: 'done' }), line({ id: 'c', state: 'busy' })]);
  assert.deepEqual(Face.justDone(before, after), ['a']);
  assert.deepEqual(Face.justDone(null, after), []);
  assert.deepEqual(Face.justDone(before, { ...after, date: 'other', today: false }), []);
  const html = Face.rowsHtml(after, 0, ['a']);
  assert.match(html, /class="row dl st-done on justdone"[^>]*data-n="0"/);
  assert.doesNotMatch(html, /st-done justdone"[^>]*data-n="1"/);
});
