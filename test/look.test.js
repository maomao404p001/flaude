const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { create } = require('../app');
const { pick, next, startWith, filterThemes, wallsOf, stepWall, swatchOf } = require('../public/palette.js');
const { STYLES, styleFor, paint } = require('../public/wall.js');
const { PRESET, normalise, customOf } = require('../public/bar.js');
const { rowsOf, moved } = require('../public/thememenu.js');
const { actionOf } = require('../public/keys.js');
const { tempDir } = require('./fixtures/tmp');

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40, 1)]).toString('base64');
const THEMES = [
  { name: 'tokyo-night', dark: true, walls: [] },
  { name: 'nord', dark: true, walls: ['a.png', 'b.jpg'] },
  { name: 'rose-pine-dawn', dark: false, walls: [] },
];
const DARK = { desk: '#13141c', bg: '#1a1b26', soft: '#24283b', line: '#2f3449', faint: '#4a5173', fg: '#c0caf5', mid: '#a9b1d6', dim: '#7982a9',
  accent: '#7aa2f7', ask: '#bb9af7', red: '#f7768e', yellow: '#e0af68', green: '#9ece6a' };
const LIGHT = { ...DARK, desk: '#efe6dc', bg: '#faf4ed', soft: '#f2e9e1', fg: '#575279' };

test('palette: with a list of themes, the choice and the step are within that list', () => {
  const names = THEMES.map((theme) => theme.name);
  assert.equal(pick('nord', true, names), 'nord');
  assert.equal(pick('gone', false, ['nord']), 'nord');
  assert.equal(next('rose-pine-dawn', false, names), 'tokyo-night');
  assert.equal(next('tokyo-night', true, names), 'rose-pine-dawn');
});

test('theme menu: typing narrows the themes; light and dark can be asked for by word', () => {
  assert.deepEqual(filterThemes(THEMES, '').map((theme) => theme.name), ['tokyo-night', 'nord', 'rose-pine-dawn']);
  assert.deepEqual(filterThemes(THEMES, 'NO').map((theme) => theme.name), ['nord']);
  assert.deepEqual(filterThemes(THEMES, '亮').map((theme) => theme.name), ['rose-pine-dawn']);
  assert.deepEqual(filterThemes(THEMES, 'dark').map((theme) => theme.name), ['tokyo-night', 'nord']);
  assert.deepEqual(filterThemes(THEMES, 'zzz'), []);
});

test('theme menu: the themes, then what can be done with the one shown, the picture of one\'s own last', () => {
  const rows = rowsOf(THEMES, '');
  assert.deepEqual(rows.map((row) => row.kind), ['theme', 'theme', 'theme', 'copy', 'wall']);
  assert.deepEqual(rowsOf(THEMES, 'nord').map((row) => row.kind), ['theme']);
  assert.equal(moved(rows, 0, -1), 4);
  assert.equal(moved(rows, 4, 1), 0);
  assert.equal(moved([], 0, 1), 0);
});

test('wallpaper: the one the page draws counts as the first, and a key steps round them', () => {
  assert.deepEqual(wallsOf(THEMES[1]), ['', 'a.png', 'b.jpg']);
  assert.equal(stepWall(THEMES[1], '', 1), 'a.png');
  assert.equal(stepWall(THEMES[1], 'b.jpg', 1), '');
  assert.equal(stepWall(THEMES[1], '', -1), 'b.jpg');
  assert.equal(stepWall(THEMES[1], 'gone.png', 1), 'a.png');
  assert.equal(stepWall(THEMES[0], '', 1), '');
});

test('palette: a row of swatches is the colours that tell one theme from another', () => {
  assert.deepEqual(swatchOf({ vars: DARK }), ['#1a1b26', '#c0caf5', '#7aa2f7', '#bb9af7', '#f7768e', '#e0af68', '#9ece6a']);
  assert.deepEqual(swatchOf({}), []);
});

