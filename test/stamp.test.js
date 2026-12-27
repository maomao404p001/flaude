/**
 * When it was said, and when it was done: the small time beside every sentence of the person's, the line at the
 * end of an answer that took longer than a minute, and the date between two days (public/stamp.js, lib/roundend.js).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const live = require('../public/live.js');
const Stamp = require('../public/stamp.js');
const { endOf } = require('../lib/roundend');
const { transcriptItems } = require('../lib/sessions');
const { doorEvents } = require('../lib/doorevents');
const { createConversation } = require('../lib/conversation');

const MIN = 60000;
const at = (day, hour, min) => new Date(2026, 11, day, hour, min).getTime();
const id = (ms, n = 1) => `i${ms.toString(36)}-${n}`;
const user = (ms, more) => ({ id: id(ms), kind: 'user', text: '說', ...more });

function loadView() {
  global.self = { FlaudeMd: require('../public/md.js'), FlaudeAsking: require('../public/asking.js'), FlaudeDiff: require('../public/diff.js'), FlaudeAgents: require('../public/agents.js'),
    FlaudeOffer: require('../public/offer.js'), FlaudeHtml: require('../public/htmlframe.js'), FlaudeTestBar: require('../public/testbar.js'), FlaudeToolOut: require('../public/toolout.js'),
    FlaudeActCard: require('../public/actcard.js'), FlaudeLive: live, FlaudeStamp: Stamp };
  delete require.cache[require.resolve('../public/view.js')];
  require('../public/view.js');
  const view = global.self.FlaudeView;
  delete global.self;
  return view;
}

test('stamp: a sentence carries when it was said; one whose time is not known carries nothing', () => {
  const { describe } = loadView();
  assert.match(describe(user(at(21, 14, 32))).html, /<time class="sat" data-t="14:32"/);
  assert.match(describe(user(at(21, 9, 5))).html, /data-t="09:05"/);
  assert.match(describe({ id: 'h3', kind: 'user', text: '說', saidAt: at(20, 8, 1) }).html, /data-t="08:01"/, 'a time of Claude Code\'s own record');
  ['h3', 'd1', 'i1-1', 'x'].forEach((one) => assert.doesNotMatch(describe({ id: one, kind: 'user', text: '說' }).html, /class="sat"/, one));
  assert.match(describe({ id: id(at(21, 14, 32)), kind: 'act', said: '改成藍色', name: 'color', says: '換顏色' }).html, /<div class="ac-said"><time class="sat" data-t="14:32"/, 'a sentence Flaude did itself was said too');
});

test('stamp: an answer that has its end says when and how long; the others say nothing', () => {
  const { describe } = loadView();
  const text = (more) => ({ id: id(at(21, 14, 33)), kind: 'text', text: '好了', ...more });
  assert.equal(describe(text()).parts.length, 1);
  const parts = describe(text({ ended: { at: at(21, 14, 35), took: 3 * MIN + 20000 } })).parts;
  assert.match(parts[parts.length - 1], /^<p class="dat" data-t="14:35 · 做了 3 分鐘"><\/p>$/);
  assert.match(describe({ id: 'i2', kind: 'line', text: '已停下', ended: { at: at(21, 14, 35), took: 2 * MIN } }).html, /已停下 · 14:35 · 做了 2 分鐘/);
  assert.match(describe({ id: 'i2', kind: 'error', text: '斷了', ended: { at: at(21, 14, 35), took: 2 * MIN } }).html, /斷了<p class="dat"/);
  assert.equal(Stamp.workedText(60 * MIN), '1 小時');
  assert.equal(Stamp.workedText(80 * MIN), '1 小時 20 分');
});

test('stamp: the date stands where the day turns, and on top when the talk did not begin today', () => {
  const now = at(21, 15, 0);
  const a = user(at(20, 23, 50));
  const b = user(at(20, 23, 58));
  const c = user(at(21, 0, 10));
  assert.deepEqual(Stamp.dayPlan([a, { id: id(at(21, 0, 1)), kind: 'text' }, b, c], now), { [a.id]: '12月20日 週日', [c.id]: '12月21日 週一' });
  assert.deepEqual(Stamp.dayPlan([c, user(at(21, 9, 0))], now), {}, 'all of it today: no date');
  assert.deepEqual(Stamp.dayPlan([{ id: 'h1', kind: 'user' }, { id: 'd1', kind: 'user' }], now), {}, 'no times, no dates');
  assert.deepEqual(Stamp.dayPlan([a, user(at(21, 1, 0), { queued: true })], now), { [a.id]: '12月20日 週日' }, 'a sentence waiting above the line is not in the thread yet');
  assert.equal(Stamp.dayText(new Date(2025, 0, 2).getTime(), now), '2025年1月2日 週四');
});

test('round end: longer than a minute is noted on its last words, without the time it waited on the person', () => {
  const from = at(21, 14, 0);
  const item = (min, kind, more) => ({ id: id(from + min * MIN, min), kind, ...more });
  const said = item(0, 'user');
  const text = item(1, 'text');
  assert.equal(endOf([said, text], { from, now: from + MIN }), null, 'a minute or less is not noted');
  assert.deepEqual(endOf([said, text], { from, now: from + 3 * MIN }), { id: text.id, ended: { at: from + 3 * MIN, took: 3 * MIN } });
  const ask = (a, b) => item(a, 'ask', { until: from + b * MIN });
  assert.equal(endOf([said, ask(1, 30), ask(2, 31), item(32, 'text')], { from, now: from + 33 * MIN }).ended.took, 3 * MIN, 'two questions open at once are waited on once');
  assert.equal(endOf([said, ask(1, 30), item(31, 'text')], { from, now: from + 31 * MIN + 1 }).ended.took, 2 * MIN + 1);
  assert.equal(endOf([said, text, item(2, 'tool'), item(3, 'line')], { from, now: from + 3 * MIN }).id, item(3, 'line').id, 'stopped at a tool: the line that says so');
  assert.equal(endOf([said, text, item(3, 'line')], { from, now: from + 3 * MIN }).id, text.id, 'stopped after words: the words');
  assert.equal(endOf([said, text, item(2, 'user', { queued: true })], { from, now: from + 3 * MIN }).id, text.id, 'a sentence waiting its turn is not of this round');
  assert.equal(endOf([item(-5, 'text'), said, item(1, 'tool')], { from, now: from + 3 * MIN }), null, 'nothing said: nothing to put it on, and never on the round before');
});

/** A conversation on a clock of the test's own: `row` is what claude writes, `pass` lets time go by. */
function talk(t) {
  t.mock.timers.enable({ apis: ['Date'], now: at(21, 14, 32) });
  const procs = [];
  const saved = [];
  const conv = createConversation({
    spawnClaude: (opts) => { const proc = { opts, send() {}, respond() {}, interrupt() {}, close() {} }; procs.push(proc); return proc; },
    emit: () => {}, store: { load: () => ({}), save: (state) => saved.push(state) },
    others: { ask() {}, snapshot: () => ({}), names: () => [], clear() {} }, saveBaton: () => '', relayAt: 250000, homeDir: 'C:\\home' });
  const row = (one) => procs[procs.length - 1].opts.onRow(one);
  const text = (n, words) => row({ type: 'stream_event', api_message_id: `m${n}`, event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: words } } });
  const ask = () => row({ type: 'control_request', request_id: 'r1', request: { subtype: 'can_use_tool', tool_name: 'Bash', input: { command: 'ls' } } });
  const done = (more) => row({ type: 'result', is_error: false, result: '好', ...more });
  return { conv, saved, row, text, ask, done, pass: (ms) => t.mock.timers.setTime(Date.now() + ms) };
}

