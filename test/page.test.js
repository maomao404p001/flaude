const test = require('node:test');
const assert = require('node:assert/strict');
const { dwindle, arrange, neighbour, swapped, placeOf } = require('../public/layout.js');
const { actionOf, listActionOf, KEYS } = require('../public/keys.js');
const { PALETTES, pick, next, hueOf } = require('../public/palette.js');
const { previewOf, ago, faceOf, plain, rank, sortRows, underline } = require('../public/preview.js');

const WIDE = { w: 1600, h: 900 };
const key = (code, mods = {}) => ({ code, key: mods.key || '', altKey: false, ctrlKey: false, shiftKey: false, metaKey: false, ...mods });

test('layout: one tile fills the page; two sit side by side on a wide page', () => {
  assert.deepEqual(dwindle(1, WIDE), [{ x: 0, y: 0, w: 1600, h: 900 }]);
  assert.deepEqual(dwindle(2, WIDE), [{ x: 0, y: 0, w: 800, h: 900 }, { x: 800, y: 0, w: 800, h: 900 }]);
  assert.deepEqual(dwindle(0, WIDE), []);
});

test('layout: dwindle keeps halving what is left, stacked when the rest is taller than wide', () => {
  const three = dwindle(3, WIDE);
  assert.deepEqual(three[1], { x: 800, y: 0, w: 800, h: 450 });
  assert.deepEqual(three[2], { x: 800, y: 450, w: 800, h: 450 });
  const four = dwindle(4, WIDE);
  assert.deepEqual(four[2], { x: 800, y: 450, w: 400, h: 450 });
  assert.deepEqual(four[3], { x: 1200, y: 450, w: 400, h: 450 });
  const tall = dwindle(2, { w: 600, h: 900 });
  assert.deepEqual(tall, [{ x: 0, y: 0, w: 600, h: 450 }, { x: 0, y: 450, w: 600, h: 450 }]);
});

test('layout: the tiles always cover the page exactly, whatever the count', () => {
  [1, 2, 3, 5, 8].forEach((n) => {
    const area = dwindle(n, WIDE).reduce((sum, r) => sum + r.w * r.h, 0);
    assert.equal(Math.round(area), 1600 * 900);
  });
});

test('layout: a narrow page or a filled tile shows only the focused one', () => {
  const narrow = arrange(3, { w: 500, h: 800 }, { focus: 1, full: false });
  assert.deepEqual(narrow.map((r) => r.hidden), [true, false, true]);
  assert.deepEqual(narrow[1], { x: 0, y: 0, w: 500, h: 800, hidden: false });
  const full = arrange(3, WIDE, { focus: 2, full: true });
  assert.deepEqual(full.map((r) => r.hidden), [true, true, false]);
  assert.equal(arrange(3, WIDE, { focus: 0, full: false }).every((r) => !r.hidden), true);
});

test('layout: focus moves to the tile on that side, and stays put at an edge', () => {
  const rects = arrange(4, WIDE, { focus: 0, full: false });
  assert.equal(neighbour(rects, 0, 'right'), 1);
  assert.equal(neighbour(rects, 1, 'down'), 2);
  assert.equal(neighbour(rects, 2, 'right'), 3);
  assert.equal(neighbour(rects, 3, 'left'), 2);
  assert.equal(neighbour(rects, 3, 'up'), 1);
  assert.equal(neighbour(rects, 2, 'left'), 0);
  assert.equal(neighbour(rects, 0, 'left'), 0);
  assert.equal(neighbour(rects, 0, 'up'), 0);
});

test('layout: with one tile on show, left and right walk the order', () => {
  const rects = arrange(3, WIDE, { focus: 1, full: true });
  assert.equal(neighbour(rects, 1, 'right'), 2);
  assert.equal(neighbour(rects, 1, 'left'), 0);
  assert.equal(neighbour(rects, 2, 'right'), 0);
  assert.equal(neighbour(rects, 1, 'up'), 0);
});

test('layout: swapping two places gives a new order and leaves the old one alone', () => {
  const order = ['a', 'b', 'c'];
  assert.deepEqual(swapped(order, 0, 2), ['c', 'b', 'a']);
  assert.deepEqual(order, ['a', 'b', 'c']);
  assert.equal(placeOf(order, 'b'), '2/3');
  assert.equal(placeOf(order, 'x'), '');
});

