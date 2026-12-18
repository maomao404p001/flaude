const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const spaces = require('../public/spaces.js');
const { actionOf, KEYS } = require('../public/keys.js');
const { createWorkspace } = require('../lib/workspace');
const { createStore } = require('../lib/store');
const { createOthers } = require('../lib/others');
const { checkLayout, checkSpace } = require('../lib/http');
const { tempDir } = require('./fixtures/tmp');

const key = (code, mods = {}) => ({ code, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, ...mods });
const TWO = { 1: { tiles: ['a', 'b'], focus: 'b', full: false }, 3: { tiles: ['c'], focus: 'c', full: true } };

test('spaces: where a tile is, and all of them in order', () => {
  assert.deepEqual(spaces.allTiles(TWO), ['a', 'b', 'c']);
  assert.deepEqual([spaces.spaceOf(TWO, 'c'), spaces.spaceOf(TWO, 'a'), spaces.spaceOf(TWO, 'z')], [3, 1, 0]);
  assert.deepEqual(spaces.at(TWO, 5), { tiles: [], focus: '', full: false });
});

test('spaces: a tile is put after the focused one and focused; dropping it hands the focus back', () => {
  const put = spaces.put({ 1: { tiles: ['a', 'b'], focus: 'a', full: false } }, 1, 'n');
  assert.deepEqual(put[1], { tiles: ['a', 'n', 'b'], focus: 'n', full: false });
  assert.deepEqual(spaces.put(put, 1, 'b')[1].focus, 'b', 'one already there is only focused');
  assert.deepEqual(spaces.put({}, 4, 'x'), { 4: { tiles: ['x'], focus: 'x', full: false } });
  assert.deepEqual(spaces.drop(put, 'n')[1], { tiles: ['a', 'b'], focus: 'a', full: false });
  assert.deepEqual(spaces.drop(TWO, 'c'), { 1: TWO[1] }, 'a workspace with nothing left is gone');
  assert.equal(spaces.drop(TWO, 'z'), TWO);
  assert.equal(TWO[1].tiles.length, 2, 'nothing was changed in place');
});

test('spaces: a tile is sent to another workspace', () => {
  const sent = spaces.send(TWO, 'b', 3);
  assert.deepEqual(sent, { 1: { tiles: ['a'], focus: 'a', full: false }, 3: { tiles: ['c', 'b'], focus: 'b', full: true } });
  assert.deepEqual(spaces.send(TWO, 'c', 7), { 1: TWO[1], 7: { tiles: ['c'], focus: 'c', full: false } });
  assert.equal(spaces.send(TWO, 'a', 1), TWO, 'already there');
});

test('spaces: the page may reorder one workspace, nothing more', () => {
  assert.deepEqual(spaces.relaid(TWO, 1, { tiles: ['b', 'a'], focus: 'a', full: true })[1], { tiles: ['b', 'a'], focus: 'a', full: true });
  assert.equal(spaces.relaid(TWO, 1, { tiles: ['a'], focus: 'a', full: false }), null);
  assert.equal(spaces.relaid(TWO, 1, { tiles: ['a', 'c'], focus: 'a', full: false }), null, 'a tile of another workspace');
  assert.equal(spaces.relaid(TWO, 1, { tiles: ['a', 'b'], focus: 'c', full: false }), null);
  assert.deepEqual(spaces.relaid(TWO, 5, { tiles: [], focus: '', full: false }), TWO, 'an empty workspace has nothing to lay out');
});

