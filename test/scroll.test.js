const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { arrange, columns, firstFor, neighbour } = require('../public/layout.js');
const spaces = require('../public/spaces.js');
const { actionOf, KEYS, HINTS } = require('../public/keys.js');
const { createWorkspace } = require('../lib/workspace');
const { createStore } = require('../lib/store');
const { createOthers } = require('../lib/others');
const { checkMode } = require('../lib/http');
const { tempDir } = require('./fixtures/tmp');

const key = (code, mods = {}) => ({ code, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, ...mods });
const BOX = { w: 1200, h: 800 };

test('scroll: columns stand in a row, full height, as many to a screen as asked for', () => {
  const two = columns(4, BOX, { first: 0, cols: 2 });
  assert.deepEqual(two.map((rect) => [rect.x, rect.y, rect.w, rect.h]), [[0, 0, 600, 800], [600, 0, 600, 800], [1200, 0, 600, 800], [1800, 0, 600, 800]]);
  assert.deepEqual(two.map((rect) => rect.off), [false, false, true, true]);
  assert.ok(two.every((rect) => rect.hidden === false), 'a column off the screen is still laid out, so an answer keeps streaming into it');
  const three = columns(4, BOX, { first: 1, cols: 3 });
  assert.deepEqual(three.map((rect) => rect.x), [-400, 0, 400, 800]);
  assert.deepEqual(three.map((rect) => rect.off), [true, false, false, false]);
  assert.deepEqual(columns(5, BOX, { first: 3, cols: 1 }).map((rect) => rect.x), [-3600, -2400, -1200, 0, 1200]);
});

test('scroll: fewer columns than asked for share the whole width', () => {
  assert.deepEqual(columns(1, BOX, { first: 0, cols: 3 }).map((rect) => [rect.x, rect.w, rect.off]), [[0, 1200, false]]);
  assert.deepEqual(columns(2, BOX, { first: 0, cols: 3 }).map((rect) => rect.w), [600, 600]);
  assert.deepEqual(columns(0, BOX, { first: 0, cols: 2 }), []);
});

test('scroll: the strip moves only as far as it must to show the focused column, one column at a time', () => {
  const view = (first, count, cols) => Array.from({ length: Math.min(count, cols) }, (_, i) => first + i + 1);
  // Six tiles, two shown, the view at [5 6] with 5 focused: left brings 4 in at the left, and 5 is then on the right.
  assert.deepEqual(view(firstFor(4, 3, 6, 2), 6, 2), [4, 5]);
  // To a tile already in view: nothing moves.
  assert.equal(firstFor(4, 5, 6, 2), 4);
  assert.equal(firstFor(3, 4, 6, 2), 3);
  // Out of view on the right: it becomes the rightmost column.
  assert.deepEqual(view(firstFor(3, 5, 6, 2), 6, 2), [5, 6]);
  // Walking 6 to 1 and 1 to 6, each step moves the strip by one column at most.
  [2, 3].forEach((cols) => {
    let first = firstFor(0, 5, 6, cols);
    assert.equal(first, 6 - cols, 'the last tile stands at the right edge');
    for (let focus = 4; focus >= 0; focus -= 1) {
      const next = firstFor(first, focus, 6, cols);
      assert.ok(first - next === 0 || first - next === 1, `left to ${focus + 1} with ${cols} columns`);
      assert.ok(focus >= next && focus < next + cols, 'the focused one is in view');
      first = next;
    }
    assert.equal(first, 0);
    for (let focus = 1; focus <= 5; focus += 1) {
      const next = firstFor(first, focus, 6, cols);
      assert.ok(next - first === 0 || next - first === 1, `right to ${focus + 1} with ${cols} columns`);
      assert.ok(focus >= next && focus < next + cols);
      first = next;
    }
    assert.equal(first, 6 - cols);
  });
  // A jump (from the list, a notice): still the least movement, to the nearer edge.
  assert.deepEqual(view(firstFor(0, 4, 7, 3), 7, 3), [3, 4, 5]);
  assert.deepEqual(view(firstFor(4, 1, 7, 3), 7, 3), [2, 3, 4]);
  // No empty space at either end: a tile closed at the end pulls the view back.
  assert.equal(firstFor(4, 4, 5, 2), 3);
  assert.equal(firstFor(4, 0, 1, 2), 0);
  assert.equal(firstFor(7, -1, 0, 2), 0);
  assert.deepEqual(view(firstFor(0, 1, 2, 3), 2, 3), [1, 2]);
  assert.equal(firstFor(2, -1, 5, 2), 2, 'nothing focused: the view stays where it was');
  assert.equal(firstFor(9, -1, 5, 2), 3);
});

