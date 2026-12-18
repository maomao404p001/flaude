/**
 * The gate of Keep (lib/actionkeep.js) and the snapshots under it (lib/gitsnap.js): an action is kept only when,
 * replayed on the project as it was before the change, it leaves exactly what the change made by hand left. The
 * project's own repository is never written by any of it.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { createSnaps } = require('../lib/gitsnap');
const { createRunner } = require('../lib/actionrun');
const { checkKeep } = require('../lib/actionkeep');
const { makeRepo, makeFolder, git, read, write, drop, tempDir, SITE } = require('../dev/actionfixture');

const runner = createRunner();
const COLOR = 'module.exports = async ({ params, tools }) => { tools.replace("style.css", /(--accent:\\s*)[^;]+/, (all, key) => key + params.color); };';
const blue = (dir) => write(dir, 'style.css', SITE['style.css'].replace('#b45309', '#2563eb'));

/** A project with a repository of its own, a data folder for the snapshots, and the state of that repository to compare later. */
function setUp(files) {
  const dir = makeRepo(files);
  const dataDir = tempDir('actsnap');
  const snaps = createSnaps({ dataDir });
  // --no-optional-locks: this look itself must not refresh the index it is about to compare.
  const own = () => `${git(dir, ['--no-optional-locks', 'status', '--porcelain'])}|${git(dir, ['count-objects'])}|${fs.readFileSync(path.join(dir, '.git', 'index')).toString('hex')}`;
  return { dir, snaps, own, done: () => { fs.rmSync(dataDir, { recursive: true, force: true }); drop(dir); } };
}

test('snapshots: the project\'s state is read without writing its repository, and new and removed files are seen', async () => {
  const at = setUp();
  try {
    const before = at.own();
    const first = await at.snaps.snapshot(at.dir);
    assert.equal(first.ok, true, first.why);
    blue(at.dir);
    write(at.dir, 'about.html', '<h1>About</h1>\n');
    fs.rmSync(path.join(at.dir, 'manifest.json'));
    const dirty = at.own();
    const second = await at.snaps.snapshot(at.dir);
    const changed = await at.snaps.changes(second.repo, first.tree, second.tree);
    assert.deepEqual(changed.map((one) => `${one.status} ${one.path} +${one.added} -${one.removed}`).sort(), ['A about.html +1 -0', 'D manifest.json +0 -5', 'M style.css +1 -1']);
    assert.equal(at.own(), dirty, 'git status, the object count and the index of the project\'s repository are as they were');
    assert.notEqual(before, dirty);
    // Put back as it was at the first snapshot.
    const back = await at.snaps.restore(second.repo, first.tree);
    assert.deepEqual(back.slice().sort(), ['about.html', 'manifest.json', 'style.css']);
    assert.equal(read(at.dir, 'style.css'), SITE['style.css'], 'byte for byte, whatever git is set to do with line endings');
    assert.equal(fs.existsSync(path.join(at.dir, 'about.html')), false);
    assert.equal(git(at.dir, ['status', '--porcelain']), '');
  } finally { at.done(); }
});

test('snapshots: a folder with no repository is snapshotted too; ignored files, node_modules and too much at once are not taken in', async () => {
  const dir = makeFolder({ ...SITE, '.gitignore': 'build/\n', 'build/out.js': 'built', 'node_modules/x/index.js': 'x', 'text.txt': 'a\r\nb\n' });
  const dataDir = tempDir('actsnap');
  try {
    const snaps = createSnaps({ dataDir });
    const first = await snaps.snapshot(dir);
    assert.equal(first.ok, true, first.why);
    write(dir, 'build/out.js', 'built again');
    write(dir, 'node_modules/x/index.js', 'y');
    write(dir, 'text.txt', 'a\nb\n');
    const second = await snaps.snapshot(dir);
    assert.deepEqual((await snaps.changes(second.repo, first.tree, second.tree)).map((one) => one.path), ['text.txt'], 'a line ending is a change; what is ignored is not seen');
    assert.equal(fs.existsSync(path.join(dir, '.git')), false, 'nothing is made in the project');
    const heavy = await createSnaps({ dataDir: tempDir('actsnap2'), maxNewBytes: 300 }).snapshot(dir);
    assert.equal(heavy.ok, false);
    assert.match(heavy.why, /large files/);
    const many = await createSnaps({ dataDir: tempDir('actsnap3'), maxNewFiles: 2 }).snapshot(dir);
    assert.match(many.why, /files not ignored by a \.gitignore, too many/);
  } finally { fs.rmSync(dataDir, { recursive: true, force: true }); drop(dir); }
});

