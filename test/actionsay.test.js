/**
 * Saying an action without a turn (lib/actionsay.js): a table of sentences as they are really typed, each
 * with the action it should bring up first and the blanks it should fill. The library is the real starter set
 * plus the one action the trial with the real Claude kept; the ledger lines are that trial's own.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { recognise, rank, fill, alike } = require('../lib/actionsay.js');

const STARTERS = path.join(__dirname, '..', 'actions');
const FOOTER = { name: 'add-footer', says: '加一個頁尾，寫著版權和年份（每一頁都加）',
  params: [{ name: 'holder', kind: 'text', hint: '版權所有人，例如網站名稱' }, { name: 'year', kind: 'number', hint: '版權年份，例如 2026' }] };
const library = () => fs.readdirSync(STARTERS).map((name) => JSON.parse(fs.readFileSync(path.join(STARTERS, name, 'action.json'), 'utf8'))).concat(FOOTER);

// What the trial left in the ledger: who said what, for which action, on which project.
const LEDGER = [
  ['css-color', '把這個站的主色改成 #2563eb，改完把這個改動記成動作。', { from: '--accent', color: '#2563eb' }, 'tea'],
  ['css-color', '把主色換成 #7c3aed。', { from: '--accent', color: '#7c3aed' }, 'book'],
  ['css-size', '買的按鈕大一點。', { which: 'font-size', times: 1.2, element: '.buy @ style.css:16' }, 'book'],
  ['css-size', '買的按鈕大一點。', { which: 'padding', times: 1.25, element: '.buy @ style.css:16' }, 'book'],
  ['add-footer', '加一個頁尾，寫著版權和年份。', { holder: '山上茶屋', year: 2026 }, 'tea'],
  ['add-footer', '加一個頁尾，寫著版權和年份。', { holder: '巷口書店', year: 2026 }, 'book'],
];
/** The library with the ledger's sentences on each action, as /api/actions gives it for a tile of project `here`. */
const taught = (here) => library().map((action) => ({ ...action,
  said: LEDGER.filter(([name]) => name === action.name).map(([, text, params, project]) => ({ text, params, project, here: project === here })) }));

test('action say: what can be seen in a sentence without thinking', () => {
  assert.deepEqual(recognise('把主色換成 #7c3aed。').colors, ['#7c3aed']);
  assert.deepEqual(recognise('背景用 rgb(12, 34, 56)，字用 White').colors, ['rgb(12, 34, 56)', 'white']);
  assert.deepEqual(recognise('按鈕改成粉紅色，邊框紅色').colors, ['pink', 'red']);
  assert.deepEqual(recognise('多留白一點、金額放左邊').colors, [], 'a colour\'s character inside another word is not a colour');
  assert.deepEqual(recognise('把 #b45309 換成 #2563eb').colors, ['#b45309', '#2563eb']);
  assert.deepEqual(recognise('把「山上茶屋」改成"山下茶屋"').texts, ['山上茶屋', '山下茶屋']);
  assert.deepEqual(recognise('字大一點').numbers, [1.2]);
  assert.deepEqual(recognise('圓角再小一點').numbers, [0.8]);
  assert.deepEqual(recognise('間距縮小').numbers, [0.8]);
  assert.deepEqual(recognise('標題放大 50%').numbers, [1.5]);
  assert.deepEqual(recognise('寬度變兩倍').numbers, [2]);
  assert.deepEqual(recognise('年份 2026').numbers, [2026]);
  assert.deepEqual(recognise('大標換個說法').numbers, [], '大 alone is not a size');
  assert.deepEqual(recognise('把 .hero h1 的字放大').elements, ['.hero h1']);
  assert.deepEqual(recognise('.buy @ style.css:16 大一點').elements, ['.buy @ style.css:16']);
  assert.deepEqual(recognise('改 style.css 裡的 .btn').paths, ['style.css']);
  assert.deepEqual(recognise('改 style.css 裡的 .btn').elements, ['.btn']);
  assert.match(recognise('把主色換成 #7c3aed。').bare, /^把主色換成\s+。$/, 'the values are out of what is compared');
  assert.ok(alike('把主色換成', '把主色換成') > 0.99);
  assert.equal(alike('今天天氣如何', 'padding'), 0);
});

