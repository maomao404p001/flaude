const test = require('node:test');
const assert = require('node:assert');
const Handed = require('../public/handed.js');
const { readJob } = require('../lib/job.js');

test('交辦卡: its boxes tick by 進度 as the work goes, by 做完 at its end; what is written in it is escaped', () => {
  const going = { to: 'c-2', state: 'run', goal: '<快取>', criteria: ['可以設定', '有測試', '寫進 README'], progress: [2], done: null };
  assert.deepEqual(Handed.ticksOf(going), [false, true, false]);
  const html = Handed.html(going);
  assert.ok(html.includes('&lt;快取&gt;') && !html.includes('<快取>'));
  assert.match(html, /在跑 1\/3/);
  assert.match(html, /style-w="33"/);
  const done = { ...going, state: 'review', done: [{ text: '✓ a', ok: true }, { text: '✗ b', ok: false }, { text: '✓ c', ok: true }], card: { what: '秒數可設定', feel: '', todo: '不用' } };
  assert.deepEqual(Handed.ticksOf(done), [true, false, true]);
  assert.match(Handed.html(done), /hd-take/);
  assert.doesNotMatch(Handed.html({ ...done, state: 'taken' }), /hd-take/);
  assert.match(Handed.html({ ...going, criteria: [] }), /正在寫「做完是」/);
});

test('交辦: 進度：✓ N lines are read as the criteria met so far, in any of the ways a tick is written', () => {
  assert.deepEqual(readJob(['做完是：\n1. a\n2. b\n3. c\n\n進度：✓ 2', '**進度**：✅ 第 1 條\n進度: ✓3']).progress, [1, 2, 3]);
  assert.deepEqual(readJob(['沒有進度']).progress, []);
});