test('keys: Alt stands in for Super, matched by the physical key', () => {
  assert.deepEqual(actionOf(key('Enter', { altKey: true })), { name: 'new' });
  assert.deepEqual(actionOf(key('Enter', { altKey: true, shiftKey: true })), { name: 'work' });
  assert.deepEqual(actionOf(key('KeyW', { altKey: true })), { name: 'close' });
  assert.deepEqual(actionOf(key('KeyU', { altKey: true, key: 'ㄧ' })), { name: 'list' });
  assert.deepEqual(actionOf(key('KeyK', { ctrlKey: true })), { name: 'list' });
  assert.deepEqual(actionOf(key('KeyM', { altKey: true })), { name: 'full' });
  assert.deepEqual(actionOf(key('KeyO', { altKey: true })), { name: 'sides' });
  assert.deepEqual(actionOf(key('KeyT', { altKey: true })), { name: 'themes' });
  assert.deepEqual(actionOf(key('KeyT', { altKey: true, shiftKey: true })), { name: 'palette', back: true });
  assert.deepEqual(actionOf(key('Slash', { altKey: true })), { name: 'keys' });
  assert.deepEqual(actionOf(key('Digit3', { altKey: true })), { name: 'space', n: 3 });
  assert.deepEqual(listActionOf(key('KeyB', { altKey: true })), { name: 'fork' });
  assert.equal(listActionOf(key('KeyB')), null);
});

test('keys: arrows focus, with Shift they swap', () => {
  assert.deepEqual(actionOf(key('ArrowLeft', { altKey: true })), { name: 'focus', dir: 'left' });
  assert.deepEqual(actionOf(key('ArrowDown', { altKey: true })), { name: 'focus', dir: 'down' });
  assert.deepEqual(actionOf(key('ArrowUp', { altKey: true, shiftKey: true })), { name: 'swap', dir: 'up' });
  assert.deepEqual(actionOf(key('ArrowLeft', { altKey: true, shiftKey: true })), { name: 'swap', dir: 'left' });
});

test('keys: what Chrome keeps for itself, and plain typing, are left alone', () => {
  ['KeyF', 'KeyE', 'Home', 'Space', 'Tab', 'F4'].forEach((code) => assert.equal(actionOf(key(code, { altKey: true })), null));
  assert.equal(actionOf(key('KeyW')), null);
  assert.equal(actionOf(key('KeyW', { altKey: true, ctrlKey: true })), null);
  assert.equal(actionOf(key('Enter')), null);
  assert.ok(KEYS.length >= 10 && KEYS.every((row) => row.keys && row.does));
});

test('palette: the default follows the OS, a remembered choice wins, an unknown one is dropped', () => {
  const dark = pick('', true);
  const light = pick('', false);
  assert.equal(PALETTES.find((p) => p.name === dark).dark, true);
  assert.equal(PALETTES.find((p) => p.name === light).dark, false);
  assert.equal(pick('gruvbox', false), 'gruvbox');
  assert.equal(pick('no-such-theme', false), light);
  assert.ok(PALETTES.filter((p) => p.dark).length >= 3 && PALETTES.filter((p) => !p.dark).length >= 3);
});

test('palette: cycling goes through every palette once and comes back', () => {
  const start = PALETTES[0].name;
  const seen = PALETTES.reduce((acc) => acc.concat(next(acc[acc.length - 1], false)), [start]);
  assert.equal(seen[seen.length - 1], start);
  assert.equal(new Set(seen).size, PALETTES.length);
  assert.equal(next(next(start, false), true), start);
});

test('palette: tile colours step round the wheel by the golden angle', () => {
  assert.equal(Math.round(hueOf(0)), 200);
  assert.equal(Math.round(hueOf(1)), 338);
  assert.ok(Math.abs(hueOf(2) - hueOf(0)) > 60);
});