test('conversation: the end is kept with the answer, and an instant one keeps none', (t) => {
  const { conv, saved, row, text, ask, done, pass } = talk(t);
  const round = (ms, n) => {
    conv.submit({ text: '做' });
    row({ type: 'system', subtype: 'init', session_id: 'x' });
    pass(1000);
    text(n, '好');
    pass(ms - 1000);
    done();
  };
  round(20000, 1);
  round(3 * MIN, 2);
  const texts = saved[saved.length - 1].items.filter((one) => one.kind === 'text');
  assert.deepEqual(texts.map((one) => one.ended), [undefined, { at: at(21, 14, 35) + 20000, took: 3 * MIN }]);
  // A question waited on for half an hour, then so much work that the question has fallen off the thread.
  conv.submit({ text: '問' });
  ask();
  assert.equal(conv.snapshot().state.asking, 1);
  pass(30 * MIN);
  row({ type: 'control_cancel_request', request_id: 'r1' });
  for (let n = 0; n < 420; n += 1) text(`long${n}`, '做');
  pass(2 * MIN);
  done();
  const { items } = conv.snapshot();
  assert.equal(items.some((one) => one.kind === 'ask'), false, 'the question is no longer in the thread');
  assert.equal(items[items.length - 1].ended.took, 2 * MIN, 'and its wait is still not counted as work');
  conv.shutdown();
});

test('conversation: a question answered after it fell off the thread was waited on only until then', (t) => {
  const { conv, text, ask, done, pass } = talk(t);
  conv.submit({ text: '問' });
  ask();
  const { askId } = conv.snapshot().items.find((one) => one.kind === 'ask');
  for (let n = 0; n < 420; n += 1) text(`long${n}`, '做');
  assert.equal(conv.snapshot().items.some((one) => one.kind === 'ask'), false, 'the question is no longer in the thread');
  pass(30 * MIN);
  assert.deepEqual(conv.answer(askId, { choice: 'allow' }), { ok: true });
  pass(3 * MIN);
  done();
  const { items } = conv.snapshot();
  assert.equal(items[items.length - 1].ended.took, 3 * MIN);
  conv.shutdown();
});

test('conversation: a round that said nothing is not noted on the answer before it, also when both met in one moment', (t) => {
  const { conv, text, done, pass } = talk(t);
  conv.submit({ text: '一' });
  conv.submit({ text: '二' });
  pass(1000);
  text('m1', '好');
  done();
  pass(2 * MIN);
  done({ result: '', is_error: false });
  assert.equal(conv.snapshot().items.find((one) => one.kind === 'text').ended, undefined);
  conv.shutdown();
});

test('door: noting the end of an answer does not send that answer again', () => {
  const told = [];
  const door = doorEvents({ tell: (type) => told.push(type), row: () => null, ask: () => null });
  door.onEvent('item', { conv: 'c-1', item: { kind: 'text', text: '好' } });
  door.onEvent('item', { conv: 'c-1', item: { kind: 'text', text: '好', ended: { at: 1, took: 90000 } } });
  assert.deepEqual(told, ['answer']);
});

test('a record of Claude Code\'s own: what was typed keeps the time written there, or none', () => {
  const typed = (text, more) => ({ type: 'user', message: { content: text }, ...more });
  const items = transcriptItems([typed('一', { timestamp: '2026-12-20T06:32:00.000Z' }), typed('二'), typed('三', { timestamp: 'soon' })]);
  assert.deepEqual(items.map((one) => one.saidAt), [Date.parse('2026-12-20T06:32:00.000Z'), undefined, undefined]);
});
