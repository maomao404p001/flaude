const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const Recall = require('../public/recall.js');
const { createTyped } = require('../lib/typed');
const { create } = require('../app');
const { tempDir } = require('./fixtures/tmp');

test('up brings back what was typed, older each time; down comes back to what was being typed', () => {
  const entries = ['第一句', '第二句', '第三句'];
  let state = Recall.start();
  const go = (dir, current) => { const out = Recall.step(state, entries, dir, current); state = out.state; return out.text; };
  assert.equal(go(-1, '打到一半'), '第三句');
  assert.equal(go(-1, '第三句'), '第二句');
  assert.equal(go(-1, '第二句'), '第一句');
  assert.equal(go(-1, '第一句'), null, 'nothing older: the line stays');
  assert.equal(go(1, '第一句'), '第二句');
  assert.equal(go(1, '第二句'), '第三句');
  assert.equal(go(1, '第三句'), '打到一半', 'back to the draft');
  assert.equal(go(1, '打到一半'), null);
  assert.equal(Recall.step(Recall.start(), [], -1, 'x').text, null, 'nothing was ever typed');
});

test('typing after a recall makes that the new draft', () => {
  const entries = ['舊的'];
  const up = Recall.step(Recall.start(), entries, -1, '');
  const edited = Recall.typed(up.state);
  const again = Recall.step(edited, entries, -1, '舊的，改過');
  assert.equal(again.text, '舊的');
  assert.equal(Recall.step(again.state, entries, 1, '舊的').text, '舊的，改過');
});

test('what is remembered: trimmed, not twice in a row, not without end', () => {
  let list = [];
  list = Recall.add(list, '  嗨  ');
  list = Recall.add(list, '嗨');
  list = Recall.add(list, '');
  list = Recall.add(list, '再一句');
  assert.deepEqual(list, ['嗨', '再一句']);
  const many = Array.from({ length: Recall.MAX + 30 }, (_, n) => `第 ${n} 句`).reduce(Recall.add, []);
  assert.equal(many.length, Recall.MAX);
  assert.equal(many[many.length - 1], `第 ${Recall.MAX + 29} 句`);
  assert.deepEqual(Recall.clean({ tile: ['a', 7, ''], list: 'x', other: ['no'] }), { tile: ['a'], list: [], day: [] });
});

test('in a line of several rows the arrows move the caret first; only at the top row does up recall', () => {
  assert.equal(Recall.atTop('一行', 1), true);
  assert.equal(Recall.atTop('第一行\n第二行', 6), false);
  assert.equal(Recall.atTop('第一行\n第二行', 2), true);
  assert.equal(Recall.atBottom('第一行\n第二行', 2), false);
  assert.equal(Recall.atBottom('第一行\n第二行', 7), true);
});

test('which key recalls: plain arrows in a tile, Ctrl with the arrow where arrows already choose a row', () => {
  const key = (extra) => ({ key: 'ArrowUp', ctrlKey: false, altKey: false, metaKey: false, shiftKey: false, ...extra });
  assert.equal(Recall.dirOf(key({}), 'plain'), -1);
  assert.equal(Recall.dirOf(key({ key: 'ArrowDown' }), 'plain'), 1);
  assert.equal(Recall.dirOf(key({ ctrlKey: true }), 'plain'), -1);
  assert.equal(Recall.dirOf(key({}), 'ctrl'), 0, 'in the list a plain arrow is the list\'s');
  assert.equal(Recall.dirOf(key({ ctrlKey: true }), 'ctrl'), -1);
  assert.equal(Recall.dirOf(key({ altKey: true }), 'plain'), 0);
  assert.equal(Recall.dirOf(key({ key: 'a' }), 'plain'), 0);
});

