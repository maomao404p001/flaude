/**
 * A QR code for the pairing address, written here so Flaude still needs nothing installed: byte mode, error
 * correction level M, versions 1 to 10 (up to 213 bytes, far more than an address with a code needs).
 * Follows ISO/IEC 18004: Reed-Solomon over GF(256) with 0x11D, the BCH-coded format and version bits, and
 * the mask with the lowest penalty of the four rules.
 *
 * @returns {boolean[][]} rows of modules, true for dark, without the quiet zone around them
 */

// Level M, by version 1..10 (index 0 unused): error-correction bytes per block, and how many blocks.
const ECC_PER_BLOCK = [0, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26];
const BLOCKS = [0, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5];
const MAX_VERSION = 10;
// The format bits say "level M" with 00.
const LEVEL_M = 0;

function gfMul(x, y) {
  let z = 0;
  for (let i = 7; i >= 0; i -= 1) {
    z = (z << 1) ^ ((z >>> 7) * 0x11d);
    z ^= ((y >>> i) & 1) * x;
  }
  return z;
}

function rsDivisor(degree) {
  let result = new Array(degree - 1).fill(0).concat(1);
  let root = 1;
  for (let i = 0; i < degree; i += 1) {
    result = result.map((coef, j) => gfMul(coef, root) ^ (j + 1 < result.length ? result[j + 1] : 0));
    root = gfMul(root, 0x02);
  }
  return result;
}

function rsRemainder(data, divisor) {
  let result = divisor.map(() => 0);
  data.forEach((byte) => {
    const factor = byte ^ result[0];
    result = result.slice(1).concat(0).map((value, i) => value ^ gfMul(divisor[i], factor));
  });
  return result;
}

const sizeOf = (version) => version * 4 + 17;

/** How many modules carry data and error correction in a symbol of this version. */
function rawModules(version) {
  let result = (16 * version + 128) * version + 64;
  if (version >= 2) {
    const align = Math.floor(version / 7) + 2;
    result -= (25 * align - 10) * align - 55;
    if (version >= 7) result -= 36;
  }
  return result;
}

const dataBytes = (version) => Math.floor(rawModules(version) / 8) - ECC_PER_BLOCK[version] * BLOCKS[version];

function alignmentPositions(version) {
  if (version === 1) return [];
  const count = Math.floor(version / 7) + 2;
  const step = Math.ceil((version * 4 + 4) / (count * 2 - 2)) * 2;
  const result = [6];
  for (let pos = sizeOf(version) - 7; result.length < count; pos -= step) result.splice(1, 0, pos);
  return result;
}

/** The bits of byte mode: mode, count, the bytes, the terminator, then padding to the version's capacity. */
function dataCodewords(bytes, version) {
  const bits = [];
  const put = (value, length) => { for (let i = length - 1; i >= 0; i -= 1) bits.push((value >>> i) & 1); };
  put(0b0100, 4);
  put(bytes.length, version < 10 ? 8 : 16);
  bytes.forEach((byte) => put(byte, 8));
  const capacity = dataBytes(version) * 8;
  put(0, Math.min(4, capacity - bits.length));
  put(0, (8 - (bits.length % 8)) % 8);
  for (let pad = 0xec; bits.length < capacity; pad ^= 0xec ^ 0x11) put(pad, 8);
  const words = [];
  for (let i = 0; i < bits.length; i += 8) words.push(bits.slice(i, i + 8).reduce((acc, bit) => (acc << 1) | bit, 0));
  return words;
}

/** Split into blocks, each with its error correction, then interleaved as the standard reads them. */
function withErrorCorrection(data, version) {
  const blockCount = BLOCKS[version];
  const eccLength = ECC_PER_BLOCK[version];
  const raw = Math.floor(rawModules(version) / 8);
  const shortBlocks = blockCount - (raw % blockCount);
  const shortLength = Math.floor(raw / blockCount);
  const divisor = rsDivisor(eccLength);
  const blocks = [];
  for (let i = 0, k = 0; i < blockCount; i += 1) {
    const part = data.slice(k, k + shortLength - eccLength + (i < shortBlocks ? 0 : 1));
    k += part.length;
    const ecc = rsRemainder(part, divisor);
    blocks.push((i < shortBlocks ? part.concat(0) : part).concat(ecc));
  }
  const result = [];
  for (let i = 0; i < blocks[0].length; i += 1) {
    blocks.forEach((block, j) => { if (i !== shortLength - eccLength || j >= shortBlocks) result.push(block[i]); });
  }
  return result;
}

const MASKS = [
  (x, y) => (x + y) % 2 === 0,
  (x, y) => y % 2 === 0,
  (x) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];

const formatBits = (mask) => {
  const data = (LEVEL_M << 3) | mask;
  let rem = data;
  for (let i = 0; i < 10; i += 1) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
  return ((data << 10) | rem) ^ 0x5412;
};

const versionBits = (version) => {
  let rem = version;
  for (let i = 0; i < 12; i += 1) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
  return (version << 12) | rem;
};

