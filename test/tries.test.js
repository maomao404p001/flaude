/** Copies of a project to try something in: begun from what is there now, taken whole or not at all, dropped without a trace. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { tempDir } = require('./fixtures/tmp');
const { createTries, ruleDir } = require('../lib/tries');

function setup({ crlf = false } = {}) {
  const top = fs.realpathSync.native(tempDir('flaude-tries-'));
  const root = path.join(top, 'shop');
  fs.mkdirSync(root);
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
  git('init', '-q', '-b', 'main');
  [['user.name', 'T'], ['user.email', 't@example.com'], ['commit.gpgsign', 'false'], ['core.autocrlf', String(crlf)], ['core.hooksPath', path.join(top, 'no-hooks')]].forEach(([key, value]) => git('config', key, value));
  const eol = crlf ? '\r\n' : '\n';
  const write = (name, text) => { fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true }); fs.writeFileSync(path.join(root, name), text.replace(/\n/g, eol)); };
  const read = (name) => fs.readFileSync(path.join(root, name), 'utf8').replace(/\r\n/g, '\n');
  write('a.txt', 'one\ntwo\nthree\n');
  write('b.txt', 'bee\n');
  write('.gitignore', 'node_modules/\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'first');
  return { top, root, git, write, read, tries: createTries({ dataDir: path.join(top, 'data') }) };
}
const edit = (one, name, text) => fs.writeFileSync(path.join(one.dir, name), text);

test('tries: a copy holds the project as it stands, uncommitted work too, and making it changes nothing in the project', async () => {
  const t = setup();
  t.write('a.txt', 'ONE\ntwo\nthree\n');
  t.write('new.txt', 'new\n');
  t.write('node_modules/x.js', 'x\n');
  const before = t.git('status', '--porcelain');
  const one = await t.tries.start(t.root);
  assert.equal(one.ok, true);
  assert.equal(path.basename(one.cwd), 'shop', 'the tile names it by the project');
  assert.equal(fs.readFileSync(path.join(one.dir, 'a.txt'), 'utf8').startsWith('ONE'), true);
  assert.equal(fs.existsSync(path.join(one.dir, 'new.txt')), true);
  assert.equal(fs.existsSync(path.join(one.dir, 'node_modules')), false);
  assert.equal(t.git('status', '--porcelain'), before);
  assert.equal(t.git('branch', '--list').split('\n').filter((line) => !line.startsWith('+')).length, 1, 'no branch is left behind');
  assert.deepEqual((await t.tries.changes(one)).files, [], 'what was there before is not its change');
});

test('tries: taken, the changes land in the project and are committed by themselves; what else is changed or staged stays so', async () => {
  const t = setup();
  const one = await t.tries.start(t.root);
  t.write('b.txt', 'my own\n');
  t.git('add', 'b.txt');
  edit(one, 'a.txt', 'one\ntwo\nTHREE\n');
  edit(one, 'made 新的.txt', 'made\n');
  const found = await t.tries.changes(one);
  assert.deepEqual([found.files.map((file) => file.path).sort(), found.added, found.removed], [['a.txt', 'made 新的.txt'], 2, 1]);
  const done = await t.tries.keep(one, 'feat: 大寫');
  assert.equal(done.ok, true, done.error);
  assert.match(done.commit, /^[0-9a-f]{7,}$/);
  assert.equal(t.read('a.txt'), 'one\ntwo\nTHREE\n');
  assert.equal(t.git('log', '-1', '--format=%s'), 'feat: 大寫');
  assert.deepEqual(t.git('-c', 'core.quotepath=false', 'show', '--name-only', '--format=').split('\n').sort(), ['a.txt', 'made 新的.txt']);
  assert.equal(t.git('status', '--porcelain'), 'M  b.txt', 'still staged, not taken along');
});

test('tries: what the copy committed itself counts the same; a deleted file is deleted', async () => {
  const t = setup();
  const one = await t.tries.start(t.root);
  edit(one, 'a.txt', 'one\n');
  fs.rmSync(path.join(one.dir, 'b.txt'));
  execFileSync('git', ['commit', '-qam', 'own'], { cwd: one.dir });
  assert.equal((await t.tries.keep(one, 'x')).files, 2);
  assert.equal(fs.existsSync(path.join(t.root, 'b.txt')), false);
  assert.equal(t.git('status', '--porcelain'), '');
});

test('tries: a file with work of the person\'s in it is changed but not committed, and that is said', async () => {
  const t = setup();
  t.write('a.txt', 'MINE\ntwo\nthree\n');
  const one = await t.tries.start(t.root);
  edit(one, 'a.txt', 'MINE\ntwo\nTHREE\n');
  const done = await t.tries.keep(one, 'x');
  assert.equal(done.ok, true);
  assert.equal(done.commit, '');
  assert.match(done.why, /沒有 commit/);
  assert.equal(t.read('a.txt'), 'MINE\ntwo\nTHREE\n');
  assert.equal(t.git('log', '-1', '--format=%s'), 'first');
});

test('tries: the project changed in the same place: nothing of it is touched, and once that is merged into the copy it goes in', async () => {
  const t = setup();
  const one = await t.tries.start(t.root);
  edit(one, 'a.txt', 'one\nTWO by the copy\nthree\n');
  edit(one, 'c.txt', 'c\n');
  t.write('a.txt', 'one\nTWO by me\nthree\n');
  t.git('commit', '-qam', 'mine');
  const behind = await t.tries.keep(one, 'x');
  assert.equal(behind.behind, true);
  assert.equal(t.read('a.txt'), 'one\nTWO by me\nthree\n');
  assert.equal(fs.existsSync(path.join(t.root, 'c.txt')), false, 'all or nothing');
  const next = { ...one, next: behind.next };
  assert.equal((await t.tries.changes(next)).base, one.base, 'not merged yet: still counted from where it began, or the person\'s own change would be undone');
  const inCopy = (...args) => execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.com', ...args], { cwd: one.dir, stdio: 'pipe' });
  inCopy('add', '-A');
  inCopy('commit', '-qm', 'own');
  assert.throws(() => inCopy('merge', behind.next));
  edit(one, 'a.txt', 'one\nTWO by both\nthree\n');
  inCopy('add', '-A');
  inCopy('commit', '-qm', 'merged');
  const done = await t.tries.keep(next, 'x');
  assert.equal(done.ok, true, done.error);
  assert.equal(t.read('a.txt'), 'one\nTWO by both\nthree\n');
  assert.equal(t.read('c.txt'), 'c\n');
});

test('tries: dropped, the copy is gone and the project was never touched; the changes are left as a patch', async () => {
  const t = setup();
  const one = await t.tries.start(t.root);
  edit(one, 'a.txt', 'nope\n');
  const done = await t.tries.drop(one);
  await done.removed;
  assert.equal(fs.existsSync(one.dir), false);
  assert.match(fs.readFileSync(done.patch, 'utf8'), /nope/);
  assert.equal(t.read('a.txt'), 'one\ntwo\nthree\n');
  assert.equal(t.git('worktree', 'list').split('\n').length, 1);
  assert.equal(t.tries.settingsFor(one.cwd), '');
});

test('tries: removing a copy does not go through a link inside it', async () => {
  const t = setup();
  const one = await t.tries.start(t.root);
  const outside = path.join(t.top, 'precious');
  fs.mkdirSync(outside);
  fs.writeFileSync(path.join(outside, 'keep.txt'), 'keep');
  fs.symlinkSync(outside, path.join(one.dir, 'node_modules'), 'junction');
  await (await t.tries.drop(one)).removed;
  assert.equal(fs.existsSync(one.dir), false);
  assert.equal(fs.readFileSync(path.join(outside, 'keep.txt'), 'utf8'), 'keep');
});

test('tries: line endings of the person\'s git setting survive the way there and back', async () => {
  const t = setup({ crlf: true });
  const one = await t.tries.start(t.root);
  edit(one, 'a.txt', 'one\r\ntwo\r\nTHREE\r\n');
  const done = await t.tries.keep(one, 'x');
  assert.equal(done.ok, true, done.error);
  assert.equal(fs.readFileSync(path.join(t.root, 'a.txt'), 'utf8'), 'one\r\ntwo\r\nTHREE\r\n');
  assert.equal(t.git('show', '--numstat', '--format='), '1\t1\ta.txt');
});

test('tries: the claude of a copy is kept from the project itself and from pushing; a folder with no commit or no git has no copies', async () => {
  const t = setup();
  const one = await t.tries.start(t.root);
  const { deny } = JSON.parse(fs.readFileSync(t.tries.settingsFor(one.cwd), 'utf8')).permissions;
  assert.ok(deny.includes(`Edit(${ruleDir(t.root)}/**)`));
  assert.ok(deny.includes('Bash(git push:*)') && deny.includes('mcp__flaude__Act'));
  if (process.platform === 'win32') assert.equal(ruleDir('C:\\Users\\me\\shop'), '//c/Users/me/shop');
  assert.equal(t.tries.settingsFor(t.root), '');
  assert.equal(t.tries.settingsFor(path.join(t.tries.dir, '..', 'x')), '');
  const bare = path.join(t.top, 'bare');
  fs.mkdirSync(bare);
  assert.match((await t.tries.start(bare)).error, /git/);
  execFileSync('git', ['init', '-q'], { cwd: bare });
  assert.match((await t.tries.start(bare)).error, /commit/);
});

test('tries: a change git can only tell by reading the file (same size, same time as its index) is in the copy, however much later the copy is made', async () => {
  // Such a file passes for unchanged by its size and time; git reads it only while its index is no newer than the file.
  // The copy of the index a try works on must not look newer than the index it was copied from, or the change is missed.
  const t = setup();
  const file = path.join(t.root, 'a.txt');
  const at = Math.floor(Date.now() / 1000) + 1;
  fs.utimesSync(file, at, at);
  t.git('update-index', '--refresh');
  t.write('a.txt', 'one\nWIP\nthree\n');
  fs.utimesSync(file, at, at);
  // No git command is run on the project in between: a git status would write the index anew and mark the file itself.
  while (Date.now() / 1000 < at + 1.2) await new Promise((resolve) => { setTimeout(resolve, 100); });
  // Where copying a file gives the copy the time of the copying (not on Windows, which keeps the old one): made so everywhere here.
  const copyFileSync = fs.copyFileSync;
  fs.copyFileSync = (from, to) => fs.writeFileSync(to, fs.readFileSync(from));
  try {
    const one = await t.tries.start(t.root);
    assert.equal(fs.readFileSync(path.join(one.dir, 'a.txt'), 'utf8'), 'one\nWIP\nthree\n');
  } finally { fs.copyFileSync = copyFileSync; }
});

const inCopyOf = (one) => (...args) => execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.com', ...args], { cwd: one.dir, stdio: 'pipe', encoding: 'utf8' });

test('tries: work the person put aside after the copy was made does not come back with the result', async () => {
  const t = setup();
  t.write('a.txt', 'one\nWIP\nthree\n');
  const one = await t.tries.start(t.root);
  edit(one, 'a.txt', 'one\nWIP\nTHREE\n');
  t.git('stash');
  const behind = await t.tries.keep(one, 'x');
  assert.equal(behind.behind, true, behind.error);
  const inCopy = inCopyOf(one);
  inCopy('commit', '-qam', 'own');
  try { inCopy('merge', behind.next); } catch { edit(one, 'a.txt', 'one\ntwo\nTHREE\n'); inCopy('add', '-A'); inCopy('commit', '-qm', 'merged'); }
  const done = await t.tries.keep({ ...one, next: behind.next }, 'x');
  assert.equal(done.ok, true, done.error);
  assert.equal(t.read('a.txt'), 'one\ntwo\nTHREE\n');
  assert.equal(t.git('show').includes('WIP'), false);
});

test('tries: nothing is put into a project in the middle of a merge or a rebase; on no branch it is put in but not committed', async () => {
  const t = setup();
  const one = await t.tries.start(t.root);
  edit(one, 'b.txt', 'taken\n');
  t.git('checkout', '-qb', 'side');
  t.write('a.txt', 'side\n');
  t.git('commit', '-qam', 'side');
  t.git('checkout', '-q', 'main');
  t.write('a.txt', 'main\n');
  t.git('commit', '-qam', 'main');
  assert.throws(() => t.git('merge', 'side'));
  assert.match((await t.tries.keep(one, 'x')).error, /到一半/);
  assert.equal(t.read('b.txt'), 'bee\n');
  t.git('merge', '--abort');
  t.git('checkout', '-q', '--detach');
  const done = await t.tries.keep(one, 'x');
  assert.equal(done.commit, '');
  assert.match(done.why, /分支/);
  assert.equal(t.read('b.txt'), 'taken\n');
});

test('tries: a result that cannot go in though the project has not moved says why, and does not ask for a merge that changes nothing', async () => {
  const t = setup();
  const one = await t.tries.start(t.root);
  edit(one, 'made.txt', 'made\n');
  fs.writeFileSync(path.join(t.root, '.git', 'info', 'exclude'), 'made.txt\n');
  // The copy shares the project's exclude file, so the file is told to git there by name.
  inCopyOf(one)('add', '-f', 'made.txt');
  t.write('made.txt', 'already here, and ignored\n');
  const done = await t.tries.keep(one, 'x');
  assert.equal(done.behind, undefined);
  assert.match(done.error, /專案沒有動/);
  assert.equal(t.read('made.txt'), 'already here, and ignored\n');
});

test('tries: a file named nul, which a stray 2>nul leaves behind, stands in the way of nothing', { skip: process.platform !== 'win32' }, async () => {
  const t = setup();
  const one = await t.tries.start(t.root);
  edit(one, 'b.txt', 'taken\n');
  fs.writeFileSync(`\\\\?\\${path.join(one.dir, 'nul')}`, 'x');
  const done = await t.tries.keep(one, 'x');
  assert.equal(done.ok, true, done.error);
  assert.equal(done.files, 1);
  await t.tries.remove(one);
  assert.equal(fs.existsSync(one.dir), false);
});

test('tries: changes inside a submodule cannot be taken: that is said, and the copy stays', async () => {
  const t = setup();
  const lib = path.join(t.top, 'lib');
  fs.mkdirSync(lib);
  const inLib = (...args) => execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.com', ...args], { cwd: lib, stdio: 'pipe' });
  inLib('init', '-q');
  fs.writeFileSync(path.join(lib, 'l.txt'), 'l\n');
  inLib('add', '-A');
  inLib('commit', '-qm', 'lib');
  t.git('-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', lib, 'vendor');
  t.git('commit', '-qm', 'sub');
  const one = await t.tries.start(t.root);
  edit(one, 'b.txt', 'taken\n');
  inCopyOf(one)('-c', 'protocol.file.allow=always', 'submodule', 'update', '--init', '-q');
  assert.equal((await t.tries.changes(one)).missed, '');
  edit(one, 'vendor/l.txt', 'changed\n');
  assert.match((await t.tries.keep(one, 'x')).error, /子模組/);
  assert.equal(t.read('b.txt'), 'bee\n');
  const gone = await t.tries.drop(one);
  assert.equal(gone.left, one.dir);
  assert.equal(fs.existsSync(one.dir), true);
});

test('tries: a copy at work again is not taken half way', async () => {
  const t = setup();
  const one = await t.tries.start(t.root);
  edit(one, 'b.txt', 'half\n');
  assert.match((await t.tries.keep(one, 'x', () => false)).error, /還在做/);
  assert.equal(t.read('b.txt'), 'bee\n');
});