test('scroll: the page arranges by the layout of the workspace; filled or narrow, one tile shows in either', () => {
  const scroll = arrange(3, BOX, { focus: 2, layout: 'scroll', cols: 2, first: 1 });
  assert.deepEqual(scroll.map((rect) => [rect.x, rect.w, rect.off]), [[-600, 600, true], [0, 600, false], [600, 600, false]]);
  const tiling = arrange(3, BOX, { focus: 2, layout: 'tiling' });
  assert.deepEqual(tiling.map((rect) => rect.w), [600, 600, 600]);
  assert.deepEqual(tiling.map((rect) => rect.h), [800, 400, 400]);
  assert.deepEqual(arrange(3, BOX, { focus: 1, full: true, layout: 'scroll', cols: 2, first: 0 }).map((rect) => rect.hidden), [true, false, true]);
  assert.deepEqual(arrange(3, { w: 500, h: 800 }, { focus: 0, layout: 'scroll', cols: 3, first: 0 }).map((rect) => rect.hidden), [false, true, true]);
});

test('scroll: left and right go along the row, onto columns off the screen too, and stop at the ends', () => {
  const rects = columns(4, BOX, { first: 0, cols: 2 });
  assert.equal(neighbour(rects, 1, 'right'), 2);
  assert.equal(neighbour(rects, 2, 'left'), 1);
  assert.equal(neighbour(rects, 0, 'left'), 0);
  assert.equal(neighbour(rects, 3, 'right'), 3);
  assert.equal(neighbour(rects, 1, 'up'), 1);
});

test('modes: a workspace is tiling with two columns until told otherwise, and only what differs is kept', () => {
  assert.deepEqual(spaces.modeOf({}, 3), { layout: 'tiling', cols: 2 });
  const scrolling = spaces.withMode({}, 3, { layout: 'scroll' });
  assert.deepEqual(scrolling, { 3: { layout: 'scroll', cols: 2 } });
  assert.deepEqual(spaces.withMode(scrolling, 3, { cols: 3 }), { 3: { layout: 'scroll', cols: 3 } });
  assert.deepEqual(spaces.withMode(scrolling, 3, { layout: 'tiling' }), {}, 'back to the default: nothing to remember');
  assert.equal(spaces.withMode(scrolling, 3, { layout: 'floating' }), scrolling);
  assert.equal(spaces.withMode(scrolling, 3, { cols: 4 }), scrolling);
  assert.equal(spaces.withMode(scrolling, 12, { cols: 1 }), scrolling);
  assert.deepEqual([spaces.nextLayout('tiling'), spaces.nextLayout('scroll')], ['scroll', 'tiling']);
  assert.deepEqual([spaces.nextCols(1), spaces.nextCols(2), spaces.nextCols(3)], [2, 3, 1]);
  assert.deepEqual(spaces.tidyModes({ 2: { layout: 'scroll', cols: 3 }, 4: { layout: 'nope', cols: 9 }, 11: { layout: 'scroll', cols: 1 }, 5: null }),
    { 2: { layout: 'scroll', cols: 3 } });
  assert.deepEqual(spaces.tidyModes(undefined), {});
});

