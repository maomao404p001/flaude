const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { parseFlat } = require('../lib/toml');
const { paletteOf, cssOf, createThemes } = require('../lib/themes');
const { createBarFile } = require('../lib/barfile');
const { PALETTES } = require('../public/palette.js');
const { STYLES } = require('../public/wall.js');
const { tempDir } = require('./fixtures/tmp');

const BUILT_IN = path.join(__dirname, '..', 'themes');
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40, 1)]);
// The shape of a theme from Omarchy: its own names only, none of Flaude's.
const OMARCHY = ['mode = "dark"', '', 'accent = "#7aa2f7"', 'muted = "#414868"', 'background = "#1a1b26"', 'dark_background = "#13141c"',
  'lighter_background = "#24283b"', 'foreground = "#a9b1d6"', 'dark_foreground = "#565f89"', 'bright_foreground = "#c0caf5"',
  'red = "#f7768e"', 'yellow = "#e0af68"', 'green = "#9ece6a"', 'magenta = "#ad8ee6"'].join('\n');

function scratch() {
  const dataDir = tempDir('flaude-themes-');
  const put = (name, text) => {
    fs.mkdirSync(path.join(dataDir, 'themes', name), { recursive: true });
    fs.writeFileSync(path.join(dataDir, 'themes', name, 'colors.toml'), text);
  };
  return { dataDir, put, themes: createThemes({ builtinDir: BUILT_IN, dataDir }) };
}

test('toml: flat keys with strings, numbers and comments; what is not understood is left out', () => {
  const read = parseFlat('# a note\nmode = "dark"\n\naccent = "#7aa2f7" # the blue\ntile_saturation = 72\nflag = true\n[section]\nnonsense\nname = \'single\'\n');
  assert.deepEqual(read, { mode: 'dark', accent: '#7aa2f7', tile_saturation: 72, flag: true, name: 'single' });
  assert.deepEqual(parseFlat(''), {});
});

test('themes: a palette written in full is used as written', () => {
  const made = paletteOf(parseFlat(fs.readFileSync(path.join(BUILT_IN, 'tokyo-night', 'colors.toml'), 'utf8')));
  assert.equal(made.ok, true);
  assert.equal(made.value.dark, true);
  assert.deepEqual(made.value.vars, { desk: '#13141c', bg: '#1a1b26', soft: '#24283b', line: '#2f3449', faint: '#4a5173', fg: '#c0caf5', mid: '#a9b1d6', dim: '#7982a9',
    accent: '#7aa2f7', ask: '#bb9af7', red: '#f7768e', yellow: '#e0af68', green: '#9ece6a', ts: '72%', tl: '70%' });
  assert.equal(made.value.wallpaper, 'skyline');
});