test('what was typed is kept in the data folder, by line, and survives a start', () => {
  const dir = tempDir('flaude-typed-');
  const typed = createTyped(dir);
  assert.deepEqual(typed.all(), { tile: [], list: [], day: [] });
  typed.add('tile', '格子裡的一句');
  typed.add('list', '清單裡的一句');
  typed.add('nope', '不收');
  assert.deepEqual(createTyped(dir).all(), { tile: ['格子裡的一句'], list: ['清單裡的一句'], day: [] });
  fs.writeFileSync(path.join(dir, 'typed.json'), 'broken');
  assert.deepEqual(createTyped(dir).all(), { tile: [], list: [], day: [] });
});

test('app: the page records a line as it is entered and reads them all back', async () => {
  const app = create({ dataDir: tempDir('flaude-typed-app-'), spawnClaude: () => ({ send() {}, interrupt() {}, close() {} }), checkClaude: async () => 'ok',
    detectModels: async () => ({ names: [], ask: async () => '' }), sessions: { list: async () => [], load: async () => null } });
  await app.ready;
  const server = http.createServer(app.handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const call = async (url, body) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}${url}`, body === undefined ? undefined
      : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return { status: res.status, body: await res.json() };
  };
  try {
    assert.equal((await call('/api/typed', { line: 'day', text: '今天的一句' })).status, 200);
    assert.equal((await call('/api/typed', { line: 'elsewhere', text: 'x' })).status, 400);
    assert.equal((await call('/api/typed', { line: 'day', text: 7 })).status, 400);
    assert.equal((await call('/api/typed', { line: 'day', text: 'x'.repeat(Recall.TEXT_MAX + 1) })).status, 400);
    assert.deepEqual((await call('/api/typed')).body, { tile: [], list: [], day: ['今天的一句'] });
  } finally { app.close(); server.close(); }
});

test('what the data folder has comes first; only what this page typed after it is put behind', () => {
  // The page still holds an old entry the folder has since dropped: it does not come back as the newest.
  assert.deepEqual(Recall.merge(['二', '三', '新的'], ['一', '二', '三']), ['二', '三', '新的']);
  assert.deepEqual(Recall.merge(['二', '三'], ['一', '二', '三', '剛打的']), ['二', '三', '剛打的']);
  assert.deepEqual(Recall.merge([], ['只在這頁']), ['只在這頁']);
  assert.deepEqual(Recall.merge(['甲'], ['乙']), ['甲', '乙'], 'nothing in common: this page\'s are taken as newer');
  // Typed while the server could not be reached, one of them words that were typed before: both are kept.
  assert.deepEqual(Recall.merge(['甲', '乙'], ['甲', '乙', '丙', '甲']), ['甲', '乙', '丙', '甲']);
});

test('pictures that went with a sentence come back with it; the same words sent with other pictures bring none', () => {
  const a = [{ n: 1, type: 'image/png', data: 'AAA' }];
  const b = [{ n: 1, type: 'image/png', data: 'BBB' }];
  const one = Recall.keepPics([], '分析[圖1]', a, 3);
  assert.deepEqual(Recall.picsFor(one, '分析[圖1]'), a);
  assert.deepEqual(Recall.picsFor(one, '別的'), []);
  assert.deepEqual(Recall.picsFor(Recall.keepPics(one, '分析[圖1]', a, 3), '分析[圖1]'), a, 'the same pictures again');
  const two = Recall.keepPics(one, '分析[圖1]', b, 3);
  assert.deepEqual(Recall.picsFor(two, '分析[圖1]'), [], 'which picture is not known: none is sent by mistake');
  assert.deepEqual(Recall.picsFor(Recall.keepPics(two, '分析[圖1]', a, 3), '分析[圖1]'), []);
  const many = ['1', '2', '3', '4'].reduce((list, text) => Recall.keepPics(list, text, a, 3), []);
  assert.deepEqual(many.map((entry) => entry.typed), ['2', '3', '4']);
  assert.equal(Recall.keepPics(one, '沒有圖', [], 3), one);
});