/** A canvas context that takes any call and remembers how many it got. */
function stubContext() {
  let calls = 0;
  const gradient = { addColorStop: () => undefined };
  const target = {};
  const ctx = new Proxy(target, {
    get: (obj, key) => (key === 'calls' ? calls : key in obj ? obj[key]
      : (...args) => { calls += 1; return /Gradient$/.test(String(key)) ? gradient : undefined; }),
    set: (obj, key, value) => { obj[key] = value; return true; },
  });
  return ctx;
}

test('wallpaper: every drawing draws, in a dark and in a light theme, at any size', () => {
  assert.ok(STYLES.length >= 12);
  STYLES.forEach((style) => {
    [[DARK, true], [LIGHT, false]].forEach(([vars, dark]) => {
      [[1600, 900], [320, 480]].forEach(([w, h]) => {
        const ctx = stubContext();
        paint(ctx, style, vars, dark, w, h);
        assert.ok(ctx.calls > 5, `${style} ${dark ? 'dark' : 'light'} ${w}`);
      });
    });
  });
});

test('wallpaper: a window with no size is not drawn into, and drawing it ends', () => {
  STYLES.forEach((style) => {
    [[0, 300], [300, 0], [0, 0]].forEach(([w, h]) => {
      const ctx = stubContext();
      paint(ctx, style, DARK, true, w, h);
      assert.equal(ctx.calls, 0, `${style} ${w}x${h}`);
    });
  });
});

test('palette: before the server has said which themes there are, the remembered one is taken at its word', () => {
  assert.equal(startWith('my-own', true), 'my-own');
  assert.equal(startWith('', true), 'tokyo-night');
  assert.equal(startWith('', false), 'catppuccin-latte');
});

test('pictures: one of exactly the size allowed is taken', () => {
  const { checkImages } = require('../lib/images');
  const bytes = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(41, 1)]);
  const image = { type: 'image/png', data: bytes.toString('base64') };
  assert.equal(checkImages([image], { maxBytes: bytes.length }).ok, true);
  assert.equal(checkImages([image], { maxBytes: bytes.length - 1 }).ok, false);
});

test('wallpaper: a theme names its drawing; one that names none always gets the same one', () => {
  assert.equal(styleFor({ name: 'x', wallpaper: 'waves' }), 'waves');
  const given = styleFor({ name: 'my-theme', wallpaper: 'nothing-like-it' });
  assert.ok(STYLES.includes(given));
  assert.equal(styleFor({ name: 'my-theme' }), given);
});

test('bar: three groups of items; what is not a list of names falls back to the bar Flaude comes with', () => {
  assert.deepEqual(PRESET, { left: ['workspaces'], center: ['clock', 'day'], right: ['limits', 'inbox', 'models', 'theme'] });
  assert.deepEqual(normalise(null), PRESET);
  assert.deepEqual(normalise('x'), PRESET);
  assert.deepEqual(normalise([]), PRESET);
  assert.deepEqual(normalise({ left: ['clock'], center: 'nope', right: ['weather', 'clock', 'Bad Name', 7, 'weather'] }),
    { left: ['clock'], center: [], right: ['weather'] });
  assert.deepEqual(normalise({}), { left: [], center: [], right: [] });
  assert.deepEqual(customOf({ left: ['clock', 'weather'], center: [], right: ['theme', 'cpu'] }), ['weather', 'cpu']);
  const raw = { left: ['clock'] };
  normalise(raw);
  assert.deepEqual(raw, { left: ['clock'] });
});

test('keys: Alt+T is the theme menu, with Shift the palette before; Alt+P steps the wallpaper', () => {
  const key = (code, more) => ({ code, altKey: true, ...more });
  assert.deepEqual(actionOf(key('KeyT')), { name: 'themes' });
  assert.deepEqual(actionOf(key('KeyT', { shiftKey: true })), { name: 'palette', back: true });
  assert.deepEqual(actionOf(key('KeyP')), { name: 'wall', own: false });
  assert.deepEqual(actionOf(key('KeyP', { shiftKey: true })), { name: 'wall', own: true });
});

