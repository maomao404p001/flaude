/**
 * The cures for what a newcomer stumbled on (docs/first-day.md), in the page's own words and choices:
 * the picker's first row on a machine with no project, a typed folder that is not there, the closed ones in
 * the list, the welcome without other models, the key sheet's order, the pill while Claude only thinks,
 * the new project's place under home, and the start lines in the terminal.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startRow, pathRow } = require('../public/projects.js');
const { closedHint, KEY_GROUPS } = require('../public/keys.js');
const welcome = require('../public/welcome.js');
const { pillOf } = require('../public/follow.js');
const { pathView } = require('../public/newname.js');
const { startLines, shouldOpen } = require('../lib/startup');
const { noticeFate } = require('../public/notice.js');
const { HELP_WORDS } = require('../public/tip.js');
const { tempDir } = require('./fixtures/tmp');

const HOME = { cwd: 'C:\\Users\\me', name: 'me', at: 0, count: 0, home: true };
const SHOP = { cwd: 'C:\\code\\webshop', name: 'webshop', at: 5, count: 2 };

test('picker: with no project yet 開新專案 is chosen to begin with; with projects the latest one is', () => {
  assert.equal(startRow({ fresh: true, typed: '', projects: [HOME] }), 0, 'only the home folder: 開新專案');
  assert.equal(startRow({ fresh: true, typed: '', projects: [] }), 0);
  assert.equal(startRow({ fresh: true, typed: '', projects: [SHOP, HOME] }), 1, 'the latest project, after 開新專案');
  assert.equal(startRow({ fresh: true, typed: 'web', projects: [SHOP, HOME] }), 0, 'typing: no 開新專案 row');
  assert.equal(startRow({ fresh: false, typed: '', projects: [HOME] }), 0);
  assert.equal(startRow({ fresh: true, typed: '', projects: [HOME], back: true }), 1, 'the way back stays first after 開新專案');
});

test('picker: a typed folder says whether it is there before Enter goes anywhere', () => {
  assert.deepEqual(pathRow('C:\\no\\such', null), { state: 'checking', words: '在這個資料夾做事' });
  assert.deepEqual(pathRow('C:\\no\\such', { ok: false, error: '找不到這個資料夾' }), { state: 'missing', words: '沒有這個資料夾' });
  assert.deepEqual(pathRow('C:\\no\\such', { ok: false, error: '那不是資料夾' }), { state: 'missing', words: '那不是資料夾' });
  assert.deepEqual(pathRow('C:\\code', { ok: true }), { state: 'there', words: '在這個資料夾做事' });
});

test('list: its foot says how many are closed and the key that shows them', () => {
  assert.equal(closedHint(0, false), '');
  assert.equal(closedHint(1, false), '已關閉和健檢 1 · Ctrl+K H 顯示');
  assert.equal(closedHint(3, true), '');
});

test('welcome: without codex or agy the other models are not offered, and the list is still done without them', () => {
  assert.ok(welcome.stepsFor(true).some((step) => step.id === 'others'));
  assert.ok(!welcome.stepsFor(false).some((step) => step.id === 'others'));
  const all = welcome.stepsFor(false).reduce((state, step) => welcome.did(state, step.id), welcome.read(''));
  assert.equal(welcome.showing(all), false, 'done when every offered step is done');
  const most = ['say', 'more'].reduce((state, id) => welcome.did(state, id), welcome.read(''));
  assert.equal(welcome.showing(most), true, 'until then it stays');
});

test('key sheet: talking and tiles first, the day after', () => {
  const titles = KEY_GROUPS.map((group) => group.title);
  assert.deepEqual(titles.slice(0, 2), ['說話', '格子']);
  assert.ok(titles.indexOf('今天') > titles.indexOf('做事'));
  const first = KEY_GROUPS.slice(0, 2).flatMap((group) => group.rows.map((row) => row.keys));
  ['Enter', 'Esc', 'Alt+Enter', 'Alt+← ↑ ↓ →', 'Alt+1 … 9', 'Alt+W'].forEach((keys) => assert.ok(first.includes(keys), keys));
});

test('pill: nothing to jump to while Claude only thinks and nothing has been written', () => {
  assert.equal(pillOf({ busy: true, thinking: true, top: 0, view: 600, height: 700, room: 0 }), '');
  assert.equal(pillOf({ busy: true, thinking: false, top: 0, view: 600, height: 2000, room: 0 }), '↓ 還在寫');
});

test('new project: a parent under home is shown from ~', () => {
  assert.equal(pathView('C:\\Users\\me\\projects', '\\', 'novel-tool', 'C:\\Users\\me').parent, '~\\projects\\');
  assert.equal(pathView('/home/me/projects', '/', 'novel-tool', '/home/me').parent, '~/projects/');
  assert.equal(pathView('D:\\work', '\\', 'novel-tool', 'C:\\Users\\me').parent, 'D:\\work\\');
  assert.equal(pathView('C:\\Users\\meme\\x', '\\', 'a-b', 'C:\\Users\\me').parent, 'C:\\Users\\meme\\x\\', 'a longer name is not under home');
});

test('terminal: the address, that the window keeps it running, Ctrl+C; the browser opens only on a first run', () => {
  const lines = startLines({ port: 4497, pid: 12 });
  assert.match(lines, /http:\/\/127\.0\.0\.1:4497/);
  assert.match(lines, /關掉.*停/);
  assert.match(lines, /Ctrl\+C/);
  assert.equal(shouldOpen({ argv: [], env: {}, seen: false }), true);
  assert.equal(shouldOpen({ argv: [], env: {}, seen: true }), false, 'a page has connected before');
  assert.equal(shouldOpen({ argv: ['--no-open'], env: {}, seen: false }), false);
  assert.equal(shouldOpen({ argv: [], env: { FLAUDE_NO_BROWSER: '1' }, seen: false }), false);
});

test('notices: trouble goes after a few seconds or the next key, news after longer, the server being gone stays until it is back', () => {
  assert.deepEqual(noticeFate('trouble'), { ms: 6000, onKey: true });
  assert.deepEqual(noticeFate('news'), { ms: 12000, onKey: false });
  assert.deepEqual(noticeFate('stay'), { ms: 0, onKey: false });
});

test('words on hover and focus: each strange word has one line', () => {
  ['bag', 'turns', 'pm', 'day', 'carried'].forEach((key) => assert.ok(HELP_WORDS[key] && HELP_WORDS[key].length < 80, key));
});

test('a data folder older than the first-run marker does not count as a first run', () => {
  const { pageSeen } = require('../lib/startup');
  const dir = tempDir('flaude-seen-');
  assert.equal(pageSeen(dir), false, 'an empty data folder: a first run');
  require('fs').writeFileSync(require('path').join(dir, 'workspace.json'), '{}');
  assert.equal(pageSeen(dir), true, 'a workspace is already there: the browser is not opened on him');
});