// sentence → the action that comes first, and the blanks filled (others stay empty). No ledger: a new machine.
const NEW_MACHINE = [
  ['把主色換成 #7c3aed。', 'css-color', { color: '#7c3aed' }],
  ['標題顏色換成 red', 'css-color', { color: 'red' }],
  ['把 #b45309 換成紫色', 'css-color', { from: '#b45309', color: 'purple' }],
  ['買的按鈕大一點。', 'css-size', { times: '1.2' }],
  ['字大一點', 'css-size', { times: '1.2' }],
  ['圓角小一點', 'css-size', { times: '0.8' }],
  ['把 .hero h1 的字放大 20%', 'css-size', { times: '1.2', element: '.hero h1' }],
  ['把「山上茶屋」改成「山下茶屋」', 'replace-text', { from: '山上茶屋', to: '山下茶屋' }],
  ['網站名字改成「巷口書店二店」', 'site-title', { title: '巷口書店二店' }],
  ['加一個頁尾，寫著版權和年份。', 'add-footer', {}],
  ['加一個頁尾，版權寫「河堤單車」，年份 2026', 'add-footer', { holder: '河堤單車', year: '2026' }],
  ['加一頁新的頁面，檔名「pricing」，標題「價目表」', 'add-page', { slug: 'pricing', title: '價目表' }],
];

test('action say: on a new machine a sentence brings up its action with the blanks it can see', () => {
  NEW_MACHINE.forEach(([sentence, name, values]) => {
    const found = rank(sentence, library());
    assert.equal(found[0] && found[0].action.name, name, sentence);
    assert.deepEqual(found[0].values, values, sentence);
  });
});

test('action say: a sentence that asks for none of them matches nothing', () => {
  ['今天天氣如何', '幫我修登入的 bug', '這個函式為什麼這麼慢？', '2026', '   ', ''].forEach((sentence) => assert.deepEqual(rank(sentence, taught('book')), [], sentence));
  assert.deepEqual(rank('字大一點', []), [], 'and with no actions there is nothing to match');
});

test('action say: the ledger teaches it; a blank it cannot see takes what was there every time the same was said', () => {
  // The trial's own sentence on a project that never heard it. It was said on one project only, so that project's
  // --accent is not handed to another; once it was --accent on two, it is.
  const fresh = rank('把主色換成 #0f766e。', taught('bike'))[0];
  assert.equal(fresh.action.name, 'css-color');
  assert.deepEqual(fresh.values, { color: '#0f766e' });
  assert.ok(fresh.score > rank('把主色換成 #0f766e。', library())[0].score, 'having been said before counts for more than the action\'s own words');
  const twice = taught('bike').map((action) => (action.name === 'css-color' ? { ...action, said: action.said.concat({ text: '把主色換成 #b45309', params: { from: '--accent', color: '#b45309' }, project: 'tea', here: false }) } : action));
  const known = rank('把主色換成 #0f766e。', twice)[0];
  assert.deepEqual(known.values, { from: '--accent', color: '#0f766e' });
  assert.deepEqual(known.from, { from: 'before', color: 'said' });
  // A long sentence with more in it than the change matches nothing by the action's words, and itself once it was said.
  const long = '把這個站的主色改成 #2563eb，改完把這個改動記成動作。';
  assert.deepEqual(rank(long, library()), []);
  assert.deepEqual([rank(long, taught('tea'))[0].action.name, rank(long, taught('tea'))[0].values], ['css-color', { from: '--accent', color: '#2563eb' }]);
  // A footer's holder was a different name each time: not offered. The year was 2026 each time: offered.
  const footer = rank('加一個頁尾，寫著版權和年份。', taught('bike'))[0];
  assert.deepEqual([footer.action.name, footer.values], ['add-footer', { year: '2026' }]);
  // Said on one project only, another project gets no value from it (the selector is that project's).
  assert.deepEqual(rank('買的按鈕大一點。', taught('bike'))[0].values, { times: '1.2' });
  // On the project where it was said, the last values come back; what the sentence says still wins.
  const again = rank('買的按鈕小一點。', taught('book'))[0];
  assert.deepEqual([again.action.name, again.values], ['css-size', { which: 'padding', element: '.buy @ style.css:16', times: '0.8' }]);
  assert.deepEqual(rank('加一個頁尾，寫著版權和年份。', taught('book'))[0].values, { holder: '巷口書店', year: '2026' });
});

test('action say: an action is found by words nobody wrote into it, once they were said for it', () => {
  const odd = '品牌色太暗了';
  assert.deepEqual(rank(odd, library()), []);
  const learned = library().map((action) => (action.name === 'css-color' ? { ...action, said: [{ text: '品牌色太暗了，用 #60a5fa', params: { from: '--accent', color: '#60a5fa' }, project: 'tea', here: false }] } : action));
  assert.equal(rank(odd, learned)[0].action.name, 'css-color');
});

test('action say: it changes nothing it is given, and odd input is not an error', () => {
  const actions = taught('book');
  const copy = JSON.stringify(actions);
  rank('買的按鈕大一點。', actions);
  assert.equal(JSON.stringify(actions), copy);
  assert.deepEqual(rank('x'.repeat(5000), actions), []);
  assert.deepEqual(fill({ name: 'bare' }, '字大一點'), { values: {}, from: {} });
  assert.deepEqual(rank('字大一點', [{ name: 'odd', says: '放大字', said: [null, { text: 5 }, {}] }]).map((one) => one.action.name), ['odd']);
  assert.deepEqual(fill({ params: [{ name: 'side', kind: 'choice', options: ['left', 'right'] }] }, '放到 Right 那邊').values, { side: 'right' });
});