test('snapshots: pruning a store drops the states not kept and nothing of the ones kept, and never the project\'s files', async () => {
  const at = setUp();
  try {
    const count = (repo) => fs.readdirSync(path.join(repo.store, 'objects')).filter((name) => /^[0-9a-f]{2}$/.test(name))
      .reduce((sum, name) => sum + fs.readdirSync(path.join(repo.store, 'objects', name)).length, 0);
    const first = await at.snaps.snapshot(at.dir);
    write(at.dir, 'style.css', 'h1 { color: red }\n');
    write(at.dir, 'big.txt', 'x'.repeat(5000));
    const second = await at.snaps.snapshot(at.dir);
    fs.rmSync(path.join(at.dir, 'big.txt'));
    blue(at.dir);
    const third = await at.snaps.snapshot(at.dir);
    const before = count(third.repo);
    const state = at.own();
    assert.deepEqual(await at.snaps.prune(third.repo, [first.tree, third.tree]), { ok: true, kept: [first.tree, third.tree] });
    assert.ok(count(third.repo) < before, 'what only the dropped state held is gone');
    assert.deepEqual((await at.snaps.changes(third.repo, first.tree, third.tree)).map((one) => one.path), ['style.css']);
    await assert.rejects(at.snaps.changes(third.repo, second.tree, third.tree), 'a dropped state cannot be compared: it fails, it does not guess');
    const copy = path.join(tempDir('actcopy'), 'p');
    await at.snaps.checkout(third.repo, first.tree, copy);
    assert.equal(read(copy, 'style.css'), SITE['style.css'], 'a kept state is whole');
    fs.rmSync(path.dirname(copy), { recursive: true, force: true });
    assert.equal(read(at.dir, 'style.css'), SITE['style.css'].replace('#b45309', '#2563eb'));
    assert.equal(at.own(), state, 'the project\'s own repository is not touched');
    assert.deepEqual(await at.snaps.restore(third.repo, first.tree), ['style.css']);
    assert.equal(read(at.dir, 'style.css'), SITE['style.css'], 'and the project can still be put back to a kept state');
    assert.deepEqual(await at.snaps.prune(third.repo, []), { ok: true, kept: [] });
    const again = await at.snaps.snapshot(at.dir);
    assert.equal(again.tree, first.tree, 'a store emptied of every state takes the next snapshot as before');
  } finally { at.done(); }
});

test('snapshots: a store past its ceiling keeps its latest state only, and one state too heavy by itself is not kept at all', async () => {
  const dir = makeFolder(SITE);
  const dataDir = tempDir('actsnap');
  const noise = (n) => Array.from({ length: 400 }, (unused, i) => `${n}-${i}-${Math.sin(n * 1000 + i)}`).join('\n');
  try {
    const snaps = createSnaps({ dataDir, maxStoreBytes: 9000 });
    const trees = [];
    for (let n = 0; n < 3; n += 1) {
      write(dir, 'data.txt', noise(n));
      trees.push((await snaps.snapshot(dir)).tree);
    }
    const repo = (await snaps.snapshot(dir)).repo;
    assert.deepEqual(await snaps.prune(repo, trees), { ok: true, kept: [trees[2]] }, 'three states are over the ceiling, the latest alone is under it');
    assert.equal((await snaps.changes(repo, trees[2], trees[2])).length, 0);
    const small = createSnaps({ dataDir, maxStoreBytes: 500 });
    assert.deepEqual(await small.prune(repo, [trees[2]]), { ok: true, kept: [] });
    assert.equal(fs.existsSync(repo.store), false, 'the store is gone from the data folder');
    const refused = await small.snapshot(dir);
    assert.equal(refused.ok, false);
    assert.match(refused.why, /more than Flaude keeps for a project/);
    assert.equal(read(dir, 'data.txt'), noise(2), 'the project is as it was');
  } finally { fs.rmSync(dataDir, { recursive: true, force: true }); drop(dir); }
});

