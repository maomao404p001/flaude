const test = require('node:test');
const assert = require('node:assert/strict');
const { bareName, carriedName } = require('../lib/handoff');

// Names as they stood in the list on 2026-12-22, each handover and fork having added its mark to the last.
test('bareName: what forks, handovers and carries added is taken off, however many times', () => {
  assert.equal(bareName('allbox · 從「YouTube tools」帶來 ⑂ ⑂ · 交辦 · 交辦 · 交…'), 'allbox · 從「YouTube tools」帶來');
  assert.equal(bareName('現在是怎樣 靠杯喔 一堆聊天視窗（做事：flaude）（做事：allbox） · 交辦'), '現在是怎樣 靠杯喔 一堆聊天視窗');
  assert.equal(bareName('改登入 ⑂'), '改登入');
  assert.equal(bareName('shop（做事）'), 'shop');
  assert.equal(bareName('交辦看板怎麼做'), '交辦看板怎麼做', 'a name that only talks about 交辦 keeps it');
  assert.equal(bareName('⑂'), '⑂', 'never down to nothing');
  assert.equal(bareName(''), '');
});

test('carriedName: a chat carried again into work is not 「（做事：a）（做事：b）」', () => {
  assert.equal(carriedName('allbox', '現在是怎樣（做事：flaude） · 交辦'), '現在是怎樣（做事：allbox）');
});