// Typed fast, the way a person does when in a hurry; null: no action should come up (it goes to Claude).
const FAST = [
  ['加一頁「價目表」', 'add-page', { slug: '價目表' }],
  ['加一頁 pricing 叫價目表', 'add-page', { slug: 'pricing', title: '價目表' }],
  ['加一頁聯絡我們', 'add-page', {}],
  ['開新站 tea-house 叫山上茶屋', 'new-site', { name: 'tea-house', title: '山上茶屋' }],
  ['站名改成巷口書店二店', 'site-title', { title: '巷口書店二店' }],
  ['網站改叫 河堤單車行', 'site-title', { title: '河堤單車行' }],
  ['主色改 #0f766e', 'css-color', { color: '#0f766e' }],
  ['主色換綠色', 'css-color', { color: 'green' }],
  ['accent 換成 #e11d48', 'css-color', { from: 'accent', color: '#e11d48' }],
  ['字太小 放大', 'css-size', { times: '1.2' }],
  ['圓角大一點', 'css-size', { times: '1.2' }],
  ['padding 小一點', 'css-size', { which: 'padding', times: '0.8' }],
  ['.btn 的字放大兩倍', 'css-size', { times: '2', element: '.btn' }],
  ['把 Tea House 全部改成 Tea Home', 'replace-text', null],
  ['山上茶屋改成山下茶屋', 'replace-text', { from: '山上茶屋', to: '山下茶屋' }],
  ['加頁尾', 'add-footer', {}],
  ['頁尾加版權 2026', 'add-footer', { year: '2026' }],
  ['按鈕顏色 改 #111', 'css-color', { color: '#111' }],
  ['為什麼 build 失敗', null], ['commit 一下', null], ['看一下 log', null], ['這頁太醜了 重做', null], ['幫我寫測試', null],
  ['加一個登入功能', null], ['部署到正式站', null], ['把這個 function 改成 async', null],
];

test('action say: sentences typed fast bring up the right action first, or none when none is asked for', () => {
  FAST.forEach(([sentence, name, values]) => {
    const found = rank(sentence, library());
    assert.equal(found[0] ? found[0].action.name : null, name, sentence);
    if (values) assert.deepEqual(found[0].values, values, sentence);
  });
});

// Written after the rules above were settled and not tuned for: what to expect of a sentence it has never seen.
// The misses are kept in: 15 of 20 right at the time of writing; the floor below is that number.
const UNSEEN = [
  ['背景換成 #fafafa', 'css-color'], ['連結顏色用藍色', 'css-color'], ['標題字級放大', 'css-size'], ['間距太擠 加大一點', 'css-size'], ['全站字小一點', 'css-size'],
  ['新增一個關於我們的頁面', 'add-page'], ['幫我加 about 頁', 'add-page'], ['網站名稱換成 小巷咖啡', 'site-title'], ['把 Book Shop 換成 Book House', 'replace-text'],
  ['版權年份改 2027', 'add-footer'], ['做一個新網站 叫 夜貓書店', 'new-site'], ['電話 02-1234 改成 02-5678', 'replace-text'],
  ['為什麼按鈕點了沒反應', null], ['把首頁重新排版', null], ['加購物車', null], ['圖片壓小一點', null], ['改一下 README', null], ['這個顏色好醜', null], ['跑測試', null], ['標題換一個比較好的說法', null],
];

test('action say: on sentences it was not made for it is right about three times in four, and does not get worse', () => {
  const right = UNSEEN.filter(([sentence, name]) => { const found = rank(sentence, library()); return (found[0] ? found[0].action.name : null) === name; });
  assert.ok(right.length >= 15, `${right.length} of ${UNSEEN.length}`);
});

test('action say: words that several actions share tell less than the ones only one has; a hint\'s example is not the action\'s word', () => {
  const pages = rank('加一頁「價目表」', library());
  assert.deepEqual(pages.slice(0, 2).map((one) => one.action.name), ['add-page', 'add-footer'], '加一 is in both; 加一頁 only in one');
  assert.notEqual(rank('山上茶屋改成山下茶屋', library())[0].action.name, 'new-site', 'new-site only gives 山上茶屋 as an example of a name');
  assert.deepEqual(recognise('把這個 function 改成 async').tails, [], 'a thing pointed at is not a value');
  assert.deepEqual(recognise('開新站 tea-house 叫山上茶屋').words, ['tea-house']);
  assert.deepEqual(recognise('開新站 tea-house 叫山上茶屋').tails, ['山上茶屋']);
});