test('keep gate: an action that reproduces the hand-made change is let through', async () => {
  const at = setUp();
  try {
    const before = await at.snaps.snapshot(at.dir);
    blue(at.dir);
    const own = at.own();
    const gate = await checkKeep({ snaps: at.snaps, runner, dir: at.dir, before: before.tree, run: COLOR, values: { color: '#2563eb' } });
    assert.deepEqual(gate, { ok: true, changed: ['style.css'] });
    assert.equal(at.own(), own, 'the check wrote nothing into the project or its repository');
    assert.match(read(at.dir, 'style.css'), /#2563eb/, 'and the hand-made change is still there');
  } finally { at.done(); }
});

test('keep gate: a replay that leaves a file different is turned away, and the file is named', async () => {
  const at = setUp();
  try {
    const before = await at.snaps.snapshot(at.dir);
    blue(at.dir);
    const wrongValue = await checkKeep({ snaps: at.snaps, runner, dir: at.dir, before: before.tree, run: COLOR, values: { color: '#2563ec' } });
    assert.equal(wrongValue.ok, false);
    assert.match(wrongValue.error, /did not reproduce it: after the replay these differ from what was done by hand: style\.css/);
    // One byte of whitespace is a difference too.
    const spaced = COLOR.replace('key + params.color', 'key + " " + params.color');
    assert.match((await checkKeep({ snaps: at.snaps, runner, dir: at.dir, before: before.tree, run: spaced, values: { color: '#2563eb' } })).error, /differ from what was done by hand: style\.css/);
  } finally { at.done(); }
});

test('keep gate: a replay that does less, or more, than the hand-made change is turned away', async () => {
  const at = setUp();
  try {
    const before = await at.snaps.snapshot(at.dir);
    blue(at.dir);
    write(at.dir, 'about.html', '<h1>About</h1>\n');
    const less = await checkKeep({ snaps: at.snaps, runner, dir: at.dir, before: before.tree, run: COLOR, values: { color: '#2563eb' } });
    assert.match(less.error, /these differ from what was done by hand: about\.html/, 'the hand-made change also added a file');
    fs.rmSync(path.join(at.dir, 'about.html'));
    const more = COLOR.replace('{ tools.replace', '{ tools.write("extra.txt", "x"); tools.remove("manifest.json"); tools.replace');
    const tooMuch = await checkKeep({ snaps: at.snaps, runner, dir: at.dir, before: before.tree, run: more, values: { color: '#2563eb' } });
    assert.match(tooMuch.error, /the replay changed what the hand-made change did not touch: extra\.txt, manifest\.json/);
    assert.equal(fs.existsSync(path.join(at.dir, 'extra.txt')), false, 'the replay ran on a copy');
    assert.equal(fs.existsSync(path.join(at.dir, 'manifest.json')), true);
  } finally { at.done(); }
});

test('keep gate: a run.js that fails on the state before, and no change at all, are both turned away', async () => {
  const at = setUp();
  try {
    const before = await at.snaps.snapshot(at.dir);
    const nothing = await checkKeep({ snaps: at.snaps, runner, dir: at.dir, before: before.tree, run: COLOR, values: { color: '#2563eb' } });
    assert.equal(nothing.ok, false);
    assert.equal(nothing.nothing, true);
    blue(at.dir);
    const broken = await checkKeep({ snaps: at.snaps, runner, dir: at.dir, before: before.tree, run: 'module.exports = async () => { throw new Error("no such variable"); };', values: {} });
    assert.match(broken.error, /run\.js failed: no such variable/);
    const notCode = await checkKeep({ snaps: at.snaps, runner, dir: at.dir, before: before.tree, run: 'this is not javascript', values: {} });
    assert.equal(notCode.ok, false);
  } finally { at.done(); }
});

test('keep gate: what was already changed before the turn, and a commit made during it, do not confuse the check', async () => {
  const at = setUp();
  try {
    // Not committed, and there before the turn: part of the state before, not of the change.
    write(at.dir, 'menu.html', SITE['menu.html'].replace('<h1>Menu</h1>', '<h1>Our menu</h1>'));
    write(at.dir, 'draft.txt', 'half-written\n');
    const before = await at.snaps.snapshot(at.dir);
    blue(at.dir);
    git(at.dir, ['add', '-A']);
    git(at.dir, ['commit', '-q', '-m', 'blue, committed by Claude in the turn']);
    const gate = await checkKeep({ snaps: at.snaps, runner, dir: at.dir, before: before.tree, run: COLOR, values: { color: '#2563eb' } });
    assert.deepEqual(gate, { ok: true, changed: ['style.css'] });
  } finally { at.done(); }
});

test('keep gate: a project that is a folder inside a larger repository is checked as itself', async () => {
  const at = setUp(Object.fromEntries(Object.entries(SITE).map(([file, text]) => [`apps/site/${file}`, text]).concat([['README.md', '# all\n']])));
  const site = path.join(at.dir, 'apps', 'site');
  try {
    const before = await at.snaps.snapshot(site);
    blue(site);
    const gate = await checkKeep({ snaps: at.snaps, runner, dir: site, before: before.tree, run: COLOR, values: { color: '#2563eb' } });
    assert.deepEqual(gate, { ok: true, changed: ['style.css'] });
  } finally { at.done(); }
});
