const test = require('node:test');
const assert = require('node:assert');
const { routeOf, touchedOf } = require('../public/route.js');
const { saidOf } = require('../lib/said.js');

const busy = { busy: true, chat: false };

test('a still tile says it now', () => {
  assert.strictEqual(routeOf({ text: '幫首頁加一個深色模式切換', busy: false, chat: false }), 'here');
});

test('a sentence with nothing tying it to the work going on goes to a copy', () => {
  assert.strictEqual(routeOf({ ...busy, text: '幫首頁加一個深色模式切換按鈕' }), 'copy');
});

test('a sentence that points back at the work waits its turn', () => {
  for (const text of ['剛剛那個再改成藍色的就好', '然後把測試也補上去吧拜託', '順便把 README 的安裝步驟更新']) {
    assert.strictEqual(routeOf({ ...busy, text }), 'queue', text);
  }
});

test('short replies, quotes, commands, chats and copies wait their turn', () => {
  assert.strictEqual(routeOf({ ...busy, text: '好' }), 'queue');
  assert.strictEqual(routeOf({ ...busy, text: '幫首頁加一個深色模式切換按鈕', quoted: true }), 'queue');
  assert.strictEqual(routeOf({ ...busy, text: '/compact 只留這次做到哪裡就好' }), 'queue');
  assert.strictEqual(routeOf({ busy: true, chat: true, text: '幫首頁加一個深色模式切換按鈕' }), 'queue');
  assert.strictEqual(routeOf({ ...busy, inCopy: true, text: '幫首頁加一個深色模式切換按鈕' }), 'queue');
});

test('a sentence naming a file the work going on changed waits its turn', () => {
  const items = [{ kind: 'user', text: '修登入' }, { kind: 'tool', name: 'Edit', file: 'C:/p/src/login.js', diff: {} }];
  assert.strictEqual(routeOf({ ...busy, items, text: 'login 頁面的錯誤訊息要中文化喔' }), 'queue');
  assert.strictEqual(routeOf({ ...busy, items, text: '幫首頁加一個深色模式切換按鈕' }), 'copy');
});

test('the files touched are only those of the work since the last sentence heard', () => {
  const items = [{ kind: 'tool', file: '/p/old.js', diff: {} }, { kind: 'user', text: 'x' }, { kind: 'tool', file: '/p/New.css', diff: {} },
    { kind: 'tool', file: '/p/read.md' }, { kind: 'user', text: 'y', queued: true }];
  assert.deepStrictEqual(touchedOf(items), ['new.css']);
});

test('what was said carries the sentences and the answers, not the tools or what waits', () => {
  const said = saidOf([{ kind: 'user', text: '修登入' }, { kind: 'tool', name: 'Bash', summary: 'npm test' }, { kind: 'text', text: '修好了' },
    { kind: 'user', text: '還沒輪到', queued: true }]);
  assert.strictEqual(said, '【使用者】修登入\n\n【Claude】修好了');
});

test('a long talk keeps its end', () => {
  const said = saidOf([{ kind: 'user', text: 'a'.repeat(50) }, { kind: 'text', text: '最後的結論' }], 20);
  assert.ok(said.startsWith('（前面還有，只留最後這段）'));
  assert.ok(said.endsWith('最後的結論'));
});