test('spaces: focus is each page\'s own; a word from the server moves it only with news this page did not have', () => {
  const server = { tiles: ['a', 'b', 'c'], focus: 'c', full: false };
  const seen = { known: ['a', 'b', 'c'], mine: 'a', asked: false };
  // Another window focused c and then changed the layout: this page stays on a.
  assert.equal(spaces.focusFor(server, seen), 'a');
  // A page that has no focus of its own yet (it has just opened) starts where the server has it.
  assert.equal(spaces.focusFor(server, { ...seen, mine: '' }), 'c');
  // The tile this page had focused was closed (here or in another window), or sent to another workspace.
  assert.equal(spaces.focusFor({ ...server, tiles: ['b', 'c'] }, seen), 'c');
  // Another window opened a tile this page has not seen: it is shown, and focused.
  assert.equal(spaces.focusFor({ tiles: ['a', 'b', 'c', 'd'], focus: 'd', full: false }, seen), 'd');
  // A tile new here that the server did not focus changes nothing.
  assert.equal(spaces.focusFor({ tiles: ['a', 'b', 'c', 'd'], focus: 'c', full: false }, seen), 'a');
  // This page asked for it (opened one from the list that was already a tile, a new tile, a hand-over).
  assert.equal(spaces.focusFor(server, { ...seen, asked: true }), 'c');
  // An empty workspace has no focus.
  assert.equal(spaces.focusFor({ tiles: [], focus: '', full: false }, seen), '');
});

test('spaces: next and previous go round the ones that hold something, and the one being looked at', () => {
  assert.deepEqual([spaces.step(TWO, 1, 1), spaces.step(TWO, 3, 1), spaces.step(TWO, 1, -1)], [3, 1, 3]);
  assert.deepEqual([spaces.step(TWO, 2, 1), spaces.step(TWO, 2, -1)], [3, 1], 'from an empty one');
  assert.equal(spaces.step({}, 4, 1), 4);
});

test('spaces: the foot shows the ones that hold something, the current one, and a dot where something waits', () => {
  const convs = { a: { unreadAt: 0, mode: 'idle' }, b: { unreadAt: 0, mode: 'chat' }, c: { unreadAt: 99, mode: 'chat' } };
  assert.deepEqual(spaces.marks(TWO, 1, convs), [{ n: 1, current: true, dot: 'busy' }, { n: 3, current: false, dot: 'unread' }]);
  assert.deepEqual(spaces.marks(TWO, 2, {}).map((mark) => [mark.n, mark.current]), [[1, false], [2, true], [3, false]]);
});

test('spaces: what was saved is taken only as far as it holds together; the old single desk becomes workspace 1', () => {
  const known = (id) => ['a', 'b', 'c'].includes(id);
  assert.deepEqual(spaces.tidy({ tiles: ['a', 'x', 'b'], focus: 'b', full: true }, known), { space: 1, spaces: { 1: { tiles: ['a', 'b'], focus: 'b', full: true } } });
  const saved = { space: 3, spaces: { 1: { tiles: ['a', 'a'], focus: 'zz' }, 3: { tiles: ['a', 'c'], focus: 'c' }, 12: { tiles: ['b'] }, x: null, 4: { tiles: [] } } };
  assert.deepEqual(spaces.tidy(saved, known), { space: 3, spaces: { 1: { tiles: ['a'], focus: 'a', full: false }, 3: { tiles: ['c'], focus: 'c', full: false } } });
  assert.deepEqual(spaces.tidy(null, known), { space: 1, spaces: {} });
  assert.deepEqual(spaces.tidy({ space: 99, spaces: { 2: { tiles: ['b'], focus: 'b' } } }, known).space, 2);
});

test('keys: Alt+1..9 is a workspace, with Shift it sends the tile there; brackets step; Alt+Y is the type panel', () => {
  assert.deepEqual(actionOf(key('Digit3', { altKey: true })), { name: 'space', n: 3 });
  assert.deepEqual(actionOf(key('Digit9', { altKey: true, shiftKey: true })), { name: 'send', n: 9 });
  assert.deepEqual(actionOf(key('BracketRight', { altKey: true })), { name: 'step', dir: 1 });
  assert.deepEqual(actionOf(key('BracketLeft', { altKey: true })), { name: 'step', dir: -1 });
  assert.deepEqual(actionOf(key('KeyY', { altKey: true })), { name: 'type' });
  // Omarchy's Super+0 is a tenth workspace, which Flaude has not: Alt+0 evens the tiles' sizes instead (test/shares.test.js).
  assert.deepEqual(actionOf(key('Digit0', { altKey: true })), { name: 'even' });
  assert.equal(actionOf(key('Digit3')), null);
  assert.ok(KEYS.some((row) => row.keys === 'Alt+1 … 9' && row.does.includes('工作區')));
  assert.ok(KEYS.some((row) => row.keys === 'Alt+Shift+1 … 9'));
});

