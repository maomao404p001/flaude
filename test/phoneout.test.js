/** What was written on the phone and the desk does not have yet (public/phoneout.js), and the desk taking a sentence once. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { createStore, createDrafts, createOut, WAIT_MS } = require('../public/phoneout.js');
const { checkSend } = require('../lib/http');
const { createConversation } = require('../lib/conversation');

function shelf() {
  const kept = {};
  return { getItem: (name) => (name in kept ? kept[name] : null), setItem: (name, value) => { kept[name] = String(value); } };
}

function setup(storage = shelf()) {
  let n = 0;
  const t = { sent: [], timers: [], failed: [], done: [], answers: [] };
  t.out = createOut({ store: createStore(storage), keyOf: () => { n += 1; return `key-${n}`; },
    send: (one) => { t.sent.push(one); return new Promise((resolve, reject) => { t.answers.push({ resolve, reject }); }); },
    onChange: (conv, failed) => { if (failed) t.failed.push(failed); }, onDone: (pics) => t.done.push(...pics),
    later: (fn, ms) => { t.timers.push({ fn, ms }); return t.timers.length; }, drop: () => {} });
  return t;
}
const tick = () => new Promise((resolve) => { setImmediate(resolve); });
const states = (t, conv = 'a') => t.out.of(conv).map((one) => one.state);

test('phone drafts: one for each conversation, words and quote, kept over a reload; an empty one is not kept', () => {
  const storage = shelf();
  const drafts = createDrafts(createStore(storage));
  drafts.set('a', { text: 'for a' });
  drafts.set('a', { quote: 'q' });
  drafts.set('b', { text: 'for b' });
  assert.deepEqual(drafts.get('a'), { text: 'for a', quote: 'q' });
  assert.deepEqual(drafts.get('c'), { text: '', quote: '' });
  drafts.set('b', { text: '' });
  assert.deepEqual(createDrafts(createStore(storage)).get('a'), { text: 'for a', quote: 'q' });
  assert.equal(storage.getItem('flaude.phone.drafts').includes('"b"'), false);
  const none = createDrafts(createStore({ getItem() { throw new Error('private'); }, setItem() { throw new Error('private'); } }));
  none.set('a', { text: 'x' });
  assert.equal(none.get('a').text, 'x', 'with no storage: this visit only');
});

test('phone out: shown at once, gone when the desk\'s own copy comes, whichever of the two answers is first', async () => {
  const t = setup();
  t.out.add({ conv: 'a', text: 'hi', pics: [{ url: 'blob:1' }] });
  assert.deepEqual(states(t), ['going']);
  await tick();
  t.out.settle('a', [{ id: 'i1', kind: 'user', key: 'key-1' }]);
  assert.deepEqual(states(t), []);
  assert.deepEqual(t.done, [{ url: 'blob:1' }], 'its pictures are let go');
  t.out.add({ conv: 'a', text: 'again' });
  await tick();
  t.answers[0].resolve({ id: 'i1' });
  await tick(); await tick();
  t.answers[1].resolve({ id: 'i2' });
  await tick();
  assert.deepEqual(states(t), ['sent'], 'taken, and still shown until its copy is seen');
  t.out.settle('b', [], true);
  assert.deepEqual(states(t), ['sent'], 'another conversation is not its business');
  t.out.settle('a', [], true);
  assert.deepEqual(states(t), []);
});

test('phone out: one that did not go stays, and 重送 sends it again under the same key; two presses are one', async () => {
  const t = setup();
  t.out.add({ conv: 'a', text: 'hi', quote: 'q' });
  await tick();
  t.answers[0].reject(new Error('連不到'));
  await tick();
  assert.deepEqual(t.out.of('a').map((one) => [one.state, one.why, one.text, one.quote]), [['failed', '連不到', 'hi', 'q']]);
  assert.equal(t.failed.length, 1);
  t.out.again('key-1');
  t.out.again('key-1');
  await tick();
  assert.deepEqual(t.sent.map((one) => one.key), ['key-1', 'key-1']);
  assert.equal(t.out.takeBack('key-1'), null, 'on its way: not taken back');
  t.answers[1].reject(new Error('又沒有'));
  await tick();
  assert.equal(t.out.takeBack('key-1').text, 'hi');
  assert.deepEqual(states(t), []);
});

test('phone out: no answer counts as not sent; a late one still counts; the next sentence waits its turn', async () => {
  const t = setup();
  t.out.add({ conv: 'a', text: 'one' });
  t.out.add({ conv: 'a', text: 'two' });
  t.out.add({ conv: 'b', text: 'elsewhere' });
  await tick();
  assert.deepEqual(t.sent.map((one) => one.text), ['one', 'elsewhere']);
  assert.equal(t.timers[0].ms, WAIT_MS);
  t.timers[0].fn();
  await tick();
  assert.deepEqual(states(t), ['failed', 'going']);
  assert.equal(t.sent[2].text, 'two');
  t.answers[0].resolve({ id: 'i1' });
  await tick();
  assert.deepEqual(states(t), ['sent', 'going']);
});

test('phone out: the first try failing late does not speak for the second, still on its way', async () => {
  const t = setup();
  t.out.add({ conv: 'a', text: 'hi' });
  await tick();
  t.timers[0].fn();
  await tick();
  t.out.again('key-1');
  await tick();
  t.answers[0].reject(new Error('連不到'));
  await tick();
  assert.deepEqual(states(t), ['going']);
  assert.equal(t.out.takeBack('key-1'), null);
  t.answers[1].reject(new Error('又連不到'));
  await tick();
  assert.deepEqual(states(t), ['failed']);
});

test('phone out: two tabs keep their own; neither writes over what the other has', async () => {
  const storage = shelf();
  const one = setup(storage);
  const drafts = [createDrafts(createStore(storage)), createDrafts(createStore(storage))];
  drafts[0].get('x');
  drafts[1].set('y', { text: 'from two' });
  drafts[0].set('x', { text: 'from one' });
  drafts[1].set('y', { text: 'from two, more' });
  assert.deepEqual(['x', 'y'].map((conv) => createDrafts(createStore(storage)).get(conv).text), ['from one', 'from two, more']);
  const two = createOut({ store: createStore(storage), keyOf: () => 'key-of-two', send: () => new Promise(() => {}), onChange() {}, later: () => 0, drop() {} });
  one.out.add({ conv: 'x', text: 'mine' });
  two.add({ conv: 'y', text: 'other' });
  one.out.settle('x', [{ id: 'i', key: 'key-1' }]);
  two.add({ conv: 'y', text: 'other' });
  assert.deepEqual(JSON.parse(storage.getItem('flaude.phone.out')).map((item) => item.key), ['key-of-two', 'key-of-two']);
});

test('phone out: after a reload what had not gone is still there, to be sent under the same key', async () => {
  const storage = shelf();
  setup(storage).out.add({ conv: 'a', text: 'hi', pics: [{ url: 'blob:1', data: 'xx' }] });
  const t = setup(storage);
  const [one] = t.out.of('a');
  assert.deepEqual([one.state, one.text, one.key, one.lost], ['failed', 'hi', 'key-1', 1]);
  assert.equal(storage.getItem('flaude.phone.out').includes('xx'), false, 'the picture itself is not kept');
});

test('the desk: the same key is the same sentence, said to claude once', () => {
  const sent = [];
  const conv = createConversation({ spawnClaude: () => ({ send: (text) => sent.push(text), interrupt() {}, close() {} }), emit() {}, store: { load: () => ({}), save() {} },
    others: { ask() {}, snapshot: () => ({}), names: () => [], clear() {} }, saveBaton: () => '', relayAt: 250000, homeDir: '/home/a' });
  const first = conv.submit({ text: 'hi', phone: true, key: 'mb2k-0a1b2c3d' });
  assert.equal(conv.submit({ text: 'hi', phone: true, key: 'mb2k-0a1b2c3d' }), first);
  assert.notEqual(conv.submit({ text: 'hi', phone: true, key: 'mb2k-0a1b2c3e' }), first, 'said again on purpose: two');
  assert.equal(conv.snapshot().items.filter((item) => item.kind === 'user').length, 2);
  assert.deepEqual(sent, ['hi'], 'the second waits its turn');
  conv.shutdown();
});

test('the desk: a key is still known when its sentence has long fallen off the thread, and after a restart', () => {
  let saved = {};
  const make = () => createConversation({ spawnClaude: () => ({ send() {}, interrupt() {}, close() {} }), emit() {}, store: { load: () => saved, save: (state) => { saved = JSON.parse(JSON.stringify(state)); } },
    others: { ask() {}, snapshot: () => ({}), names: () => [], clear() {} }, saveBaton: () => '', relayAt: 250000, homeDir: '/home/a' });
  const conv = make();
  const first = conv.submit({ text: 'deploy it', phone: true, key: 'mb2k-0a1b2c3d' });
  Array.from({ length: 450 }, (_, n) => conv.note(`step ${n}`));
  conv.submit({ text: 'and then' });
  assert.equal(conv.snapshot().items.some((item) => item.id === first), false, 'gone from the thread');
  const said = (one) => one.snapshot().items.filter((item) => item.text === 'deploy it').length;
  assert.equal(conv.submit({ text: 'deploy it', phone: true, key: 'mb2k-0a1b2c3d' }), first);
  assert.equal(said(conv), 0);
  conv.shutdown();
  const again = make();
  assert.equal(again.submit({ text: 'deploy it', phone: true, key: 'mb2k-0a1b2c3d' }), first);
  assert.equal(said(again), 0);
  again.shutdown();
});

test('the desk: a sentence\'s key is short and plain, and goes with it', () => {
  assert.equal(checkSend({ text: 'hi', key: 'mb2k-0a1b2c3d' }).value.key, 'mb2k-0a1b2c3d');
  assert.equal('key' in checkSend({ text: 'hi' }).value, false);
  [5, '', 'x', 'a b c d e f g', 'k'.repeat(80), '<b>12345678</b>'].forEach((key) => assert.equal(checkSend({ text: 'hi', key }).ok, false, String(key)));
});
