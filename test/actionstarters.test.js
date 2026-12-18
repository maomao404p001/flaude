/**
 * The actions Flaude comes with (actions/), each run on a small site: what it changes, what it leaves alone,
 * and that it says so plainly when the project does not have what it needs.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { createRunner } = require('../lib/actionrun');
const { createActions, checkValues } = require('../lib/actions');
const { makeFolder, read, drop, tempDir, SITE } = require('../dev/actionfixture');

const runner = createRunner();
const STARTERS = path.join(__dirname, '..', 'actions');

async function act(name, dir, values) {
  const dataDir = tempDir('actlib');
  try {
    const action = createActions({ dataDir }).read(name);
    assert.ok(action, `${name} is in the library a new data folder starts with`);
    const checked = checkValues(action, values);
    assert.equal(checked.ok, true, checked.error);
    return await runner.run({ runFile: action.runFile, dir, params: checked.value });
  } finally { fs.rmSync(dataDir, { recursive: true, force: true }); }
}

test('starters: each is a folder with a valid action.json and a run.js that asks for nothing but its tools', () => {
  const names = fs.readdirSync(STARTERS);
  assert.ok(names.length >= 3);
  const dataDir = tempDir('actlib');
  try {
    assert.deepEqual(createActions({ dataDir }).list().map((one) => one.name), names.slice().sort());
    names.forEach((name) => {
      const source = fs.readFileSync(path.join(STARTERS, name, 'run.js'), 'utf8');
      assert.doesNotMatch(source, /require\(|import |fetch\(|http/, `${name} reaches for nothing outside the project`);
    });
  } finally { fs.rmSync(dataDir, { recursive: true, force: true }); }
});

test('starters: css-color given a variable changes its definition and nothing that only looks like it', async () => {
  const dir = makeFolder();
  try {
    const ran = await act('css-color', dir, { from: 'accent', color: '#2563eb' });
    assert.deepEqual(ran.changed, ['style.css']);
    assert.equal(read(dir, 'style.css'), SITE['style.css'].replace('--accent: #b45309;', '--accent: #2563eb;'));
    const last = await act('css-color', dir, { from: '--ink', color: 'rgb(0 0 0 / 80%)' });
    assert.equal(last.ok, true);
    assert.match(read(dir, 'style.css'), /--ink: rgb\(0 0 0 \/ 80%\) \}/, 'a value closed by the brace keeps its space');
    const none = await act('css-color', dir, { from: '--nothing', color: 'red' });
    assert.equal(none.ok, false);
    assert.match(none.error, /no stylesheet here defines --nothing/);
  } finally { drop(dir); }
});

test('starters: css-color given the colour as it is written now changes every place it stands, in either spelling', async () => {
  const dir = makeFolder({ 'a.css': 'a { color: #FFAA00; border: 1px solid #fa0 }\nb { color: #ffaa001f; background: #fa01 }\n', 'b.html': '<p style="color:#ffaa00">x</p>\n<i style="color: rgb(1, 2,3)">y</i>\n', 'app.js': 'const c = "#ffaa00";\n' });
  try {
    const ran = await act('css-color', dir, { from: '#ffaa00', color: '#16a34a' });
    assert.equal(ran.ok, true, ran.error);
    assert.deepEqual(ran.changed.slice().sort(), ['a.css', 'b.html']);
    assert.equal(read(dir, 'a.css'), 'a { color: #16a34a; border: 1px solid #16a34a }\nb { color: #ffaa001f; background: #fa01 }\n', 'a longer colour that starts the same is another colour');
    assert.equal(read(dir, 'app.js'), 'const c = "#ffaa00";\n', 'only stylesheets and pages');
    const short = await act('css-color', dir, { from: '#16A34A', color: 'teal' });
    assert.match(read(dir, 'b.html'), /style="color:teal"/, short.error);
    const fn = await act('css-color', dir, { from: 'rgb(1,2,3)', color: '#000' });
    assert.match(read(dir, 'b.html'), /style="color: #000"/, fn.error);
    assert.match((await act('css-color', dir, { from: '#123456', color: 'red' })).error, /no stylesheet here has the colour #123456/);
    assert.match((await act('css-color', dir, { from: 'the blue one', color: 'red' })).error, /neither the name of a CSS variable nor a colour/);
  } finally { drop(dir); }
});

test('starters: css-size multiplies the lengths of one variable or one property and leaves the rest', async () => {
  const css = ':root { --radius: 10px; --gap: 1.5rem }\nh1 { font-size: 2rem; padding: 0 12px 1px; line-height: 1.4 }\np { font-size: 90%; --font-size: 5px; border-radius: var(--radius) }\n';
  const dir = makeFolder({ 'style.css': css, 'index.html': '<p style="font-size: 15px">x</p>\n' });
  try {
    const ran = await act('css-size', dir, { which: 'font-size', times: 1.2 });
    assert.equal(ran.ok, true, ran.error);
    assert.equal(read(dir, 'style.css'), css.replace('font-size: 2rem', 'font-size: 2.4rem'), 'a percentage, another property and a variable of a like name stay');
    assert.equal(read(dir, 'index.html'), '<p style="font-size: 18px">x</p>\n');
    await act('css-size', dir, { which: '--radius', times: '0.5' });
    assert.match(read(dir, 'style.css'), /--radius: 5px; --gap: 1\.5rem/);
    await act('css-size', dir, { which: 'padding', times: 0.25 });
    assert.match(read(dir, 'style.css'), /padding: 0 3px 1px;/, 'zero stays zero and a pixel never becomes none');
    assert.match((await act('css-size', dir, { which: 'margin', times: 2 })).error, /no stylesheet here sets margin to a length/);
    assert.match((await act('css-size', dir, { which: 'gap', times: 0 })).error, /above 0/);
    assert.match((await act('css-size', dir, { which: 'gap', times: 1 })).error, /changes nothing/);
  } finally { drop(dir); }
});

test('starters: replace-text changes the wording everywhere it stands, exactly, and not in lock files', async () => {
  const dir = makeFolder({ ...SITE, 'package.json': '{ "name": "tea-house", "description": "Tea House site" }\n', 'package-lock.json': '{ "name": "Tea House" }\n', 'app.min.js': 'var a="Tea House"', 'logo.png': 'Tea House' });
  try {
    const ran = await act('replace-text', dir, { from: 'Tea House', to: 'Hill & Leaf' });
    assert.equal(ran.ok, true, ran.error);
    assert.deepEqual(ran.changed.slice().sort(), ['index.html', 'manifest.json', 'menu.html', 'package.json']);
    assert.match(read(dir, 'index.html'), /<h1>Hill & Leaf<\/h1>/, 'put as given: the wording is the person\'s');
    assert.match(read(dir, 'index.html'), /Welcome to the tea house on the hill\./, 'another case is another wording');
    assert.equal(read(dir, 'package-lock.json'), '{ "name": "Tea House" }\n');
    assert.equal(read(dir, 'app.min.js'), 'var a="Tea House"');
    assert.equal(read(dir, 'logo.png'), 'Tea House');
    assert.match(ran.note, /4 個檔/);
    assert.match((await act('replace-text', dir, { from: 'Tea House', to: 'x' })).error, /is nowhere in this project/);
    assert.match((await act('replace-text', dir, { from: 'a', to: 'b' })).error, /too short/);
    assert.match((await act('replace-text', dir, { from: 'Menu', to: 'Menu' })).error, /the same/);
  } finally { drop(dir); }
});

test('starters: new-site starts a site in a folder without one, and the other starters hold on to what it made', async () => {
  const dir = makeFolder({ 'notes.txt': 'ideas' });
  try {
    const ran = await act('new-site', dir, { name: 'tea-house', title: 'Tea <House>' });
    assert.equal(ran.ok, true, ran.error);
    assert.deepEqual(ran.changed.slice().sort(), ['index.html', 'manifest.json', 'style.css']);
    assert.match(read(dir, 'index.html'), /<title>Tea &lt;House&gt;<\/title>/);
    assert.deepEqual(JSON.parse(read(dir, 'manifest.json')), { name: 'Tea <House>', short_name: 'tea-house', start_url: '.' });
    assert.equal(read(dir, 'notes.txt'), 'ideas');
    assert.equal((await act('css-color', dir, { from: '--accent', color: '#7c3aed' })).ok, true);
    assert.equal((await act('css-size', dir, { which: '--text', times: 1.2 })).ok, true);
    assert.match(read(dir, 'style.css'), /--accent: #7c3aed;[\s\S]*--text: 20px;/);
    assert.equal((await act('site-title', dir, { title: 'Hill' })).ok, true);
    assert.equal((await act('add-page', dir, { slug: 'menu', title: '菜單' })).ok, true);
    assert.match(read(dir, 'menu.html'), /<h1>菜單<\/h1>/);
    const again = await act('new-site', dir, { name: 'other', title: 'Other' });
    assert.match(again.error, /already there/);
    assert.match(read(dir, 'index.html'), /<title>Hill<\/title>/, 'a site that is there is never written over');
    assert.match((await act('new-site', makeFolder({ 'x.txt': '' }), { name: 'Not OK', title: 'x' })).error, /lowercase/);
  } finally { drop(dir); }
});

test('starters: site-title renames the site where its name stands as a name', async () => {
  const dir = makeFolder();
  try {
    const ran = await act('site-title', dir, { title: 'Hill & Leaf' });
    assert.equal(ran.ok, true, ran.error);
    assert.deepEqual(ran.changed.slice().sort(), ['index.html', 'manifest.json', 'menu.html']);
    const home = read(dir, 'index.html');
    assert.match(home, /<title>Hill &amp; Leaf<\/title>/);
    assert.match(home, /<h1>Hill &amp; Leaf<\/h1>/);
    assert.match(home, /content="Hill &amp; Leaf"/);
    assert.match(home, /Welcome to the tea house on the hill\./, 'a sentence is not a name');
    assert.match(read(dir, 'menu.html'), /<title>Menu - Hill &amp; Leaf<\/title>/);
    assert.deepEqual(JSON.parse(read(dir, 'manifest.json')), { name: 'Hill & Leaf', short_name: 'Hill & Leaf', start_url: '.' });
    const again = await act('site-title', dir, { title: 'Hill & Leaf' });
    assert.match(again.error, /already its name/);
  } finally { drop(dir); }
  const bare = makeFolder({ 'readme.txt': 'nothing' });
  try { assert.match((await act('site-title', bare, { title: 'X' })).error, /no index\.html/); } finally { drop(bare); }
});

test('starters: add-page makes the page from the home page and links it in every nav, written like the link before it', async () => {
  const dir = makeFolder();
  try {
    const ran = await act('add-page', dir, { slug: 'visit', title: 'Visit us' });
    assert.equal(ran.ok, true, ran.error);
    assert.deepEqual(ran.changed.slice().sort(), ['index.html', 'menu.html', 'visit.html']);
    assert.match(read(dir, 'index.html'), /<a href="menu\.html">Menu<\/a>\n {4}<a href="visit\.html">Visit us<\/a>\n {2}<\/nav>/);
    assert.match(read(dir, 'menu.html'), /<a href="menu\.html" aria-current="page">Menu<\/a>\n {4}<a href="visit\.html">Visit us<\/a>/, 'the copy of the last link is not the current page');
    const page = read(dir, 'visit.html');
    assert.match(page, /<title>Visit us - Tea House<\/title>/);
    assert.match(page, /<main>\n {4}<h1>Visit us<\/h1>\n {2}<\/main>/);
    assert.match(page, /<a href="visit\.html">Visit us<\/a>/);
    assert.match((await act('add-page', dir, { slug: 'visit', title: 'Again' })).error, /already there/);
    assert.match((await act('add-page', dir, { slug: 'Not OK', title: 'x' })).error, /lowercase/);
  } finally { drop(dir); }
  const listed = makeFolder({ 'index.html': '<title>S</title><nav><ul>\n<li><a class="on" href="/">Home</a></li>\n</ul></nav><main>x</main>' });
  try {
    await act('add-page', listed, { slug: 'about', title: 'About' });
    assert.match(read(listed, 'index.html'), /<li><a class="on" href="\/">Home<\/a><\/li>\n<li><a class="on" href="about\.html">About<\/a><\/li>\n<\/ul>/);
  } finally { drop(listed); }
  const plain = makeFolder({ 'index.html': '<title>S</title><main>x</main>' });
  try {
    assert.match((await act('add-page', plain, { slug: 'about', title: 'About' })).error, /no <nav>/);
    assert.deepEqual(fs.readdirSync(plain), ['index.html'], 'nothing is written when it cannot be done');
  } finally { drop(plain); }
});
