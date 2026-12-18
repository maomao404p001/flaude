/**
 * The tab's icon: the block F of the wordmark on the theme's ground, with a dot while answers wait unread.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const Favicon = require('../public/favicon.js');
const Mark = require('../public/mark.js');
const { ico, png } = require('../lib/ico');
const { create } = require('../app');
const { render } = require('../site/page.js');
const { tempDir } = require('./fixtures/tmp');

test('the F is the wordmark\'s own letter, pixel for pixel', () => {
  // The wordmark draws two pixels to a character row: its first nine columns are the F.
  const rows = Mark.MARK.flatMap((line) => {
    const cells = Array.from(line.slice(0, 9));
    return [cells.map((c) => (c === '█' || c === '▀' ? 1 : 0)), cells.map((c) => (c === '█' || c === '▄' ? 1 : 0))];
  });
  const grid = Array.from({ length: 10 }, () => Array(9).fill(0));
  Favicon.F.forEach(([x, y, w, h]) => { for (let r = y; r < y + h; r += 1) for (let c = x; c < x + w; c += 1) grid[r][c] = 1; });
  assert.deepEqual(grid, rows);
});

test('the icon: an F in the theme\'s colours, a dot only when something is unread, nothing but plain shapes', () => {
  const plain = Favicon.svg({ bg: '#1a1b26', fg: '#7aa2f7', dot: '#9ece6a' });
  assert.match(plain, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 16 16">/);
  assert.match(plain, /<rect width="16" height="16" fill="#1a1b26"\/>/);
  assert.equal((plain.match(/fill="#7aa2f7"/g) || []).length, 1);
  assert.equal(plain.includes('#9ece6a'), false);
  const unread = Favicon.svg({ bg: '#1a1b26', fg: '#7aa2f7', dot: '#9ece6a', unread: true });
  assert.match(unread, /fill="#9ece6a"/);
  // A colour is a colour: anything else read from a stylesheet falls back to the icon's own.
  const odd = Favicon.svg({ bg: '"/><script>', fg: 'url(x)', dot: '' , unread: true });
  assert.equal(/script|url\(/.test(odd), false);
  assert.ok(odd.includes(Favicon.DEFAULT.bg) && odd.includes(Favicon.DEFAULT.fg) && odd.includes(Favicon.DEFAULT.dot));
  assert.equal(Favicon.svg({ bg: ' rgb(26, 27, 38) ', fg: '#abc', dot: '#abcdef' }).includes('fill="rgb(26, 27, 38)"'), true);
});

test('the same picture as a file for browsers that want one: a PNG inside an .ico', () => {
  const picture = png(32, Favicon.paint(Favicon.DEFAULT));
  assert.deepEqual([...picture.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  assert.equal(picture.readUInt32BE(16), 32);
  assert.equal(picture.readUInt32BE(20), 32);
  const idat = picture.indexOf('IDAT');
  const raw = zlib.inflateSync(picture.subarray(idat + 4, idat + 4 + picture.readUInt32BE(idat - 4)));
  assert.equal(raw.length, 32 * (1 + 32 * 4));
  // The top left corner is the ground; a pixel inside the F's stem is the letter's colour.
  const at = (x, y) => [...raw.subarray(y * 129 + 1 + x * 4, y * 129 + 5 + x * 4)];
  assert.deepEqual(at(0, 0), [0x1a, 0x1b, 0x26, 255]);
  assert.deepEqual(at(9, 16), [0x7a, 0xa2, 0xf7, 255]);
  const file = ico(32, Favicon.paint(Favicon.DEFAULT));
  assert.deepEqual([file.readUInt16LE(0), file.readUInt16LE(2), file.readUInt16LE(4)], [0, 1, 1]);
  assert.equal(file.readUInt32LE(14), picture.length);
  assert.deepEqual(file.subarray(22), picture);
});

test('the app and the site both have an icon', async () => {
  const app = create({ dataDir: tempDir('flaude-favicon-'), checkClaude: async () => 'ok',
    spawnClaude: () => ({ send() {}, interrupt() {}, close() {} }), detectModels: async () => ({ names: [], ask: async () => '' }),
    sessions: { list: async () => [], load: async () => null }, scout: async () => '' });
  await app.ready;
  const server = http.createServer(app.handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const base = `http://127.0.0.1:${server.address().port}`;
    const svg = await fetch(`${base}/favicon.svg`);
    assert.equal(svg.headers.get('content-type'), 'image/svg+xml');
    assert.equal(await svg.text(), Favicon.svg(Favicon.DEFAULT));
    const icon = await fetch(`${base}/favicon.ico`);
    assert.equal(icon.status, 200);
    assert.equal(icon.headers.get('content-type'), 'image/x-icon');
    const page = await (await fetch(`${base}/`)).text();
    assert.match(page, /<link rel="icon" id="favicon" type="image\/svg\+xml" href="\/favicon\.svg">/);
    assert.match(page, /<script src="\/favicon\.js"><\/script>/);
  } finally { app.close(); server.close(); }
  const zh = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'site', 'text', 'zh.json'), 'utf8'));
  const html = render(zh, { base: '../', otherHref: '../', repo: 'https://example.com/r', command: 'npx flaude', themes: [], demoLang: 'zh' });
  assert.match(html, /<link rel="icon" type="image\/svg\+xml" href="\.\.\/favicon\.svg">/);
  assert.match(html, /<link rel="alternate icon" href="\.\.\/favicon\.ico" sizes="32x32">/);
});
