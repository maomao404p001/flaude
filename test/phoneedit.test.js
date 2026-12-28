/** A picture edited on the phone before it is sent (public/phoneedit.js): the crop, the size and the marks' shapes. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { fit, clampRect, outSize, grabOf, dragCrop, arrowHead, tooSmall, markAt, SIZES } = require('../public/phoneedit.js');

test('the whole picture fits the stage, centred along the side with room to spare', () => {
  assert.deepEqual(fit(2000, 1000, 400, 400), { scale: 0.2, x: 0, y: 100 });
  assert.deepEqual(fit(1000, 2000, 400, 400), { scale: 0.2, x: 100, y: 0 });
});

test('a crop stays inside the picture, the right way round, and never smaller than 16 px', () => {
  assert.deepEqual(clampRect({ x: -50, y: -10, w: 300, h: 120 }, 200, 100), { x: 0, y: 0, w: 200, h: 100 });
  assert.deepEqual(clampRect({ x: 150, y: 80, w: -100, h: -50 }, 200, 100), { x: 50, y: 30, w: 100, h: 50 });
  assert.deepEqual(clampRect({ x: 195, y: 10, w: 2, h: 2 }, 200, 100), { x: 184, y: 10, w: 16, h: 16 });
  // A picture smaller than that is kept whole.
  assert.deepEqual(clampRect({ x: 0, y: 0, w: 1, h: 1 }, 10, 8), { x: 0, y: 0, w: 10, h: 8 });
});

test('the size picked makes the longer side at most its number, and never makes a picture larger', () => {
  const crop = { x: 0, y: 0, w: 4000, h: 3000 };
  assert.deepEqual(outSize(crop, 0), { width: 4000, height: 3000 });
  assert.deepEqual(outSize(crop, 2048), { width: 2048, height: 1536 });
  assert.deepEqual(outSize(crop, 800), { width: 800, height: 600 });
  assert.deepEqual(outSize({ x: 0, y: 0, w: 600, h: 300 }, 1280), { width: 600, height: 300 });
  assert.deepEqual(SIZES.map((one) => one.label), ['原本', '大', '中', '小']);
});

test('a finger takes the nearest corner within reach, else the inside to move it, else nothing', () => {
  const rect = { x: 100, y: 100, w: 200, h: 100 };
  assert.equal(grabOf(rect, 105, 98), 'nw');
  assert.equal(grabOf(rect, 296, 204), 'se');
  assert.equal(grabOf(rect, 200, 150), 'move');
  assert.equal(grabOf(rect, 20, 20), '');
  // On a small crop both corners are in reach: the nearer wins.
  assert.equal(grabOf({ x: 0, y: 0, w: 20, h: 20 }, 18, 2), 'ne');
});

test('a corner dragged moves only its own sides; the inside moves the whole crop and stops at the edges', () => {
  const start = { x: 100, y: 100, w: 200, h: 100 };
  assert.deepEqual(dragCrop(start, 'se', 50, 20, 1000, 1000), { x: 100, y: 100, w: 250, h: 120 });
  assert.deepEqual(dragCrop(start, 'nw', -30, 10, 1000, 1000), { x: 70, y: 110, w: 230, h: 90 });
  assert.deepEqual(dragCrop(start, 'move', 5000, -5000, 1000, 1000), { x: 800, y: 0, w: 200, h: 100 });
  // Dragged past the opposite corner, it turns round instead of going inside out.
  assert.deepEqual(dragCrop(start, 'se', -300, 0, 1000, 1000), { x: 0, y: 100, w: 100, h: 100 });
  assert.deepEqual(dragCrop({ x: 10, y: 10, w: 0, h: 0 }, 'new', 90, 40, 1000, 1000), { x: 10, y: 10, w: 90, h: 40 });
});

test('an arrow head points back along the arrow; a tap with the box or the arrow is no mark', () => {
  const [[ax, ay], [bx, by]] = arrowHead(0, 0, 100, 0, 20);
  assert.ok(ax < 100 && bx < 100);
  assert.ok(ay * by < 0, 'one stroke on each side');
  assert.equal(tooSmall({ t: 'arrow', a: [0, 0], b: [3, 4] }, 8), true);
  assert.equal(tooSmall({ t: 'box', a: [0, 0], b: [30, 40] }, 8), false);
  assert.equal(tooSmall({ t: 'pen', p: [[0, 0]] }, 8), false);
});

test('擦掉 takes the topmost mark near the finger: on a line, on a box edge (not its inside), on words', () => {
  const marks = [
    { t: 'pen', w: 4, p: [[0, 0], [100, 0]] },
    { t: 'box', w: 4, a: [200, 200], b: [300, 300] },
    { t: 'arrow', w: 4, a: [0, 50], b: [100, 50] },
    { t: 'text', s: 20, x: 400, y: 400, text: '這裡' },
    { t: 'pen', w: 4, p: [[50, -5], [50, 5]] },
  ];
  assert.equal(markAt(marks, 50, 3, 5), 4);
  assert.equal(markAt(marks, 80, 3, 5), 0);
  assert.equal(markAt(marks, 203, 250, 5), 1);
  assert.equal(markAt(marks, 250, 250, 5), -1);
  assert.equal(markAt(marks, 60, 52, 5), 2);
  assert.equal(markAt(marks, 430, 405, 5), 3);
  assert.equal(markAt(marks, 600, 600, 5), -1);
});
