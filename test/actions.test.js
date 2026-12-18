/** The library (lib/actions.js) and the ledger (lib/ledger.js): what an action may be called and hold, and what is written down. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { createActions, checkMeta, checkValues, lineOf, isName } = require('../lib/actions');
const { createLedger, projectId } = require('../lib/ledger');
const { tempDir } = require('../dev/actionfixture');

const META = { name: 'accent', says: '把主色換成另一個顏色', params: [{ name: 'color', kind: 'color', hint: '新的顏色' }, { name: 'size', kind: 'number', default: 2 }, { name: 'side', kind: 'choice', options: ['left', 'right'], default: 'left' }, { name: 'file', kind: 'path', default: 'style.css' }] };

test('actions library: a name is lowercase letters, digits and dashes, never a path', () => {
  ['accent', 'css-color', 'a', 'page2'].forEach((name) => assert.equal(isName(name), true, name));
  ['', 'Accent', '../x', 'a/b', 'a\\b', '.hidden', '-a', 'a-', 'a b', 'a.js', 'x'.repeat(49), 5, null, 'con:1'].forEach((name) => assert.equal(isName(name), false, String(name)));
});

test('actions library: action.json holds a name, one plain line and well-formed blanks', () => {
  assert.equal(checkMeta(META).ok, true);
  assert.equal(checkMeta({ ...META, says: 'two\nlines' }).ok, false);
  assert.equal(checkMeta({ ...META, says: 'x'.repeat(161) }).ok, false);
  assert.equal(checkMeta({ ...META, params: [{ name: 'Color', kind: 'color' }] }).ok, false);
  assert.equal(checkMeta({ ...META, params: [{ name: 'color', kind: 'secret' }] }).ok, false);
  assert.equal(checkMeta({ ...META, params: [{ name: 'side', kind: 'choice' }] }).ok, false, 'a choice without options');
  assert.equal(checkMeta({ ...META, params: [{ name: 'color', kind: 'color', default: 'red;}' }] }).ok, false, 'a default that is not of its kind');
  assert.equal(checkMeta({ ...META, params: [META.params[0], META.params[0]] }).ok, false);
  assert.equal(checkMeta({ ...META, params: Array.from({ length: 13 }, (_, n) => ({ name: `p${n}`, kind: 'text' })) }).ok, false);
  assert.deepEqual(Object.keys(checkMeta({ ...META, run: 'x', extra: 1 }).value), ['name', 'says', 'params'], 'nothing else is kept');
});

test('actions library: blanks are filled from what is given, then from their defaults, each checked by its kind', () => {
  const meta = checkMeta(META).value;
  assert.deepEqual(checkValues(meta, { color: ' #fff ' }), { ok: true, value: { color: '#fff', size: 2, side: 'left', file: 'style.css' } });
  assert.deepEqual(checkValues(meta, { color: 'rgb(1 2 3 / 50%)', size: '14', side: 'right', file: 'css/site.css' }).value, { color: 'rgb(1 2 3 / 50%)', size: 14, side: 'right', file: 'css/site.css' });
  assert.match(checkValues(meta, {}).error, /color is not filled in \(新的顏色\)/);
  assert.match(checkValues(meta, { color: 'url(javascript:1)' }).error, /not a colour/);
  assert.match(checkValues(meta, { color: 'red', size: 'big' }).error, /a number is needed/);
  assert.match(checkValues(meta, { color: 'red', side: 'up' }).error, /one of: left, right/);
  ['../x.css', '/etc/passwd', 'C:\\x.css', 'a/../../b'].forEach((file) => assert.match(checkValues(meta, { color: 'red', file }).error, /a path inside the project/, file));
  assert.match(checkValues(meta, { color: 'red', other: 1 }).error, /no blank called other/);
  assert.equal(lineOf(meta), 'accent — 把主色換成另一個顏色 (color:color, size:number=2, side:choice=left, file:path=style.css)');
});

test('actions library: the starters are copied once into a new data folder, and an emptied library stays empty', () => {
  const dataDir = tempDir('actlib');
  const starters = tempDir('actstart');
  try {
    fs.mkdirSync(path.join(starters, 'hello'));
    fs.writeFileSync(path.join(starters, 'hello', 'action.json'), JSON.stringify({ name: 'ignored', says: '打個招呼', params: [], made: '2026-01-01T00:00:00.000Z' }));
    fs.writeFileSync(path.join(starters, 'hello', 'run.js'), 'module.exports = async () => ({});');
    fs.mkdirSync(path.join(starters, 'Not A Name'));
    fs.mkdirSync(path.join(starters, 'broken'));
    fs.writeFileSync(path.join(starters, 'broken', 'action.json'), '{');
    const library = createActions({ dataDir, starters });
    assert.deepEqual(library.list().map((one) => [one.name, one.made]), [['hello', '2026-01-01T00:00:00.000Z']], 'the folder\'s name is the action\'s name');
    assert.equal(library.read('hello').runFile, path.join(dataDir, 'actions', 'hello', 'run.js'));
    assert.equal(library.read('../hello'), null);
    fs.rmSync(path.join(dataDir, 'actions', 'hello'), { recursive: true });
    assert.deepEqual(createActions({ dataDir, starters }).list(), [], 'what he removed does not come back');
    const saved = library.save({ meta: { name: 'mine', says: '我的', params: [] }, run: 'module.exports = async () => ({});' });
    assert.equal(saved.ok, true);
    assert.equal(library.save({ meta: { name: 'Mine', says: '我的' }, run: 'x' }).ok, false);
    assert.equal(library.save({ meta: { name: 'big', says: '大' }, run: 'x'.repeat(70000) }).ok, false);
    fs.writeFileSync(path.join(dataDir, 'actions', 'mine', 'action.json'), 'not json');
    assert.deepEqual(library.list(), [], 'an action whose action.json cannot be read is not offered');
  } finally { [dataDir, starters].forEach((dir) => fs.rmSync(dir, { recursive: true, force: true })); }
});

test('actions library: a starter whose words changed gets them where Flaude\'s own copy is still there; one changed by hand or taken out is left', () => {
  const dataDir = tempDir('actreword');
  const starters = tempDir('actstart2');
  const put = (name, says, run = 'module.exports = async () => ({});') => {
    fs.mkdirSync(path.join(starters, name), { recursive: true });
    fs.writeFileSync(path.join(starters, name, 'action.json'), JSON.stringify({ name, says, params: [], made: '2026-01-01T00:00:00.000Z' }));
    fs.writeFileSync(path.join(starters, name, 'run.js'), run);
  };
  try {
    ['one', 'two', 'three'].forEach((name) => put(name, `舊的 ${name}`));
    assert.deepEqual(createActions({ dataDir, starters }).list().map((one) => one.says), ['舊的 one', '舊的 three', '舊的 two']);
    // His own hands on two.js, and three taken out; then Flaude comes with new words for all three.
    fs.writeFileSync(path.join(dataDir, 'actions', 'two', 'run.js'), 'module.exports = async () => ({ note: "mine" });');
    fs.rmSync(path.join(dataDir, 'actions', 'three'), { recursive: true, force: true });
    ['one', 'two', 'three'].forEach((name) => put(name, `新的 ${name}`));
    const later = createActions({ dataDir, starters });
    assert.deepEqual(later.list().map((one) => [one.name, one.says]), [['one', '新的 one'], ['two', '舊的 two']]);
    assert.match(fs.readFileSync(path.join(dataDir, 'actions', 'two', 'run.js'), 'utf8'), /mine/);
    assert.equal(later.read('one').made, '2026-01-01T00:00:00.000Z');
  } finally { fs.rmSync(dataDir, { recursive: true, force: true }); fs.rmSync(starters, { recursive: true, force: true }); }
});

test('ledger: one line a time per project, read back in order, and counted by action without the keeps', () => {
  const dataDir = tempDir('actledger');
  const project = tempDir('actproj');
  try {
    let clock = Date.UTC(2026, 11, 15, 1, 0, 0);
    const ledger = createLedger({ dataDir, now: () => { clock += 1000; return clock; } });
    assert.deepEqual(ledger.read(project), []);
    ledger.append(project, { said: '把主色改成藍色', action: 'accent', params: { color: '#2563eb' }, changed: ['style.css'], kept: true });
    ledger.append(project, { said: 'x'.repeat(900), action: 'accent', params: { color: 'red' }, changed: ['style.css'] });
    ledger.append(path.join(project, '.'), { action: 'add-page', params: { slug: 'a', title: 'A' }, changed: ['a.html', 'index.html'] });
    const lines = ledger.read(project);
    assert.deepEqual(lines[0], { when: '2026-12-15T01:00:01.000Z', said: '把主色改成藍色', action: 'accent', params: { color: '#2563eb' }, changed: ['style.css'], kept: true });
    assert.equal(lines[1].said.length, 400);
    assert.equal(lines.length, 3, 'two ways of writing one folder are one ledger');
    assert.deepEqual(ledger.uses(), { accent: 1, 'add-page': 1 });
    // What was said for each action before, for matching a typed sentence: lines without a sentence teach nothing.
    const other = tempDir('actproj2');
    ledger.append(other, { said: '主色換成綠色', action: 'accent', params: { color: 'green' }, changed: ['style.css'] });
    const sayings = ledger.sayings(project);
    assert.deepEqual(Object.keys(sayings), ['accent']);
    assert.deepEqual(sayings.accent.map((one) => [one.text.slice(0, 7), one.params.color, one.here]), [['把主色改成藍色', '#2563eb', true], ['xxxxxxx', 'red', true], ['主色換成綠色', 'green', false]]);
    assert.equal(sayings.accent[0].project, projectId(project), 'a project is named by the ledger\'s own name for it, not by its path');
    assert.equal(ledger.sayings().accent.every((one) => one.here === false), true);
    fs.rmSync(other, { recursive: true, force: true });
    const file = path.join(dataDir, 'ledger', `${projectId(project)}.jsonl`);
    assert.equal(fs.readFileSync(file, 'utf8').trim().split('\n').length, 3);
    fs.appendFileSync(file, 'a broken line\n');
    assert.equal(ledger.read(project).length, 3, 'a line that cannot be read is passed over');
  } finally { [dataDir, project].forEach((dir) => fs.rmSync(dir, { recursive: true, force: true })); }
});
