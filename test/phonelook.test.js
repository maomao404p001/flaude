/** The phone's theme menu (public/phonelook.js): its rows, and which theme a choice comes to. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { rowsOf, themeFor, wallFor, readWalls } = require('../public/phonelook.js');

const OWN = { name: 'nord-mine', dark: true, own: true };
const THEMES = [{ name: 'tokyo-night', dark: true }, { name: 'nord', dark: true }, { name: 'catppuccin-latte', dark: false }];
const kinds = (rows) => rows.map((row) => (row.kind === 'theme' ? row.theme.name : row.kind === 'group' ? `[${row.key}]` : row.kind));

test('the menu: follow the phone, then groups with one open at most; typing leaves only the themes that match', () => {
  assert.deepEqual(kinds(rowsOf(THEMES, '')), ['follow', '[dark]', '[light]', '[make]']);
  assert.deepEqual(kinds(rowsOf(THEMES, '', 'dark')), ['follow', '[dark]', 'tokyo-night', 'nord', '[light]', '[make]']);
  assert.deepEqual(kinds(rowsOf(THEMES.concat(OWN), '', 'make')), ['follow', '[own]', '[dark]', '[light]', '[make]', 'copy', 'wall']);
  assert.deepEqual(kinds(rowsOf(THEMES, 'nor')), ['nord']);
  assert.deepEqual(kinds(rowsOf(THEMES, '亮')), ['catppuccin-latte']);
  assert.deepEqual(kinds(rowsOf(THEMES, 'zzz')), []);
});

test('nothing chosen follows the phone; a theme that is gone does too; one chosen is believed until the list comes', () => {
  assert.equal(themeFor('', true, THEMES), 'tokyo-night');
  assert.equal(themeFor('', false, []), 'catppuccin-latte');
  assert.equal(themeFor('nord', false, THEMES), 'nord');
  assert.equal(themeFor('gone', false, THEMES), 'catppuccin-latte');
  assert.equal(themeFor('nord-mine', true, []), 'nord-mine');
});

test('a theme with pictures shows its first one until another, or its own drawing, is chosen', () => {
  const race = { name: 'race', walls: ['a.png', 'b.png'] };
  assert.equal(wallFor(race, {}), 'a.png');
  assert.equal(wallFor(race, { race: 'b.png' }), 'b.png');
  assert.equal(wallFor(race, { race: '' }), '');
  assert.equal(wallFor(race, { race: 'gone.png' }), 'a.png');
  assert.equal(wallFor({ name: 'nord' }, {}), '');
});

test('the wallpapers kept: anything that is not a plain object is none', () => {
  assert.deepEqual(readWalls('{"nord":"a.png"}'), { nord: 'a.png' });
  ['', 'x', '[]', 'null', '3'].forEach((bad) => assert.deepEqual(readWalls(bad), {}));
});
