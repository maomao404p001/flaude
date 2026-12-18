/**
 * The rule an action is pointed at (lib/actioncss.js): an `element` blank names one stylesheet rule by its
 * selector, with or without its place, and only that rule's declarations are changed. Through css-color and
 * css-size as a person's Claude would run them.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { rulesIn, rulesOfFile, parseElement, membersOf } = require('../lib/actioncss');
const { createRunner } = require('../lib/actionrun');
const { createActions, checkValues, checkMeta, lineOf } = require('../lib/actions');
const { makeFolder, read, drop, tempDir } = require('../dev/actionfixture');

const runner = createRunner();
const CSS = [
  ':root { --accent: #b45309; --gap: 16px }',
  '/* .hero h1 { font-size: 99px } */',
  '.hero h1, .hero h2 { font-size: 32px; color: var(--accent); margin: 0 0 16px }',
  '.btn { background: #b45309 url("a;b}.png") no-repeat; border: 1px solid red; padding: 8px 16px; color: white }',
  '.btn:hover { background: #92400e }',
  '@media (max-width: 600px) {',
  '  .hero h1 { font-size: 24px }',
  '  .btn { padding: 6px 12px }',
  '}',
  '@keyframes pulse { from { font-size: 1px } to { font-size: 2px } }',
  '.card { padding: 20px; .title { font-size: 18px } border-radius: 8px }',
  '',
].join('\n');
const PAGE = '<!doctype html>\n<title>x</title>\n<style>\n  .note { color: #333; font-size: 14px }\n</style>\n<p class="note">a</p>\n';

async function act(name, dir, values) {
  const dataDir = tempDir('actlib');
  try {
    const action = createActions({ dataDir }).read(name);
    const checked = checkValues(action, values);
    assert.equal(checked.ok, true, checked.error);
    return await runner.run({ runFile: action.runFile, dir, params: checked.value });
  } finally { fs.rmSync(dataDir, { recursive: true, force: true }); }
}

test('action css: the rules of a stylesheet are read with their lines; comments, strings, @keyframes and nested rules do not mislead', () => {
  const rules = rulesIn(CSS);
  assert.deepEqual(rules.map((one) => `${one.selector}@${one.line}`), [':root@1', '.hero h1,.hero h2@3', '.btn@4', '.btn:hover@5', '.hero h1@7', '.btn@8', '.card@11']);
  assert.deepEqual(rules[2].declarations.map((d) => d.property), ['background', 'border', 'padding', 'color']);
  assert.equal(rules[2].declarations[0].value, '#b45309 url("a;b}.png") no-repeat');
  assert.deepEqual(rules[6].declarations.map((d) => `${d.property}:${d.value}`), ['padding:20px', 'border-radius:8px'], 'a nested rule is stepped over');
  assert.deepEqual(membersOf('a:is(b, c) ,  d > e'), ['a:is(b,c)', 'd>e']);
  assert.deepEqual(rulesOfFile('index.html', PAGE).map((one) => `${one.selector}@${one.line}`), ['.note@4']);
  assert.deepEqual(parseElement('.hero  h1 @ /css/style.css:12'), { selector: '.hero h1', file: 'css/style.css', line: 12 });
  assert.deepEqual(parseElement('@ style.css:3'), { selector: '', file: 'style.css', line: 3 });
  assert.throws(() => parseElement('  '), /a selector as the stylesheet writes it/);
});

test('action css: an element blank is a kind of its own, and a blank marked optional may be left out', () => {
  const meta = checkMeta({ name: 'x', says: 'x', params: [{ name: 'which', kind: 'text' }, { name: 'element', kind: 'element', optional: true, hint: '.a' }] });
  assert.equal(meta.ok, true, meta.error);
  assert.equal(lineOf(meta.value), 'x — x (which:text, element?:element)');
  assert.deepEqual(checkValues(meta.value, { which: 'a' }), { ok: true, value: { which: 'a', element: '' } });
  assert.deepEqual(checkValues(meta.value, { which: 'a', element: '.hero h1 @ style.css:3' }).value.element, '.hero h1 @ style.css:3');
  assert.match(checkValues(meta.value, { which: 'a', element: '.a { color: red }' }).error, /a selector is needed/);
  assert.match(checkValues(meta.value, { element: '.a' }).error, /which is not filled in/);
});