test('bar: the first five numbers are always there, as on Omarchy\'s bar, with any further one that holds something', () => {
  const held = { 1: { tiles: ['a'], focus: 'a', full: false }, 7: { tiles: ['b'], focus: 'b', full: false } };
  const convs = { a: { unreadAt: 0, mode: 'idle' }, b: { unreadAt: 5, mode: 'idle' } };
  const bar = spaces.bar(held, 2, convs, { 2: { layout: 'scroll', cols: 3 } });
  assert.deepEqual(bar.map((one) => one.n), [1, 2, 3, 4, 5, 7]);
  assert.deepEqual(bar.map((one) => one.occupied), [true, false, false, false, false, true]);
  assert.deepEqual(bar[1], { n: 2, current: true, occupied: false, dot: '', layout: 'scroll', cols: 3, name: '', given: false });
  assert.deepEqual(bar[5], { n: 7, current: false, occupied: true, dot: 'unread', layout: '', cols: 0, name: '', given: false });
  assert.deepEqual(spaces.bar({}, 9, {}, {}).map((one) => one.n), [1, 2, 3, 4, 5, 9]);
  assert.equal(spaces.bar({}, 1, {}, {})[0].layout, 'tiling');
});

test('keys: Alt+L changes the layout as Super+L does in Omarchy, Alt+D the columns; the arrows alone move among tiles', () => {
  assert.deepEqual(actionOf(key('KeyL', { altKey: true })), { name: 'layout' });
  assert.deepEqual(actionOf(key('KeyD', { altKey: true })), { name: 'cols' });
  assert.deepEqual(actionOf(key('KeyH', { altKey: true })), { name: 'time' }, 'H is the hours (the time sheet), not a direction');
  assert.deepEqual(actionOf(key('KeyK', { altKey: true })), { name: 'kit' }, 'K is what is installed, not a direction');
  assert.deepEqual(actionOf(key('KeyJ', { altKey: true })), { name: 'day' }, "J is the day's sheet, not a direction");
  assert.deepEqual(actionOf(key('ArrowRight', { altKey: true })), { name: 'focus', dir: 'right' });
  assert.deepEqual(actionOf(key('ArrowLeft', { altKey: true, shiftKey: true })), { name: 'swap', dir: 'left' });
  assert.ok(KEYS.some((row) => row.keys === 'Alt+L'));
  assert.ok(KEYS.some((row) => row.keys === 'Alt+D'));
  assert.ok(KEYS.some(({ keys }) => keys.includes('Alt+L')));
});

function setup(dataDir = tempDir('flaude-scroll-')) {
  const events = [];
  const emit = (type, data) => events.push({ type, data });
  const spawnClaude = () => ({ send() {}, interrupt() {}, close() {} });
  let seq = 0;
  const ws = createWorkspace({ store: createStore(dataDir), emit, others: createOthers({ emit }), spawnClaude, relayAt: 250000,
    homeDir: 'C:\\home', chatDir: 'C:\\data\\chat', saveBaton: () => 'b.md', sessions: { list: async () => [], load: async () => null },
    newConvId: () => { seq += 1; return `c-m${seq}`; }, keepImage: () => 'i', saveDelayMs: 0 });
  return { ws, events, dataDir };
}

test('workspace: the layout and the columns belong to one workspace, are announced, and survive a restart', () => {
  const t = setup();
  assert.deepEqual(t.ws.snapshot().modes, {});
  assert.equal(t.ws.setMode({ layout: 'scroll' }), true);
  t.ws.goSpace(4);
  assert.equal(t.ws.setMode({ layout: 'scroll', cols: 3 }), true);
  assert.equal(t.ws.setMode({ n: 6, cols: 1 }), true, 'an empty workspace remembers too');
  assert.equal(t.ws.setMode({ layout: 'spiral' }), false);
  assert.deepEqual(t.ws.snapshot().modes, { 1: { layout: 'scroll', cols: 2 }, 4: { layout: 'scroll', cols: 3 }, 6: { layout: 'tiling', cols: 1 } });
  const told = t.events.filter((event) => event.type === 'workspace').pop();
  assert.deepEqual(told.data.modes[4], { layout: 'scroll', cols: 3 });
  t.ws.shutdown();
  const again = setup(t.dataDir);
  assert.deepEqual(again.ws.snapshot().modes, { 1: { layout: 'scroll', cols: 2 }, 4: { layout: 'scroll', cols: 3 }, 6: { layout: 'tiling', cols: 1 } });
});

