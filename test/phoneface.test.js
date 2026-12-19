/** The phone page's sums (public/phoneface.js). */
const test = require('node:test');
const assert = require('node:assert/strict');
const Face = require('../public/phoneface.js');

test('a row says first what matters away from the desk: a question waiting, then work, then news', () => {
  assert.equal(Face.rowState({ asking: 1, mode: 'chat', unreadAt: 5 }).word, '在等你回答');
  assert.equal(Face.rowState({ mode: 'chat', unreadAt: 5 }).word, '在做');
  assert.equal(Face.rowState({ mode: 'idle', unreadAt: 5 }).word, '有新回覆');
  assert.equal(Face.rowState({ mode: 'idle', outside: 123 }).word, '在終端機');
  assert.equal(Face.rowState({ mode: 'idle' }).word, '');
  assert.equal(Face.rowState(null).word, '');
});

test('only Flaude\'s own conversations can be said to from the phone', () => {
  assert.equal(Face.canSay({ kind: 'conv' }), true);
  assert.equal(Face.canSay({ kind: 'session' }), false, 'no terminal has it open: read only');
  assert.equal(Face.canSay({ kind: 'session', live: true, pid: 7 }), true, 'open in a terminal: typed into it there');
  assert.equal(Face.canSay({ kind: 'conv', outside: 99 }), true);
  assert.equal(Face.inTerminal({ kind: 'conv', outside: 99 }), true);
  assert.equal(Face.inTerminal({ kind: 'conv' }), false);
  assert.equal(Face.canSay({ kind: 'session', live: true, app: 'https://claude.ai/code/session_x' }), false, 'a Claude app\'s session is answered in that app');
  assert.equal(Face.canSay(null), false);
});

test('a permission on the phone is once or not at all', () => {
  assert.deepEqual(Face.phoneChoices({ form: 'permit', always: '這個專案都不再問' }).map((one) => one.choice), ['allow', 'deny']);
  assert.deepEqual(Face.phoneChoices({ form: 'plan' }).map((one) => one.choice), ['allow', 'deny']);
  assert.deepEqual(Face.phoneChoices({ form: 'question' }), []);
  assert.deepEqual(Face.phoneChoices(null), []);
});

test('items stream in: a new one is added, a known one replaced, a delta appended', () => {
  const items = [{ id: 'a', text: 'x' }];
  assert.deepEqual(Face.withItem(items, { id: 'b', text: 'y' }).map((one) => one.id), ['a', 'b']);
  assert.equal(Face.withItem(items, { id: 'a', text: 'z' })[0].text, 'z');
  assert.equal(Face.withDelta(items, 'a', 'yz')[0].text, 'xyz');
  assert.equal(items[0].text, 'x', 'nothing is changed in place');
});

test('a swipe is far enough and mostly across', () => {
  assert.equal(Face.swipeOf({ x: 10, y: 100 }, { x: 120, y: 120 }), 'back');
  assert.equal(Face.swipeOf({ x: 200, y: 100 }, { x: 60, y: 110 }), 'forward');
  assert.equal(Face.swipeOf({ x: 10, y: 100 }, { x: 60, y: 100 }), '', 'too short');
  assert.equal(Face.swipeOf({ x: 10, y: 100 }, { x: 110, y: 200 }), '', 'mostly down: a scroll');
});

test('the line grows one line at a time up to six, then scrolls', () => {
  assert.deepEqual(Face.lineHeightFor(44, 24, 20), { px: 44, scrolls: false });
  assert.deepEqual(Face.lineHeightFor(92, 24, 20), { px: 92, scrolls: false });
  assert.deepEqual(Face.lineHeightFor(400, 24, 20), { px: 164, scrolls: true });
});

test('the files to read are the desk\'s open ones, each once, by name', () => {
  const files = { 'f-1': { path: 'C:\\w\\shop\\README.md' }, 'f-2': { path: '/home/a/notes.txt' }, 'f-3': { path: '/home/a/notes.txt' }, bad: {} };
  assert.deepEqual(Face.filesOf(files).map((one) => one.name), ['README.md', 'notes.txt']);
  assert.deepEqual(Face.filesOf(undefined), []);
});

test('times are short', () => {
  const now = 10 * 86400000;
  assert.equal(Face.when(now - 10000, now), '剛剛');
  assert.equal(Face.when(now - 5 * 60000, now), '5 分');
  assert.equal(Face.when(now - 3 * 3600000, now), '3 小時');
  assert.equal(Face.when(now - 2 * 86400000, now), '2 天');
  assert.equal(Face.when(0, now), '');
});

test('phone: a short yes carries a chat to work; anything else is said to the chat', () => {
  ['要', '好', '好啊！', 'OK', '可以', '帶去', '要。'].forEach((yes) => assert.ok(Face.saysYes(yes), yes));
  ['不要', '先不要', '要怎麼做', '好像不對', '', '可以再解釋一下嗎'].forEach((no) => assert.ok(!Face.saysYes(no), no));
});