/** The fixed patterns of a version, and which modules they take. */
function functionPatterns(version) {
  const size = sizeOf(version);
  const dark = Array.from({ length: size }, () => new Array(size).fill(false));
  const fixed = Array.from({ length: size }, () => new Array(size).fill(false));
  const set = (x, y, on) => { dark[y][x] = on; fixed[y][x] = true; };
  for (let i = 0; i < size; i += 1) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
  [[3, 3], [size - 4, 3], [3, size - 4]].forEach(([cx, cy]) => {
    for (let dy = -4; dy <= 4; dy += 1) {
      for (let dx = -4; dx <= 4; dx += 1) {
        const x = cx + dx;
        const y = cy + dy;
        const dist = Math.max(Math.abs(dx), Math.abs(dy));
        if (x >= 0 && x < size && y >= 0 && y < size) set(x, y, dist !== 2 && dist !== 4);
      }
    }
  });
  const align = alignmentPositions(version);
  const last = align.length - 1;
  align.forEach((ax, i) => align.forEach((ay, j) => {
    if ((i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0)) return;
    for (let dy = -2; dy <= 2; dy += 1) for (let dx = -2; dx <= 2; dx += 1) set(ax + dx, ay + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
  }));
  drawFormat(set, size, 0);
  if (version >= 7) {
    const bits = versionBits(version);
    for (let i = 0; i < 18; i += 1) {
      const on = ((bits >>> i) & 1) === 1;
      const a = size - 11 + (i % 3);
      const b = Math.floor(i / 3);
      set(a, b, on);
      set(b, a, on);
    }
  }
  return { size, dark, fixed };
}

function drawFormat(set, size, mask) {
  const bits = formatBits(mask);
  const bit = (i) => ((bits >>> i) & 1) === 1;
  for (let i = 0; i <= 5; i += 1) set(8, i, bit(i));
  set(8, 7, bit(6));
  set(8, 8, bit(7));
  set(7, 8, bit(8));
  for (let i = 9; i < 15; i += 1) set(14 - i, 8, bit(i));
  for (let i = 0; i < 8; i += 1) set(size - 1 - i, 8, bit(i));
  for (let i = 8; i < 15; i += 1) set(8, size - 15 + i, bit(i));
  set(8, size - 8, true);
}

/** The codewords laid in the zigzag of two-module columns, from the bottom right, skipping the timing column. */
function placeData(base, codewords) {
  const { size, fixed } = base;
  const dark = base.dark.map((row) => row.slice());
  let i = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    const column = right === 6 ? 5 : right;
    for (let vert = 0; vert < size; vert += 1) {
      for (let j = 0; j < 2; j += 1) {
        const x = column - j;
        const upward = ((column + 1) & 2) === 0;
        const y = upward ? size - 1 - vert : vert;
        if (!fixed[y][x] && i < codewords.length * 8) {
          dark[y][x] = ((codewords[i >>> 3] >>> (7 - (i & 7))) & 1) === 1;
          i += 1;
        }
      }
    }
    if (right === 6) right = 5;
  }
  return dark;
}

function masked(dark, fixed, mask, size) {
  const result = dark.map((row, y) => row.map((on, x) => (fixed[y][x] ? on : on !== MASKS[mask](x, y))));
  drawFormat((x, y, on) => { result[y][x] = on; }, size, mask);
  return result;
}

/** The four penalty rules: runs, 2x2 blocks, finder-like patterns, and how far from half dark. */
function penalty(grid) {
  const size = grid.length;
  const lines = grid.concat(grid.map((_, x) => grid.map((row) => row[x])));
  let score = 0;
  lines.forEach((line) => {
    let run = 1;
    for (let i = 1; i <= size; i += 1) {
      if (i < size && line[i] === line[i - 1]) { run += 1; continue; }
      if (run >= 5) score += run - 2;
      run = 1;
    }
    const text = line.map((on) => (on ? '1' : '0')).join('');
    const pads = `0000${text}0000`;
    for (let i = 0; i + 11 <= pads.length; i += 1) {
      const part = pads.slice(i, i + 11);
      if (part === '10111010000' || part === '00001011101') score += 40;
    }
  });
  for (let y = 0; y + 1 < size; y += 1) {
    for (let x = 0; x + 1 < size; x += 1) {
      const on = grid[y][x];
      if (grid[y][x + 1] === on && grid[y + 1][x] === on && grid[y + 1][x + 1] === on) score += 3;
    }
  }
  const darkCount = grid.reduce((acc, row) => acc + row.filter(Boolean).length, 0);
  const total = size * size;
  score += Math.max(0, Math.ceil(Math.abs(darkCount * 20 - total * 10) / total) - 1) * 10;
  return score;
}

/** @param {string} text @param {{mask?:number}} [opts] a mask may be named (tests); else the one with the lowest penalty @returns {boolean[][]} */
function qrMatrix(text, opts = {}) {
  const bytes = [...Buffer.from(String(text), 'utf8')];
  let version = 1;
  while (version <= MAX_VERSION && 4 + (version < 10 ? 8 : 16) + bytes.length * 8 > dataBytes(version) * 8) version += 1;
  if (version > MAX_VERSION) throw new Error('太長了，放不進 QR 碼');
  const base = functionPatterns(version);
  const laid = placeData(base, withErrorCorrection(dataCodewords(bytes, version), version));
  if (Number.isInteger(opts.mask)) return masked(laid, base.fixed, opts.mask, base.size);
  const tries = MASKS.map((_, mask) => masked(laid, base.fixed, mask, base.size));
  const scores = tries.map(penalty);
  return tries[scores.indexOf(Math.min(...scores))];
}

module.exports = { qrMatrix, rsDivisor, rsRemainder, gfMul, dataBytes, formatBits, functionPatterns };