test('http: a mode names a layout, a number of columns, or both; and may name its workspace', () => {
  assert.deepEqual(checkMode({ layout: 'scroll' }), { ok: true, value: { n: 0, layout: 'scroll' } });
  assert.deepEqual(checkMode({ n: 3, cols: 3 }), { ok: true, value: { n: 3, cols: 3 } });
  assert.deepEqual(checkMode({ layout: 'tiling', cols: 1 }), { ok: true, value: { n: 0, layout: 'tiling', cols: 1 } });
  assert.equal(checkMode({}).ok, false);
  assert.equal(checkMode({ layout: 'floating' }).ok, false);
  assert.equal(checkMode({ cols: 4 }).ok, false);
  assert.equal(checkMode({ cols: '2' }).ok, false);
  assert.equal(checkMode({ n: 10, cols: 2 }).ok, false);
});

test('focus follows the pointer only when the pointer itself has moved, and not in the middle of a drag', () => {
  const { pointerMoved } = require('../public/layout.js');
  const at = { x: 100, y: 100 };
  assert.equal(pointerMoved(at, { x: 100, y: 100 }, 0), false, 'the layout shifted under a still pointer');
  assert.equal(pointerMoved(at, { x: 102, y: 101 }, 0), false, 'a tremble is not a move');
  assert.equal(pointerMoved(at, { x: 106, y: 100 }, 0), true);
  assert.equal(pointerMoved(at, { x: 100, y: 95 }, 0), true);
  assert.equal(pointerMoved(at, { x: 300, y: 100 }, 1), false, 'a button is down: a selection is being dragged');
  assert.equal(pointerMoved(null, { x: 300, y: 100 }, 0), false, 'first sight of the pointer: where it rests is not a move');
});

// As it went wrong in real use: four tiles, two columns, a hand resting on the mouse while the keys move.
test('a pointer resting in a tile does not take focus back when the keys moved it, however the hand trembles', () => {
  const { arrange, firstFor, tileAt, pointerTakes } = require('../public/layout.js');
  const box = { w: 1200, h: 800 };
  const place = (first) => arrange(4, box, { layout: 'scroll', cols: 2, first });
  // [3* 4], the pointer over the right column (tile 4). Left: the row slides to [2* 3] and tile 3 is under the pointer.
  const rest = { x: 900, y: 400 };
  const first = firstFor(2, 1, 4, 2);
  assert.equal(first, 1);
  const home = tileAt(place(first), rest);
  assert.equal(home, 2, 'the third tile slid under the still pointer');
  const tremble = { x: 905, y: 406 };
  assert.equal(pointerTakes({ anchor: rest, pos: tremble, buttons: 0, home, over: tileAt(place(first), tremble), focus: 1 }), false,
    'eleven pixels inside the tile it rests in: focus stays where the key put it');
  // [1* 2], the pointer over the left column (tile 1). Right: focus goes to 2 with nothing sliding.
  const left = { x: 300, y: 400 };
  const moved = { x: 340, y: 430 };
  assert.equal(pointerTakes({ anchor: left, pos: moved, buttons: 0, home: tileAt(place(0), left), over: tileAt(place(0), moved), focus: 1 }), false);
});

