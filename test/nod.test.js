const test = require('node:test');
const assert = require('node:assert');
const { nodsOf, yesesOf } = require('../public/nod.js');

const labels = (row) => row.choices.map((choice) => choice.label);
const TWO = '先說出片失敗的原因：拍吧的伺服器（port 4030）沒在跑。這是在別的專案，我還沒去動它，等你說好再重開。\n\n'
  + '計畫這樣走。\n\n帳號用「阿盒」的牌子開，這樣可以嗎？';

test('a yes-or-no question at the end is one thing waited on, answered 好 or 不要', () => {
  const rows = nodsOf('我建議用阿盒的牌子。\n\n帳號用「阿盒」的牌子開，三邊發，這樣可以嗎？');
  assert.strictEqual(rows.length, 1);
  assert.deepStrictEqual(labels(rows[0]), ['好', '不要']);
  assert.strictEqual(rows[0].quote, '帳號用「阿盒」的牌子開，三邊發，這樣可以嗎？');
  assert.strictEqual(rows[0].close, true);
});

test('a question of two ways has each way as its choice', () => {
  const [row] = nodsOf('有兩條路。\n\n按鈕該讓 Flaude 直接重開，還是送回那一格對話？');
  assert.deepStrictEqual(labels(row), ['讓 Flaude 直接重開', '送回那一格對話']);
});

test('an open question has no choices', () => {
  assert.deepStrictEqual(nodsOf('做好了。\n\n新的專案要叫什麼名字？')[0].choices, []);
});

test('no question at the end and nothing waiting: nothing', () => {
  assert.deepStrictEqual(nodsOf('做完了，測試全過。'), []);
  assert.deepStrictEqual(nodsOf(''), []);
});

test('a wait in the middle and the closing question are both found, in the order they are said', () => {
  const rows = nodsOf(TWO);
  assert.strictEqual(rows.length, 2);
  assert.strictEqual(rows[0].quote, '這是在別的專案，我還沒去動它，等你說好再重開。');
  assert.strictEqual(rows[1].close, true);
});

test('bold marks do not reach the quote', () => {
  assert.strictEqual(nodsOf('結論。\n\n**要照這樣做嗎？**')[0].quote, '要照這樣做嗎？');
});

test('a question inside a code block is not a question to answer', () => {
  assert.deepStrictEqual(nodsOf('照這樣跑：\n\n```\nread -p "要繼續嗎？"\n```'), []);
});

test('the wait sentence is found in a list item too', () => {
  const rows = nodsOf('- 資料庫要改一欄，等你點頭再套用。\n- 其他照舊。');
  assert.strictEqual(rows[0].quote, '資料庫要改一欄，等你點頭再套用。');
});

test('a way that is a ! command is never offered', () => {
  assert.deepStrictEqual(nodsOf('兩條路。\n\n要保留現況，還是 !whoami？')[0].choices, []);
});

test('都做 says yes to each thing waited on, in order, each quoting its sentence', () => {
  assert.deepStrictEqual(yesesOf(TWO), [
    { text: '好', quote: '這是在別的專案，我還沒去動它，等你說好再重開。' },
    { text: '好', quote: '帳號用「阿盒」的牌子開，這樣可以嗎？' },
  ]);
});

test('都做 leaves out a question of two ways or an open one; alone, there is nothing to press', () => {
  assert.deepStrictEqual(yesesOf('兩條路。\n\n要保留現況，還是重寫一次？'), []);
  assert.deepStrictEqual(yesesOf('做好了。\n\n新的專案要叫什麼名字？'), []);
  assert.strictEqual(yesesOf('先等你點頭再部署。\n\n新的專案要叫什麼名字？').length, 1);
});

test('都做 is one sentence: several things listed in order, one thing 好 under its sentence', async () => {
  const { doAllOf } = require('../public/nod.js');
  assert.deepStrictEqual(doAllOf(TWO), { text: '都照你說的做：\n1. 這是在別的專案，我還沒去動它，等你說好再重開。\n2. 帳號用「阿盒」的牌子開，這樣可以嗎？' });
  assert.deepStrictEqual(doAllOf('結論。\n\n要照這樣做嗎？'), { text: '好', quote: '要照這樣做嗎？' });
  assert.strictEqual(doAllOf('做完了。'), null);
});