async function boot() {
  const dataDir = tempDir('flaude-look-');
  const app = create({ dataDir, spawnClaude: () => ({ send() {}, interrupt() {}, close() {} }), checkClaude: async () => 'ok',
    detectModels: async () => ({ names: [], ask: async () => '' }), sessions: { list: async () => [], load: async () => null }, scout: async () => '' });
  await app.ready;
  const server = http.createServer(app.handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (url, body) => {
    const res = await fetch(base + url, body === undefined ? undefined
      : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const type = res.headers.get('content-type') || '';
    return { status: res.status, type, body: type.includes('json') ? await res.json() : Buffer.from(await res.arrayBuffer()) };
  };
  return { call, dataDir, stop: () => { app.close(); server.close(); } };
}

test('app: themes come as a list and as a stylesheet; one added to the data folder shows with no restart', async () => {
  const t = await boot();
  try {
    const first = (await t.call('/api/themes')).body;
    assert.equal(first.themes.length, 12);
    assert.deepEqual(first.skipped, []);
    fs.mkdirSync(path.join(t.dataDir, 'themes', 'mine'), { recursive: true });
    fs.writeFileSync(path.join(t.dataDir, 'themes', 'mine', 'colors.toml'), 'background = "#101010"\nforeground = "#eeeeee"\naccent = "#ff8800"\n');
    assert.ok((await t.call('/api/themes')).body.themes.some((theme) => theme.name === 'mine' && theme.own));
    const css = await t.call('/themes.css');
    assert.deepEqual([css.status, css.type], [200, 'text/css; charset=utf-8']);
    assert.match(String(css.body), /\[data-theme="mine"\]/);
  } finally { t.stop(); }
});

test('app: a picture becomes a theme\'s wallpaper only when it is a picture, small enough, for a theme that exists', async () => {
  const t = await boot();
  try {
    const good = await t.call('/api/wallpaper', { theme: 'nord', type: 'image/png', data: PNG });
    assert.equal(good.status, 200);
    const shown = await t.call(`/api/wallpaper?theme=nord&file=${good.body.file}`);
    assert.deepEqual([shown.status, shown.type, shown.body.length], [200, 'image/png', 48]);
    assert.ok(fs.existsSync(path.join(t.dataDir, 'backgrounds', 'nord', good.body.file)));
    const wrong = [
      { theme: 'nord', type: 'image/svg+xml', data: PNG },
      { theme: 'nord', type: 'image/jpeg', data: PNG },
      { theme: 'nord', type: 'image/png', data: 'not base64!' },
      { theme: 'nowhere', type: 'image/png', data: PNG },
      { theme: '../nord', type: 'image/png', data: PNG },
      { theme: 'nord' },
    ];
    for (const body of wrong) assert.equal((await t.call('/api/wallpaper', body)).status, 400, JSON.stringify(body).slice(0, 60));
    assert.equal((await t.call('/api/wallpaper?theme=nord&file=..%2Fcolors.toml')).status, 404);
    assert.equal((await t.call('/api/wallpaper?theme=nord&file=missing.png')).status, 404);
  } finally { t.stop(); }
});

test('app: a theme is copied to the data folder; the bar and a person\'s own item come from there', async () => {
  const t = await boot();
  try {
    const copy = await t.call('/api/theme/copy', { name: 'kanagawa' });
    assert.deepEqual([copy.status, copy.body.name], [200, 'kanagawa-mine']);
    assert.equal((await t.call('/api/theme/copy', { name: '../x' })).status, 400);
    assert.deepEqual((await t.call('/api/bar')).body, { left: ['workspaces'], center: ['clock', 'day'], right: ['limits', 'inbox', 'models', 'theme'], scripts: [], note: '' });
    fs.mkdirSync(path.join(t.dataDir, 'bar'));
    fs.writeFileSync(path.join(t.dataDir, 'bar', 'hello.js'), 'FlaudeBar.item({ name: "hello", text: () => "hi" });');
    const script = await t.call('/bar/hello.js');
    assert.deepEqual([script.status, script.type], [200, 'text/javascript; charset=utf-8']);
    assert.equal((await t.call('/bar/nothing.js')).status, 404);
    assert.equal((await t.call('/bar/..%2Fbar.json')).status, 404);
  } finally { t.stop(); }
});