function setup(dataDir = tempDir('flaude-spaces-')) {
  const events = [];
  const emit = (type, data) => events.push({ type, data });
  let n = 0;
  let clock = 1000;
  const procs = [];
  const spawnClaude = (opts) => { const proc = { opts, send() {}, interrupt() {}, close() {} }; procs.push(proc); return proc; };
  const ws = createWorkspace({ store: createStore(dataDir), emit, others: createOthers({ emit }), spawnClaude, relayAt: 250000,
    homeDir: 'C:\\home', chatDir: 'C:\\data\\chat', saveBaton: () => 'b.md', sessions: { list: async () => [], load: async () => null },
    newConvId: () => { n += 1; return `c-s${n}`; }, now: () => { clock += 1000; return clock; }, keepImage: () => 'i', saveDelayMs: 0 });
  const reply = (proc, text) => {
    proc.opts.onRow({ type: 'system', subtype: 'init', session_id: 'x' });
    proc.opts.onRow({ type: 'assistant', message: { id: `m${clock}`, content: [{ type: 'text', text }], usage: { input_tokens: 10 } } });
    proc.opts.onRow({ type: 'result', is_error: false, result: text });
  };
  return { ws, events, procs, reply, dataDir };
}

test('workspace: going to another workspace shows its tiles; a new tile opens where you are', () => {
  const t = setup();
  assert.deepEqual([t.ws.snapshot().space, t.ws.snapshot().tiles], [1, ['c-s1']]);
  assert.equal(t.ws.goSpace(2), true);
  assert.deepEqual([t.ws.snapshot().space, t.ws.snapshot().tiles, t.ws.snapshot().focus], [2, [], '']);
  const made = t.ws.newTile({});
  const snap = t.ws.snapshot();
  assert.deepEqual([snap.space, snap.tiles, snap.focus], [2, [made], made]);
  assert.deepEqual(snap.spaces, { 1: { tiles: ['c-s1'], focus: 'c-s1', full: false }, 2: { tiles: [made], focus: made, full: false } });
  assert.deepEqual(Object.keys(snap.convs).sort(), ['c-s1', made], 'the page is given every open tile, not only the ones in view');
  assert.notEqual(snap.convs['c-s1'].slot, snap.convs[made].slot);
  assert.deepEqual([snap.convs['c-s1'].space, snap.convs[made].space], [1, 2]);
  assert.equal(t.ws.goSpace(0), false);
  assert.equal(t.ws.goSpace(10), false);
});

test('workspace: sending the focused tile to another workspace goes there with it', () => {
  const t = setup();
  const second = t.ws.newTile({});
  assert.equal(t.ws.moveTile(second, 4), true);
  const snap = t.ws.snapshot();
  assert.deepEqual([snap.space, snap.tiles, snap.focus], [4, [second], second]);
  assert.deepEqual(snap.spaces[1], { tiles: ['c-s1'], focus: 'c-s1', full: false });
  assert.equal(t.ws.moveTile('c-nope', 2), false);
  assert.equal(t.ws.moveTile(second, 11), false);
});

test('workspace: opening a conversation that is a tile somewhere goes to it instead of making a second tile', async () => {
  const t = setup();
  t.ws.goSpace(3);
  const far = t.ws.newTile({});
  t.ws.goSpace(1);
  const opened = await t.ws.open(far);
  assert.equal(opened.id, far);
  const snap = t.ws.snapshot();
  assert.deepEqual([snap.space, snap.focus, snap.spaces[3].tiles, snap.spaces[1].tiles], [3, far, [far], ['c-s1']]);
});

