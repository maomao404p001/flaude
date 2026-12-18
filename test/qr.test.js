/**
 * The QR encoder (lib/qr.js). Its output was also read back by OpenCV's QR reader for versions 1, 4, 7 and 10
 * and all eight masks when it was written; here the parts are checked against the standard's own numbers,
 * and a symbol is read back by walking it the way a reader does.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { qrMatrix, rsDivisor, rsRemainder, formatBits, dataBytes, functionPatterns } = require('../lib/qr');

test('Reed-Solomon: the error-correction bytes of the standard\'s worked example (1-M, HELLO WORLD)', () => {
  const data = [32, 91, 11, 120, 209, 114, 220, 77, 67, 64, 236, 17, 236, 17, 236, 17];
  assert.deepEqual(rsRemainder(data, rsDivisor(10)), [196, 35, 39, 119, 235, 215, 231, 226, 93, 23]);
});

test('format bits for level M: the standard\'s table', () => {
  assert.equal(formatBits(0), 0b101010000010010);
  assert.equal(formatBits(5), 0b100000011001110);
  assert.equal(formatBits(7), 0b100101010100000);
});

test('capacity of level M, versions 1 to 10, in data bytes', () => {
  assert.deepEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(dataBytes), [16, 28, 44, 64, 86, 108, 124, 154, 182, 216]);
});

test('the smallest version that holds it; too long is an error', () => {
  assert.equal(qrMatrix('a').length, 21);
  assert.equal(qrMatrix('x'.repeat(14)).length, 21);
  assert.equal(qrMatrix('x'.repeat(15)).length, 25);
  assert.equal(qrMatrix('x'.repeat(213)).length, 57);
  assert.throws(() => qrMatrix('x'.repeat(214)));
});

/** Read a symbol back: the format bits, the mask undone, the zigzag walked, the bytes of byte mode. */
function readBack(grid) {
  const size = grid.length;
  const version = (size - 17) / 4;
  let format = 0;
  for (let i = 0; i <= 5; i += 1) format |= (grid[i][8] ? 1 : 0) << i;
  format |= (grid[7][8] ? 1 : 0) << 6;
  format |= (grid[8][8] ? 1 : 0) << 7;
  format |= (grid[8][7] ? 1 : 0) << 8;
  for (let i = 9; i < 15; i += 1) format |= (grid[8][14 - i] ? 1 : 0) << i;
  const mask = [0, 1, 2, 3, 4, 5, 6, 7].find((m) => formatBits(m) === format);
  assert.notEqual(mask, undefined, 'the format bits are one of level M\'s');
  const masks = [(x, y) => (x + y) % 2 === 0, (x, y) => y % 2 === 0, (x) => x % 3 === 0, (x, y) => (x + y) % 3 === 0,
    (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0, (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
    (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0, (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0];
  // Which modules are fixed patterns: the encoder's own empty symbol of this version says.
  const empty = functionPatterns(version);
  const bits = [];
  for (let right = size - 1; right >= 1; right -= 2) {
    const column = right === 6 ? 5 : right;
    for (let vert = 0; vert < size; vert += 1) {
      for (let j = 0; j < 2; j += 1) {
        const x = column - j;
        const y = ((column + 1) & 2) === 0 ? size - 1 - vert : vert;
        if (!empty.fixed[y][x]) bits.push(grid[y][x] !== masks[mask](x, y) ? 1 : 0);
      }
    }
    if (right === 6) right = 5;
  }
  const take = (from, length) => bits.slice(from, from + length).reduce((acc, bit) => (acc << 1) | bit, 0);
  // One block for versions 1 to 3: the data bytes come first, in order.
  assert.equal(take(0, 4), 0b0100, 'byte mode');
  const count = take(4, 8);
  return Buffer.from(Array.from({ length: count }, (_, i) => take(12 + i * 8, 8))).toString('utf8');
}

test('a pairing address read back from its symbol', () => {
  const text = 'https://desk.example.net/pair#AAECAwQ';
  const grid = qrMatrix(text);
  assert.equal(grid.length, 29, 'version 3, one block');
  assert.equal(readBack(grid), text);
});
