'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const { answersOf, mark } = require('../public/answer.js');

const user = (id, patch = {}) => ({ id, kind: 'user', text: '問', ...patch });
const text = (id) => ({ id, kind: 'text', text: '答' });
const tool = (id, patch = {}) => ({ id, kind: 'tool', name: 'Bash', ...patch });

test('answer: of all a turn says, what it says last is the answer', () => {
  const thread = [user('u1'), tool('t1'), text('a1'), tool('t2'), text('a2'), tool('t3'), text('a3'),
    user('u2'), text('b1')];
  assert.deepEqual(answersOf(thread), ['a3', 'b1']);
});

test('answer: the words being written are the answer until the work goes on', () => {
  assert.deepEqual(answersOf([user('u1'), text('a1')]), ['a1']);
  assert.deepEqual(answersOf([user('u1'), text('a1'), tool('t1')]), [], 'a tool runs after it: it was said on the way');
  assert.deepEqual(answersOf([user('u1'), text('a1'), tool('t1'), text('a2')]), ['a2']);
});

test('answer: a relay or a stop ends a turn; a hidden tool line and a sentence waiting its turn do not come between', () => {
  assert.deepEqual(answersOf([user('u1'), text('a1'), { id: 'l1', kind: 'line', text: '已接力' }, text('a2')]), ['a1', 'a2']);
  assert.deepEqual(answersOf([user('u1'), text('a1'), tool('t1', { asked: true })]), ['a1']);
  assert.deepEqual(answersOf([user('u1'), text('a1'), tool('t1'), user('u2', { queued: true })]), [], 'the turn is still at work under the waiting sentence');
  assert.deepEqual(answersOf([user('u1'), text('a1'), { id: 'e1', kind: 'error', text: '壞了' }]), []);
  assert.deepEqual(answersOf([]), []);
});

test('answer: a sentence said while a turn was at work does not cut that turn in two', () => {
  // Said after "正在檢查", taken up only when the first turn had answered: the server notes where its turn begins.
  const thread = [user('u1'), text('a1'), user('u2', { heardAfter: 'a2' }), tool('t1'), text('a2'), tool('t2'), text('b1')];
  assert.deepEqual(answersOf(thread), ['a2', 'b1']);
  assert.deepEqual(answersOf(thread.map((item) => (item.id === 'u2' ? user('u2') : item))), ['a1', 'b1'], 'without the note it would be taken for the start of a turn where it stands');
  assert.deepEqual(answersOf([user('u1'), text('a1'), user('u2', { heardAfter: 'gone' })]), ['a1'], 'a note about a line no longer in the thread is let be');
});

test('answer: a command the person runs themselves after an answer leaves the answer standing', () => {
  assert.deepEqual(answersOf([user('u1'), tool('t1'), text('a1'), tool('own1', { own: true })]), ['a1']);
});

test('answer: the rows drawn are marked, and one that is the answer no longer loses its mark', () => {
  const row = (id, on) => ({ dataset: { id }, on, classList: { toggle(name, yes) { assert.equal(name, 'answer'); this.on = yes; } } });
  const rows = [row('a1', true), row('a2', false)].map((one) => { one.classList.toggle = one.classList.toggle.bind(one); return one; });
  mark({ querySelectorAll: (selector) => { assert.equal(selector, ':scope > .msg.text'); return rows; } }, ['a2']);
  assert.deepEqual(rows.map((one) => one.on), [false, true]);
});

test('answer: what was asked is a block at the right, the answer a card, the rest small; no paragraph is enlarged', () => {
  const read = (name) => fs.readFileSync(path.join(__dirname, '..', 'public', name), 'utf8');
  const prose = read('prose.css');
  const rule = (selector) => prose.split('\n').find((line) => line.startsWith(`${selector} {`)) || '';
  assert.match(rule('.msg.user'), /margin: [^;]* auto;/);
  assert.match(rule('.msg.user'), /border-radius/);
  assert.ok(!/content: ">"/.test(prose), 'the prompt mark went with the bubble');
  assert.match(rule('.msg.text.answer'), /background: color-mix\(in srgb, var\(--soft\) \d+%, transparent\)/);
  assert.match(prose, /\.tile \.thread > \.msg\.text:not\(\.answer\), #peek > \.msg\.text:not\(\.answer\) \{[^}]*font-size/);
  assert.ok(!/p\.lead \{[^}]*font-size: calc\(1\.\d+rem/.test(prose), 'the first paragraph of a turn is not set large any more');
  // Marked wherever a thread is drawn with what the person said in it: a tile, and the list's look at one.
  assert.match(read('tile.js'), /FlaudeAnswer\.mark\(q\('\.thread'\)/);
  assert.match(read('list.js'), /FlaudeAnswer\.mark\(el, peeked\.cut \? \[\] : /);
  const page = read('index.html');
  assert.ok(page.indexOf('/answer.js') > 0 && page.indexOf('/answer.js') < page.indexOf('/tile.js'));
});

test('the thread as drawn: a sentence said during a turn stands where its own turn began; one still waiting is not in it', () => {
  const { shownOrder } = require('../public/answer.js');
  const items = [
    { id: 'u1', kind: 'user' }, { id: 'u2', kind: 'user', heardAfter: 'a1' }, { id: 't1', kind: 'tool' }, { id: 'a1', kind: 'text' },
    { id: 't2', kind: 'tool' }, { id: 'a2', kind: 'text' }, { id: 'u3', kind: 'user', queued: true }, { id: 'u4', kind: 'user', queued: true, unsent: true },
  ];
  assert.deepStrictEqual(shownOrder(items).map((item) => item.id), ['u1', 't1', 'a1', 'u2', 't2', 'a2', 'u4']);
});