test('workspace: closing the only tile of a workspace leaves it empty while another holds something', async () => {
  const t = setup();
  t.ws.goSpace(2);
  const made = t.ws.newTile({});
  await t.ws.send(made, { text: '嗨' });
  t.ws.close(made);
  const snap = t.ws.snapshot();
  assert.deepEqual([snap.space, snap.tiles, Object.keys(snap.spaces)], [2, [], ['1']]);
  // With nothing open anywhere, a fresh chat appears where you are.
  t.ws.close('c-s1');
  const after = t.ws.snapshot();
  assert.deepEqual([after.space, after.tiles.length], [2, 1]);
});

test('workspace: an answer on a workspace not being looked at is unread; going there later does not read it, marking does', async () => {
  const t = setup();
  t.ws.setLayout({ space: 1, tiles: ['c-s1'], focus: 'c-s1', full: false, visible: true });
  await t.ws.send('c-s1', { text: '問' });
  t.ws.goSpace(2);
  t.reply(t.procs[0], '答');
  assert.ok(t.ws.snapshot().convs['c-s1'].unreadAt > 0);
  t.ws.goSpace(1);
  assert.ok(t.ws.snapshot().convs['c-s1'].unreadAt > 0);
  t.ws.markRead('c-s1');
  assert.equal(t.ws.snapshot().convs['c-s1'].unreadAt, 0);
});

test('workspace: the page lays out one workspace by its number, and cannot move tiles between them that way', () => {
  const t = setup();
  const second = t.ws.newTile({});
  t.ws.goSpace(2);
  const third = t.ws.newTile({});
  assert.equal(t.ws.setLayout({ space: 1, tiles: [second, 'c-s1'], focus: 'c-s1', full: true, visible: true }), true);
  assert.deepEqual(t.ws.snapshot().spaces[1], { tiles: [second, 'c-s1'], focus: 'c-s1', full: true });
  assert.equal(t.ws.snapshot().space, 2, 'laying out a workspace does not go to it');
  assert.equal(t.ws.setLayout({ space: 2, tiles: [third, second], focus: third, full: false, visible: true }), false);
});

test('workspace: every workspace, the one being looked at, and each focus survive a restart', async () => {
  const t = setup();
  await t.ws.send('c-s1', { text: '一' });
  t.ws.goSpace(5);
  const far = t.ws.newTile({});
  await t.ws.send(far, { text: '五' });
  t.ws.setLayout({ space: 5, tiles: [far], focus: far, full: true, visible: true });
  t.ws.shutdown();
  const again = setup(t.dataDir);
  const snap = again.ws.snapshot();
  assert.deepEqual([snap.space, snap.tiles, snap.focus, snap.full], [5, [far], far, true]);
  assert.deepEqual(snap.spaces[1], { tiles: ['c-s1'], focus: 'c-s1', full: false });
  assert.equal(snap.items['c-s1'][0].text, '一');
});

test('http: a layout may name its workspace and may be empty; a workspace number is 1 to 9', () => {
  assert.deepEqual(checkLayout({ space: 3, tiles: ['c-a'], focus: 'c-a', full: true, visible: true }).value,
    { space: 3, tiles: ['c-a'], focus: 'c-a', full: true, visible: true });
  assert.deepEqual(checkLayout({ tiles: [], focus: '', visible: true }).value, { space: 0, tiles: [], focus: '', full: false, visible: true });
  assert.equal(checkLayout({ space: 12, tiles: ['c-a'], focus: 'c-a' }).ok, false);
  assert.equal(checkLayout({ tiles: ['c-a'], focus: '' }).ok, false);
  assert.deepEqual(checkSpace({ n: 4 }), { ok: true, value: 4 });
  assert.equal(checkSpace({ n: 0 }).ok, false);
  assert.equal(checkSpace({ n: '4' }).ok, false);
  assert.equal(checkSpace({ n: 2.5 }).ok, false);
});