test('preview: how the answer begins, or what was said and is not yet answered', () => {
  const user = (text) => ({ kind: 'user', text });
  const text = (t) => ({ kind: 'text', text: t });
  assert.deepEqual(previewOf([]), { said: '', reply: '', waiting: false, lost: '', cut: false });
  assert.deepEqual(previewOf([user('嗨')]), { said: '嗨', reply: '', gist: '', asked: '', waiting: true, lost: '', cut: false });
  const done = previewOf([user('舊的'), text('舊答'), user('> 引用\n\n新的'), { kind: 'tool', name: 'Read' }, text('**結論**是 `x`。\n\n細節'), text('後面')]);
  assert.deepEqual(done, { said: '新的', reply: '結論是 x。', gist: '後面', asked: '後面', waiting: false, lost: '', cut: false });
  assert.deepEqual(previewOf([{ id: 'i1', kind: 'user', text: '沒到', unsent: true }]), { said: '沒到', reply: '', gist: '', asked: '', waiting: true, lost: 'i1', cut: false });
  assert.equal(previewOf([{ id: 'i2', kind: 'user', text: '斷了', cut: true }, { id: 'i3', kind: 'text', text: '一半' }]).cut, true);
});

test('preview: markdown marks come off, and a long line is cut', () => {
  assert.equal(plain('## 標題'), '標題');
  assert.equal(plain('- [連結](https://a.b) 和 **粗體**'), '連結 和 粗體');
  assert.equal(plain('| a | b |'), 'a b');
  assert.ok(plain('字'.repeat(500)).length <= 141);
});

test('preview: the line under a name', () => {
  assert.equal(underline({ mode: 'chat', said: '問', reply: '答' }), '正在輸入…');
  assert.equal(underline({ mode: 'idle', said: '問', reply: '', waiting: true }), '你：問');
  assert.equal(underline({ mode: 'idle', said: '問', reply: '答', waiting: false }), '答');
  assert.equal(underline({ mode: 'idle', said: '', reply: '' }), '還沒有回覆');
});

test('preview: how long ago, and the face of a name', () => {
  const now = 1000000000;
  assert.equal(ago(now - 20000, now), '剛剛');
  assert.equal(ago(now - 3 * 60000, now), '3 分');
  assert.equal(ago(now - 2 * 3600000, now), '2 時');
  assert.equal(ago(now - 26 * 3600000, now), '1 天');
  assert.equal(faceOf('shop 怎樣'), 'S');
  assert.equal(faceOf('  揪可樂'), '揪');
  assert.equal(faceOf(''), '·');
  assert.equal(faceOf('[圖1] 這張圖'), '圖');
});

test('preview: the list is ordered unread, at work, open, closed, other sessions', () => {
  const rows = [
    { id: 'ext', kind: 'session', at: 9 },
    { id: 'closed', kind: 'conv', open: false, mode: 'idle', unreadAt: 0, at: 5 },
    { id: 'open', kind: 'conv', open: true, mode: 'idle', unreadAt: 0, at: 1 },
    { id: 'busy', kind: 'conv', open: false, mode: 'chat', unreadAt: 0, at: 2 },
    { id: 'unread', kind: 'conv', open: false, mode: 'idle', unreadAt: 7, at: 3 },
  ];
  assert.deepEqual(sortRows(rows).map((r) => r.id), ['unread', 'busy', 'open', 'closed', 'ext']);
  assert.equal(rank(rows[4]), 0);
  assert.deepEqual(rows.map((r) => r.id)[0], 'ext', 'the rows given are not reordered in place');
});

