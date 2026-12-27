/**
 * Tiles of different sizes: dwindle's splits each with its own share, a row's columns each with its own
 * width, and the walks along a row of uneven columns. Kept per workspace and layout in the workspace file.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { dwindle, dividers, moveDivider, edgeSplit, columns, columnWidths, firstFor, stepAlong, MIN } = require('../public/layout.js');
const Spaces = require('../public/spaces.js');
const { tempDir } = require('./fixtures/tmp');

const BOX = { w: 1200, h: 800 };
const round = (rects) => rects.map((r) => [r.x, r.y, r.w, r.h].map(Math.round));

test('shares: dwindle with no shares is as it was; a share moves its split, never below the least size', () => {
  assert.deepEqual(round(dwindle(3, BOX)), [[0, 0, 600, 800], [600, 0, 600, 400], [600, 400, 600, 400]]);
  assert.deepEqual(round(dwindle(3, BOX, [0.7])), [[0, 0, 840, 800], [840, 0, 360, 400], [840, 400, 360, 400]]);
  assert.deepEqual(round(dwindle(3, BOX, [undefined, 0.25])), [[0, 0, 600, 800], [600, 0, 600, 200], [600, 200, 600, 600]]);
  const squeezed = round(dwindle(2, BOX, [0.02]));
  assert.equal(squeezed[0][2], MIN.w, 'no tile thinner than the least width');
  assert.equal(round(dwindle(2, BOX, [0.99]))[1][2], MIN.w);
});

test('shares: the gaps are the splits; moving one moves that split only, and a tile\'s edge is the split it shares', () => {
  const lines = dividers(3, BOX, []);
  assert.deepEqual(lines.map((d) => [d.split, d.axis, Math.round(d.pos)]), [[0, 'x', 600], [1, 'y', 400]]);
  assert.deepEqual(moveDivider(3, BOX, [], 0, 120).map((r) => r && Math.round(r * 1000)), [600]);
  assert.deepEqual(moveDivider(3, BOX, [], 1, -100), [undefined, 0.375]);
  // Tile 0's right edge is split 0; tile 1's left edge is split 0 too, its bottom edge split 1; tile 2's top is split 1.
  assert.equal(edgeSplit(3, BOX, [], 0, 'right'), 0);
  assert.equal(edgeSplit(3, BOX, [], 0, 'left'), -1, 'the page\'s edge does not move');
  assert.equal(edgeSplit(3, BOX, [], 1, 'left'), 0);
  assert.equal(edgeSplit(3, BOX, [], 1, 'bottom'), 1);
  assert.equal(edgeSplit(3, BOX, [], 2, 'top'), 1);
  assert.equal(edgeSplit(3, BOX, [], 2, 'right'), -1);
  assert.equal(edgeSplit(1, BOX, [], 0, 'right'), -1, 'one tile: nothing to share');
});

test('shares: a row\'s columns take their own widths; fewer than a screen\'s worth still fill it', () => {
  assert.deepEqual(columnWidths(4, BOX, 2, []), [600, 600, 600, 600]);
  assert.deepEqual(columnWidths(4, BOX, 2, [1.5, undefined, 0.5]), [900, 600, 300, 600]);
  assert.deepEqual(columnWidths(2, BOX, 3, [2, 1]), [800, 400], 'fewer than three: the whole width, in their proportions');
  assert.equal(columnWidths(3, BOX, 2, [0.05])[0], MIN.w);
  const placed = columns(4, BOX, { first: 1, cols: 2, widths: [900, 600, 300, 600] });
  assert.deepEqual(placed.map((r) => [r.x, r.w, r.off]), [[-900, 900, true], [0, 600, false], [600, 300, false], [900, 600, true]]);
  // A column made narrower leaves room the next one only partly fills: that part is shown, not empty desk.
  assert.deepEqual(placed.map((r) => r.part), [false, false, false, true]);
  assert.deepEqual(columns(4, BOX, { first: 0, cols: 2 }).map((r) => r.part), [false, false, false, false], 'even columns: none in part');
});

test('shares: with uneven columns, focus still brings its column fully into view and moves the row no further', () => {
  const widths = [900, 600, 300, 600];
  const fit = { widths, w: BOX.w };
  assert.equal(firstFor(0, 0, 4, 2, fit), 0);
  assert.equal(firstFor(0, 1, 4, 2, fit), 1, '900 + 600 do not fit: the row slides to show column 1');
  assert.equal(firstFor(1, 2, 4, 2, fit), 1, '600 + 300 fit: nothing moves');
  assert.equal(firstFor(1, 3, 4, 2, fit), 2, '300 + 600 fit from column 2');
  assert.equal(firstFor(3, 0, 4, 2, fit), 0);
  assert.equal(firstFor(9, -1, 4, 2, fit), 2, 'no further than showing the last column whole');
  // Equal widths given as widths: the same answers as without.
  const even = { widths: [600, 600, 600, 600, 600, 600], w: BOX.w };
  [[4, 3], [4, 5], [3, 4], [3, 5], [0, 5], [9, -1]].forEach(([prev, focus]) => assert.equal(firstFor(prev, focus, 6, 2, even), firstFor(prev, focus, 6, 2)));
});

test('shares: the owner\'s walks along a row, with even and with uneven columns', () => {
  const walk = (start, dir, presses, fit) => {
    let at = start;
    const seen = [];
    for (let i = 0; i < presses; i += 1) { at = stepAlong(at.first, at.focus, 4, 2, dir, fit); seen.push(`${at.first}:${at.focus}`); }
    return seen.join(' ');
  };
  const even = { widths: [600, 600, 600, 600], w: BOX.w };
  assert.equal(walk({ first: 0, focus: 0 }, 'right', 6, even), '0:1 1:1 1:2 2:2 2:3 2:3');
  assert.equal(walk({ first: 2, focus: 3 }, 'left', 6, even), '2:2 1:2 1:1 0:1 0:0 0:0');
  const uneven = { widths: [900, 600, 300, 600], w: BOX.w };
  // 900 alone fills most of the screen: column 1 is out of view, so the first press slides, the next moves focus.
  // 900 leaves no room for column 1 beside it: sliding would hide the focused column, so focus moves on at once.
  assert.equal(walk({ first: 0, focus: 0 }, 'right', 6, uneven), '1:1 1:2 2:2 2:3 2:3 2:3');
  assert.equal(walk({ first: 2, focus: 3 }, 'left', 6, uneven), '2:2 1:2 1:1 0:0 0:0 0:0');
  // One column to a screen: each press is the next column, never a slide that leaves focus out of view.
  const single = (start, dir) => { let at = start; const seen = []; for (let i = 0; i < 4; i += 1) { at = stepAlong(at.first, at.focus, 4, 1, dir); seen.push(`${at.first}:${at.focus}`); } return seen.join(' '); };
  assert.equal(single({ first: 0, focus: 0 }, 'right'), '1:1 2:2 3:3 3:3');
  assert.equal(single({ first: 3, focus: 3 }, 'left'), '2:2 1:1 0:0 0:0');
});

test('shares: kept per workspace and layout, by tile; only real numbers in range, and even ones are not kept', () => {
  let sizes = {};
  sizes = Spaces.withShares(sizes, 2, 'tiling', { 'c-aaaaaaaaaaaa': 0.7, 'c-bbbbbbbbbbbb': 0.5 });
  assert.deepEqual(sizes, { 2: { tiling: { 'c-aaaaaaaaaaaa': 0.7 } } }, 'one half is the usual: not kept');
  sizes = Spaces.withShares(sizes, 2, 'scroll', { 'c-aaaaaaaaaaaa': 1.5 });
  assert.deepEqual(Spaces.sharesOf(sizes, 2, 'scroll'), { 'c-aaaaaaaaaaaa': 1.5 });
  assert.deepEqual(Spaces.sharesOf(sizes, 3, 'tiling'), {});
  assert.deepEqual(Spaces.withShares(sizes, 2, 'tiling', {}), { 2: { scroll: { 'c-aaaaaaaaaaaa': 1.5 } } }, 'even again: gone');
  assert.equal(Spaces.withShares(sizes, 2, 'tiling', { 'c-aaaaaaaaaaaa': 7 }), sizes, 'out of range: refused');
  assert.equal(Spaces.withShares(sizes, 2, 'tiling', { '../x': 0.6 }), sizes, 'not a tile: refused');
  assert.equal(Spaces.withShares(sizes, 12, 'tiling', {}), sizes);
  const tidy = Spaces.tidySizes({ 2: { tiling: { 'c-aaaaaaaaaaaa': 0.7, 'c-gone00000000': 0.6, bad: 1 }, weird: {} }, x: {} }, { 2: { tiles: ['c-aaaaaaaaaaaa'] } });
  assert.deepEqual(tidy, { 2: { tiling: { 'c-aaaaaaaaaaaa': 0.7 } } }, 'only the tiles still on that workspace');
});

test('shares: the workspace keeps them, tells every page, forgets a closed tile\'s, and has them after a restart', () => {
  const { createWorkspace } = require('../lib/workspace');
  const { createStore } = require('../lib/store');
  const { createOthers } = require('../lib/others');
  const { checkSizes } = require('../lib/http');
  const fs = require('fs');
  const os = require('os');
  const path = require('path');
  const boot = (dataDir) => {
    const events = [];
    const emit = (type, data) => events.push({ type, data });
    let seq = 0;
    const ws = createWorkspace({ store: createStore(dataDir), emit, others: createOthers({ emit }), spawnClaude: () => ({ send() {}, interrupt() {}, close() {} }), relayAt: 250000,
      homeDir: 'C:\\home', chatDir: 'C:\\data\\chat', saveBaton: () => 'b.md', sessions: { list: async () => [], load: async () => null },
      newConvId: () => { seq += 1; return `c-m${seq}${dataDir.length}`; }, keepImage: () => 'i', saveDelayMs: 0 });
    return { ws, events };
  };
  const dataDir = tempDir('flaude-shares-');
  const t = boot(dataDir);
  const a = t.ws.newTile();
  const b = t.ws.newTile();
  assert.equal(t.ws.setSizes({ n: 1, layout: 'tiling', shares: { [a]: 0.7 } }), true);
  assert.equal(t.ws.setSizes({ n: 1, layout: 'tiling', shares: { 'c-elsewhere': 0.7 } }), false, 'a tile not on that workspace');
  assert.deepEqual(t.ws.snapshot().sizes, { 1: { tiling: { [a]: 0.7 } } });
  assert.deepEqual(t.events.filter((e) => e.type === 'workspace').pop().data.sizes, { 1: { tiling: { [a]: 0.7 } } });
  t.ws.shutdown();
  const again = boot(dataDir);
  assert.deepEqual(again.ws.snapshot().sizes, { 1: { tiling: { [a]: 0.7 } } });
  again.ws.close(a);
  assert.deepEqual(again.ws.snapshot().sizes, {}, 'closed: its size goes with it');
  assert.ok(b);
  assert.deepEqual(checkSizes({ n: 2, layout: 'scroll', shares: { 'c-abc': 1.5 } }), { ok: true, value: { n: 2, layout: 'scroll', shares: { 'c-abc': 1.5 } } });
  assert.equal(checkSizes({ n: 2, layout: 'spiral', shares: {} }).ok, false);
  assert.equal(checkSizes({ n: 2, layout: 'tiling', shares: [] }).ok, false);
});

test('shares: Omarchy\'s resize keys with Alt, and Alt+0 back to even; nothing Flaude already had is taken', () => {
  const { actionOf, KEYS } = require('../public/keys.js');
  const key = (code, mods = {}) => ({ code, altKey: true, ctrlKey: false, metaKey: false, shiftKey: false, ...mods });
  assert.deepEqual(actionOf(key('Minus')), { name: 'size', axis: 'x', px: -100 }, 'Super+- : resizeactive -100 0');
  assert.deepEqual(actionOf(key('Equal')), { name: 'size', axis: 'x', px: 100 });
  assert.deepEqual(actionOf(key('Minus', { shiftKey: true })), { name: 'size', axis: 'y', px: -100 });
  assert.deepEqual(actionOf(key('Equal', { shiftKey: true })), { name: 'size', axis: 'y', px: 100 });
  assert.deepEqual(actionOf(key('Digit0')), { name: 'even' });
  assert.equal(actionOf(key('Minus', { altKey: false })), null);
  assert.equal(actionOf(key('Minus', { ctrlKey: true })), null, 'Ctrl+Alt is AltGr');
  ['Alt+- / Alt+=', 'Alt+Shift+- / Alt+Shift+=', 'Alt+0', 'Alt + 左鍵拖', 'Alt + 右鍵拖'].forEach((keys) => assert.ok(KEYS.some((row) => row.keys === keys), keys));
});

test('shares: a press in the gap between tiles finds that gap; in a row, the gap after each column on the screen', () => {
  const { gapAt, rowDividers } = require('../public/layout.js');
  const lines = dividers(3, BOX, []);
  assert.equal(gapAt(lines, { x: 603, y: 300 }, 8).split, 0);
  assert.equal(gapAt(lines, { x: 900, y: 396 }, 8).split, 1);
  assert.equal(gapAt(lines, { x: 300, y: 400 }, 8), null, 'split 1 runs only across the right half');
  assert.equal(gapAt(lines, { x: 640, y: 300 }, 8), null);
  const placed = columns(3, BOX, { first: 0, cols: 2, widths: [800, 400, 600] });
  assert.deepEqual(rowDividers(placed, BOX).map((d) => [d.column, d.pos]), [[0, 800]], 'only gaps on the screen');
});

test('shares: an edge moved by a key or a drag: a split in tiling, the column\'s own width in a row', () => {
  const { resizeEdge, resizeKey, sharesMap } = require('../public/layout.js');
  const tiling = { layout: 'tiling', count: 3, box: BOX, cols: 2 };
  // Alt+= on tile 0: its right edge moves 100 to the right.
  assert.equal(Math.round(resizeKey({ ...tiling, base: [], index: 0, axis: 'x', px: 100 })[0] * 1200), 700);
  // Alt+= on tile 2 (right column, bottom): no right edge of its own, so its left edge moves 100 to the left.
  assert.equal(Math.round(resizeKey({ ...tiling, base: [], index: 2, axis: 'x', px: 100 })[0] * 1200), 500);
  // Alt+Shift+= on tile 1 (top right): its bottom edge goes down 100.
  assert.equal(Math.round(resizeKey({ ...tiling, base: [], index: 1, axis: 'y', px: 100 })[1] * 800), 500);
  assert.equal(resizeKey({ ...tiling, count: 1, base: [], index: 0, axis: 'x', px: 100 }), null, 'alone: nothing to share with');
  const row = { layout: 'scroll', count: 4, box: BOX, cols: 2 };
  assert.deepEqual(resizeKey({ ...row, base: [], index: 1, axis: 'x', px: 100 }).map((f) => f && Math.round(f * 600)), [undefined, 700]);
  assert.equal(resizeKey({ ...row, base: [], index: 1, axis: 'y', px: 100 }), null, 'a column is the whole height');
  assert.deepEqual(resizeEdge({ ...row, base: [], index: 0, side: 'left', delta: -60 }).map((f) => f && Math.round(f * 600)), [660], 'its left edge out: wider');
  assert.deepEqual(sharesMap(['c-a', 'c-b', 'c-c'], [0.99, undefined, 0.3], 'tiling'), { 'c-a': 0.95, 'c-c': 0.3 }, 'kept in range, by tile');
  assert.deepEqual(sharesMap(['c-a'], [9], 'scroll'), { 'c-a': 4 });
});