test('the pointer takes focus when it crosses into another tile, and a tile is found by where it is placed', () => {
  const { arrange, tileAt, pointerTakes } = require('../public/layout.js');
  const box = { w: 1200, h: 800 };
  const placed = arrange(4, box, { layout: 'scroll', cols: 2, first: 1 });
  assert.equal(tileAt(placed, { x: 100, y: 100 }), 1);
  assert.equal(tileAt(placed, { x: 700, y: 100 }), 2);
  assert.equal(tileAt(placed, { x: 5000, y: 100 }), -1);
  assert.equal(tileAt(arrange(3, box, { focus: 1, full: true }), { x: 100, y: 100 }), 1, 'filled: only the tile that shows');
  const from = { x: 590, y: 100 };
  const into = { x: 610, y: 100 };
  assert.equal(pointerTakes({ anchor: from, pos: into, buttons: 0, home: 1, over: 2, focus: 1 }), true);
  assert.equal(pointerTakes({ anchor: from, pos: into, buttons: 1, home: 1, over: 2, focus: 1 }), false, 'a drag');
  assert.equal(pointerTakes({ anchor: from, pos: { x: 601, y: 100 }, buttons: 0, home: 1, over: 2, focus: 1 }), true,
    'crossing the edge is the move: it need not be a long one');
  assert.equal(pointerTakes({ anchor: from, pos: from, buttons: 0, home: 1, over: 2, focus: 1 }), false, 'a still pointer never takes it');
  assert.equal(pointerTakes({ anchor: from, pos: into, buttons: 0, home: 1, over: -1, focus: 1 }), false);
  assert.equal(pointerTakes({ anchor: from, pos: into, buttons: 0, home: -1, over: 2, focus: 1 }), true, 'it came in from outside the tiles');
  assert.equal(pointerTakes({ anchor: null, pos: into, buttons: 0, home: -1, over: 2, focus: 1 }), false, 'first sight of the pointer');
});

test('where each left-to-right row was slid to is kept across a reload, and a damaged note is ignored', () => {
  const { firstsFrom } = require('../public/layout.js');
  assert.deepEqual(firstsFrom('{"1":2,"4":0}'), { 1: 2, 4: 0 });
  assert.deepEqual(firstsFrom(''), {});
  assert.deepEqual(firstsFrom('not json'), {});
  assert.deepEqual(firstsFrom('[1,2]'), {});
  assert.deepEqual(firstsFrom('{"1":-3,"2":"x","12":1,"3":1.5,"5":4}'), { 5: 4 }, 'only a workspace number with a whole column');
});

test('a pointer that follows the keys into the focused tile rests there: going back to the tile it left takes focus', () => {
  const { pointerTakes, restsIn } = require('../public/layout.js');
  // The pointer rested in tile 0, the keys moved focus to tile 1, the pointer went after it.
  const home = restsIn({ home: 0, over: 1, focus: 1 });
  assert.equal(home, 1);
  assert.equal(pointerTakes({ anchor: { x: 700, y: 100 }, pos: { x: 500, y: 100 }, buttons: 0, home, over: 0, focus: 1 }), true);
  assert.equal(restsIn({ home: 0, over: 0, focus: 1 }), 0, 'still in the tile the keys left');
  assert.equal(restsIn({ home: 0, over: -1, focus: 1 }), 0, 'between or beside the tiles');
});

test('a key along the row: focus moves while the next tile is in view, else the row slides one column and focus stays', () => {
  const { stepAlong } = require('../public/layout.js');
  const walk = (start, dir, presses) => {
    let at = start;
    const seen = [];
    for (let i = 0; i < presses; i += 1) { at = stepAlong(at.first, at.focus, 4, 2, dir); seen.push(`${at.first}:${at.focus}`); }
    return seen.join(' ');
  };
  // [1* 2] -> [1 2*] -> [2* 3] -> [2 3*] -> [3* 4] -> [3 4*] -> stays
  assert.equal(walk({ first: 0, focus: 0 }, 'right', 6), '0:1 1:1 1:2 2:2 2:3 2:3');
  // [3 4*] -> [3* 4] -> [2 3*] -> [2* 3] -> [1 2*] -> [1* 2] -> stays
  assert.equal(walk({ first: 2, focus: 3 }, 'left', 6), '2:2 1:2 1:1 0:1 0:0 0:0');
});