test('page: a tile reads as a terminal window: nothing centred, running words stop at the measure', () => {
  const read = (name) => require('fs').readFileSync(require('path').join(__dirname, '..', 'public', name), 'utf8');
  const col = /^\.col \{([^}]*)\}/m.exec(read('style.css'))[1];
  assert.ok(!/max-width|margin:\s*0 auto/.test(col), col);
  const prose = read('prose.css');
  assert.match(prose, /--measure: \d+ch;/);
  assert.match(prose, /\.thread \.blk[^{]*\{ max-width: var\(--measure\); \}/);
  // Registered as a length, so a small tool line ends at the same place as the words.
  assert.match(prose, /@property --measure \{ syntax: "<length>"; inherits: true;/);
  assert.match(prose, /\.thread \.tool > summary[^{]*\{ max-width: var\(--measure\); \}/);
  // The working line ends there too, and its seconds never turn onto a second line.
  assert.match(read('style.css'), /^\.pulse \.col \{[^}]*var\(--measure\)/m);
  assert.match(read('style.css'), /^\.pulse \.secs \{ flex: none; white-space: nowrap; \}/m);
  // What is drawn may have the whole tile.
  assert.match(prose, /\.thread \.b-table[^{]*\{ max-width: none; \}/);
});

test('page: a long question turns inside its card, and a tile never scrolls sideways', () => {
  const read = (name) => require('fs').readFileSync(require('path').join(__dirname, '..', 'public', name), 'utf8');
  const prose = read('prose.css');
  const rules = (selector) => prose.split('\n').filter((line) => line.startsWith(`${selector} {`)).join('\n');
  // The question may shrink to the card and break anywhere; a flex item that may not shrink is one unbroken line.
  const question = rules('.ask .aq b');
  assert.ok(!/flex:\s*none|flex-shrink:\s*0|nowrap/.test(question), question);
  assert.match(question, /min-width: 0/);
  assert.match(question, /overflow-wrap: anywhere/);
  // What stands beside it (2 / 3, a command) gives way first and keeps a few letters.
  assert.match(rules('.ask .as'), /flex: 1 1 0; min-width: \d+ch/);
  // A line that is too long anyway is cut at the tile's edge: the thread is not pushed off to the left.
  const style = read('style.css');
  assert.match(/^\.scroll \{([^}]*)\}/m.exec(style)[1], /overflow-x: hidden/);
  assert.match(/^#peek \{([^}]*)\}/m.exec(style)[1], /overflow-x: hidden/);
});

test('page: a tile lets a little of the wallpaper through, blurred, and holds nothing fixed inside it', () => {
  const style = require('fs').readFileSync(require('path').join(__dirname, '..', 'public', 'style.css'), 'utf8');
  const rule = (selector) => (new RegExp(`^${selector.replace(/[.:]/g, '\\$&')} \\{([^}]*)\\}`, 'm').exec(style) || [])[1] || '';
  assert.match(style, /--pane: \d+%;/);
  const glass = rule('.frame::before');
  assert.match(glass, /background: color-mix\(in srgb, var\(--bg\) var\(--pane\), transparent\)/);
  // Blurred, so the wallpaper gives its colour and not its shapes behind the words.
  assert.match(glass, /backdrop-filter: blur\(var\(--pane-blur\)\)/);
  assert.match(glass, /z-index: -1/);
  // The frame itself has no fill and no filter: a filter there would hold an enlarged page (.hbig, fixed) inside the tile.
  const frame = rule('.frame');
  assert.ok(!/background|filter/.test(frame), frame);
});

test('page: the quote over the line is one plain line: Markdown marks are taken off', () => {
  assert.equal(plain('- PM2 的清單裡沒有它，所以 `pm2 delete` 清不掉。\n  - 清單上看起來一切正常'), 'PM2 的清單裡沒有它，所以 pm2 delete 清不掉。');
  assert.match(require('fs').readFileSync(require('path').join(__dirname, '..', 'public', 'tile.js'), 'utf8'), /plain\(quote\.text\)/);
});

test('page: an enlarged screenshot scrolls under its browser bar, whose close button stays where it is', () => {
  const fs = require('fs');
  const path = require('path');
  const prose = fs.readFileSync(path.join(__dirname, '..', 'public', 'prose.css'), 'utf8');
  const rule = (selector) => (new RegExp(`^${selector.replace(/[.:]/g, '\\$&')} \\{([^}]*)\\}`, 'm').exec(prose) || [])[1] || '';
  // The box itself does not scroll: what is absolute in it would go up with the picture.
  assert.ok(!/overflow: auto/.test(rule('.hbig.lbig')), rule('.hbig.lbig'));
  assert.match(rule('.hbig .lscroll'), /overflow: auto/);
  // The bar (three dots, the address, 關掉) is outside what scrolls.
  assert.match(rule('.hbig'), /flex-direction: column/);
  assert.match(rule('.hbig .lscroll'), /flex: 1/);
  const frame = fs.readFileSync(path.join(__dirname, '..', 'public', 'htmlframe.js'), 'utf8');
  assert.match(frame, /\$\{chromeHtml\(url, true\)\}<div class="lscroll"><img /);
});