test('themes: a theme with only Omarchy\'s names works: the rest is worked out from them', () => {
  const made = paletteOf(parseFlat(OMARCHY));
  assert.equal(made.ok, true);
  const { vars, dark } = made.value;
  assert.equal(dark, true);
  assert.deepEqual([vars.bg, vars.fg, vars.mid, vars.dim, vars.desk, vars.soft, vars.faint, vars.ask],
    ['#1a1b26', '#c0caf5', '#a9b1d6', '#565f89', '#13141c', '#24283b', '#414868', '#ad8ee6']);
  Object.keys(vars).filter((key) => key !== 'ts' && key !== 'tl').forEach((key) => assert.match(vars[key], /^#[0-9a-f]{6}$/, key));
  // With no mode written, a pale background is a light theme.
  assert.equal(paletteOf({ background: '#ffffff', foreground: '#222222', accent: '#0055aa' }).value.dark, false);
  assert.equal(paletteOf({ background: '#fff', foreground: '#222', accent: '#05a' }).value.vars.bg, '#ffffff');
});

test('themes: a palette that cannot be used says why, in plain words', () => {
  assert.deepEqual(paletteOf({ foreground: '#ffffff', accent: '#ffffff' }), { ok: false, error: 'colors.toml 少了 background' });
  assert.deepEqual(paletteOf({ background: 'blue', foreground: '#ffffff', accent: '#ffffff' }), { ok: false, error: 'background 不是 #rrggbb 這種顏色' });
  assert.equal(paletteOf({ background: '#000000', foreground: '#ffffff', accent: '#ffffff', desk: 'url(x)' }).ok, false);
});

test('themes: the ones Flaude comes with are folders in the same form, one wallpaper each of its own', () => {
  const { themes, skipped } = scratch().themes.list();
  assert.deepEqual(skipped, []);
  assert.deepEqual(themes.map((theme) => ({ name: theme.name, dark: theme.dark })), PALETTES);
  assert.ok(themes.every((theme) => theme.own === false && STYLES.includes(theme.wallpaper)));
  assert.equal(new Set(themes.map((theme) => theme.wallpaper)).size, themes.length);
});

test('themes: a folder added to the data folder is listed at once, a bad one is skipped with a note', () => {
  const t = scratch();
  const before = t.themes.list().themes.length;
  t.put('mine', OMARCHY);
  t.put('broken', 'background = "nope"');
  t.put('Bad Name', OMARCHY);
  fs.mkdirSync(path.join(t.dataDir, 'themes', 'empty'));
  const { themes, skipped } = t.themes.list();
  assert.equal(themes.length, before + 1);
  const mine = themes.find((theme) => theme.name === 'mine');
  assert.deepEqual([mine.own, mine.dark, mine.vars.accent], [true, true, '#7aa2f7']);
  assert.deepEqual(skipped.map((one) => one.name).sort(), ['Bad Name', 'broken', 'empty']);
  assert.ok(skipped.every((one) => typeof one.why === 'string' && one.why.length > 0));
  // One of the person's own with a built-in's name stands in its place.
  t.put('nord', OMARCHY);
  const nord = t.themes.list().themes.filter((theme) => theme.name === 'nord');
  assert.deepEqual(nord.map((theme) => theme.own), [true]);
});

test('themes: the stylesheet has every theme, the first one as the default', () => {
  const t = scratch();
  t.put('mine', OMARCHY);
  const css = t.themes.css();
  assert.match(css, /^:root, \[data-theme="tokyo-night"\] \{/m);
  assert.match(css, /\[data-theme="mine"\] \{[^}]*color-scheme: dark;[^}]*--accent: #7aa2f7;/);
  assert.match(css, /\[data-theme="catppuccin-latte"\] \{[^}]*color-scheme: light;/);
  assert.equal(cssOf([], ''), '');
});

test('themes: wallpapers belong to a theme; one that is added is kept in the data folder', () => {
  const t = scratch();
  assert.deepEqual(t.themes.list().themes.find((theme) => theme.name === 'nord').walls, []);
  t.put('mine', OMARCHY);
  fs.mkdirSync(path.join(t.dataDir, 'themes', 'mine', 'backgrounds'));
  fs.writeFileSync(path.join(t.dataDir, 'themes', 'mine', 'backgrounds', 'road.png'), PNG);
  fs.writeFileSync(path.join(t.dataDir, 'themes', 'mine', 'backgrounds', 'notes.txt'), 'x');
  const added = t.themes.addWall('mine', { type: 'image/png', data: PNG.toString('base64') });
  assert.equal(added.ok, true);
  assert.match(added.value, /^[\w-]+\.png$/);
  assert.ok(fs.existsSync(path.join(t.dataDir, 'backgrounds', 'mine', added.value)));
  assert.deepEqual(t.themes.list().themes.find((theme) => theme.name === 'mine').walls, [added.value, 'road.png'].sort());
  assert.equal(t.themes.wallFile('mine', 'road.png').type, 'image/png');
  assert.ok(t.themes.wallFile('mine', added.value).file.startsWith(t.dataDir));
  // A built-in takes one too, in the data folder, never in the repo.
  const onNord = t.themes.addWall('nord', { type: 'image/png', data: PNG.toString('base64') });
  assert.ok(fs.existsSync(path.join(t.dataDir, 'backgrounds', 'nord', onNord.value)));
  assert.equal(fs.existsSync(path.join(BUILT_IN, 'nord', 'backgrounds')), false);
  assert.equal(t.themes.addWall('nowhere', { type: 'image/png', data: PNG.toString('base64') }).ok, false);
});

test('themes: a wallpaper is only ever read from inside its theme', () => {
  const t = scratch();
  t.put('mine', OMARCHY);
  ['../colors.toml', '..\\colors.toml', 'colors.toml', '', 'a/b.png', '.png', 'x.svg'].forEach((file) => assert.equal(t.themes.wallFile('mine', file), null, file));
  assert.equal(t.themes.wallFile('../mine', 'road.png'), null);
  assert.equal(t.themes.wallFile('mine', 'missing.png'), null);
});

test('themes: a built-in is copied into the data folder to be changed', () => {
  const t = scratch();
  const made = t.themes.copy('gruvbox');
  assert.equal(made.ok, true);
  assert.equal(made.value.name, 'gruvbox-mine');
  assert.equal(made.value.dir, path.join(t.dataDir, 'themes', 'gruvbox-mine'));
  const { themes } = t.themes.list();
  const [from, copy] = ['gruvbox', 'gruvbox-mine'].map((name) => themes.find((theme) => theme.name === name));
  assert.deepEqual(copy.vars, from.vars);
  assert.deepEqual([copy.own, copy.wallpaper], [true, from.wallpaper]);
  assert.equal(t.themes.copy('gruvbox').value.name, 'gruvbox-mine-2');
  // Where names differ only in their capitals (Windows, macOS), a folder already there is never written into.
  fs.mkdirSync(path.join(t.dataDir, 'themes', 'Nord-Mine'));
  assert.equal(t.themes.copy('nord').value.name, 'nord-mine-2');
  assert.equal(t.themes.copy('nowhere').ok, false);
});

test('docs: the theme and the bar written out in docs/themes.md are ones Flaude takes', () => {
  const page = fs.readFileSync(path.join(__dirname, '..', 'docs', 'themes.md'), 'utf8');
  const block = (kind) => new RegExp('```' + kind + '\\r?\\n([\\s\\S]*?)```').exec(page)[1];
  const made = paletteOf(parseFlat(block('toml')));
  assert.equal(made.ok, true);
  assert.deepEqual([made.value.dark, made.value.wallpaper, made.value.font, made.value.vars.ts], [true, 'skyline', 'plex', '72%']);
  assert.ok(STYLES.every((style) => block('toml').includes(style)), 'every drawing is named');
  assert.deepEqual(JSON.parse(block('json')), { left: ['workspaces'], center: ['clock', 'day'], right: ['limits', 'inbox', 'models', 'theme'] });
});

test('bar file: with nothing in the data folder the bar is the one Flaude comes with', () => {
  const dataDir = tempDir('flaude-bar-');
  const bar = createBarFile({ dataDir });
  assert.deepEqual(bar.read(), { left: ['workspaces'], center: ['clock', 'day'], right: ['limits', 'inbox', 'models', 'theme'], scripts: [], note: '' });
  fs.writeFileSync(path.join(dataDir, 'bar.json'), JSON.stringify({ left: ['clock', 'weather'], right: ['workspaces'] }));
  fs.mkdirSync(path.join(dataDir, 'bar'));
  fs.writeFileSync(path.join(dataDir, 'bar', 'weather.js'), '// mine');
  fs.writeFileSync(path.join(dataDir, 'bar', 'Not Ok.js'), '// no');
  assert.deepEqual(bar.read(), { left: ['clock', 'weather'], center: [], right: ['workspaces'], scripts: ['weather'], note: '' });
  assert.equal(bar.scriptFile('weather'), path.join(dataDir, 'bar', 'weather.js'));
  ['../bar', 'missing', 'Not Ok', ''].forEach((name) => assert.equal(bar.scriptFile(name), '', name));
  fs.writeFileSync(path.join(dataDir, 'bar.json'), '{ not json');
  const broken = bar.read();
  assert.deepEqual([broken.left, broken.center, broken.right], [['workspaces'], ['clock', 'day'], ['limits', 'inbox', 'models', 'theme']]);
  assert.ok(broken.note.length > 0);
});