test('action css: css-size with an element changes that rule only, and asks which when several set it', async () => {
  const dir = makeFolder({ 'css/style.css': CSS, 'index.html': PAGE });
  try {
    const many = await act('css-size', dir, { which: 'font-size', times: 1.5, element: '.hero h1' });
    assert.equal(many.ok, false);
    assert.match(many.error, /2 rules for \.hero h1 set that; say which with its place: \.hero h1,\.hero h2 @ css\/style\.css:3, \.hero h1 @ css\/style\.css:7/);
    assert.equal(read(dir, 'css/style.css'), CSS, 'nothing is written when it is not sure');
    const one = await act('css-size', dir, { which: 'font-size', times: 1.5, element: '.hero h1 @ style.css:3' });
    assert.equal(one.ok, true, one.error);
    assert.equal(read(dir, 'css/style.css'), CSS.replace('font-size: 32px', 'font-size: 48px'));
    assert.match(one.note, /\.hero h1,\.hero h2（css\/style\.css:3）font-size: 32px → 48px/);
    const byLine = await act('css-size', dir, { which: 'padding', times: 2, element: '@ css/style.css:8' });
    assert.equal(byLine.ok, true, byLine.error);
    assert.match(read(dir, 'css/style.css'), /\.btn \{ padding: 12px 24px \}/);
    assert.match(read(dir, 'css/style.css'), /padding: 8px 16px; color: white/, 'the same selector elsewhere is left');
    const whole = await act('css-size', dir, { which: 'padding', times: 0.5, element: '.card @ C:/work/shop/css/style.css:11' });
    assert.equal(whole.ok, true, whole.error);
    assert.match(read(dir, 'css/style.css'), /\.card \{ padding: 10px;/, 'a dev server\'s whole path on disk still finds the project\'s file');
    const inPage = await act('css-size', dir, { which: 'font-size', times: 2, element: '.note' });
    assert.equal(inPage.ok, true, inPage.error);
    assert.equal(read(dir, 'index.html'), PAGE.replace('14px', '28px'));
  } finally { drop(dir); }
});

test('action css: a rule that is not there, a line outside any rule, and a property the rule does not set are each said plainly', async () => {
  const dir = makeFolder({ 'style.css': CSS, 'old/style.css': '.x { color: red }\n', 'a/site.css': '.y { gap: 2px }\n', 'b/site.css': '.y { gap: 2px }\n' });
  try {
    assert.match((await act('css-size', dir, { which: 'font-size', times: 2, element: 'h1' })).error, /no rule here has the selector h1; rules that mention h1: \.hero h1,\.hero h2 @ style\.css:3, \.hero h1 @ style\.css:7/);
    assert.match((await act('css-size', dir, { which: 'gap', times: 2, element: '.btn:hover' })).error, /the rule for \.btn:hover does not set that: \.btn:hover @ style\.css:5 sets background/);
    assert.match((await act('css-size', dir, { which: 'padding', times: 2, element: '.btn @ style.css:10' })).error, /line 10 of style\.css is not inside a rule/, 'the path from the top is that file, whatever else ends the same');
    assert.match((await act('css-size', dir, { which: 'padding', times: 2, element: '.x @ tyle.css:1' })).error, /no stylesheet or page of this project is called tyle\.css/);
    assert.match((await act('css-size', dir, { which: 'padding', times: 2, element: '.card @ nowhere.css:1' })).error, /no stylesheet or page of this project is called nowhere\.css/);
    assert.match((await act('css-size', dir, { which: 'gap', times: 2, element: '.y @ /site.css:1' })).error, /site\.css could be a\/site\.css, b\/site\.css: give more of its path/);
    assert.equal(read(dir, 'style.css'), CSS);
  } finally { drop(dir); }
  const one = makeFolder({ 'style.css': CSS });
  try {
    assert.match((await act('css-size', one, { which: 'padding', times: 2, element: '.hero h1 @ style.css:4' })).error, /line 4 of style\.css is in the rule \.btn, not \.hero h1/);
    assert.match((await act('css-size', one, { which: 'padding', times: 2, element: '@ style.css:2' })).error, /line 2 of style\.css is not inside a rule/);
  } finally { drop(one); }
});

test('action css: css-color with an element changes the colour of one property, or one colour as written, in that rule only', async () => {
  const dir = makeFolder({ 'style.css': CSS });
  try {
    const bg = await act('css-color', dir, { from: 'background', color: '#2563eb', element: '.btn @ style.css:4' });
    assert.equal(bg.ok, true, bg.error);
    assert.match(read(dir, 'style.css'), /\.btn \{ background: #2563eb url\("a;b\}\.png"\) no-repeat; border: 1px solid red;/);
    assert.match(read(dir, 'style.css'), /--accent: #b45309;/, 'the same colour elsewhere is left');
    const word = await act('css-color', dir, { from: 'red', color: 'teal', element: '@ style.css:4' });
    assert.equal(word.ok, true, word.error);
    assert.match(read(dir, 'style.css'), /border: 1px solid teal;/);
    const whole = await act('css-color', dir, { from: 'color', color: '#111', element: '@ style.css:4' });
    assert.match(read(dir, 'style.css'), /padding: 8px 16px; color: #111 \}/, whole.error);
    const viaVar = await act('css-color', dir, { from: 'color', color: 'navy', element: '.hero h2' });
    assert.match(read(dir, 'style.css'), /font-size: 32px; color: navy; margin/, viaVar.error);
    const literal = await act('css-color', dir, { from: '#92400E', color: 'black', element: '.btn:hover' });
    assert.match(read(dir, 'style.css'), /\.btn:hover \{ background: black \}/, literal.error);
    const none = await act('css-color', dir, { from: 'outline', color: 'red', element: '.btn:hover' });
    assert.match(none.error, /does not set that/);
    const root = await act('css-color', dir, { from: 'accent', color: '#000', element: ':root' });
    assert.match(read(dir, 'style.css'), /--accent: #000; --gap/, root.error);
  } finally { drop(dir); }
  const two = makeFolder({ 'style.css': '.g { background: linear-gradient(#fff, #000) }\n' });
  try {
    assert.match((await act('css-color', two, { from: 'background', color: 'red', element: '.g' })).error, /has 2 colours written as #hex or a function; give the colour it is now as from/);
    assert.equal((await act('css-color', two, { from: '#fff', color: 'red', element: '.g' })).ok, true);
    assert.equal(read(two, 'style.css'), '.g { background: linear-gradient(red, #000) }\n');
  } finally { drop(two); }
});

test('action css: without an element the two starters do what they did', async () => {
  const dir = makeFolder({ 'style.css': CSS });
  try {
    assert.equal((await act('css-size', dir, { which: '--gap', times: 2 })).ok, true);
    assert.match(read(dir, 'style.css'), /--gap: 32px/);
    assert.equal((await act('css-color', dir, { from: '--accent', color: 'teal' })).ok, true);
    assert.match(read(dir, 'style.css'), /--accent: teal;/);
    assert.equal(path.basename(dir), 'site');
  } finally { drop(dir); }
});
