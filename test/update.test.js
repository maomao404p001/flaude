/**
 * Flaude updating itself, against remotes made here (a bare repository in a scratch folder): never GitHub.
 * The steps (lib/update.js) with real git, the server's side (lib/updater.js) and the supervisor
 * (lib/supervise.js) with stand-ins.
 */
const test = require('node:test');
const assert = require('node:assert');
const { execFileSync } = require('child_process');
const { EventEmitter } = require('events');
const fs = require('fs');
const os = require('os');
const path = require('path');
const steps = require('../lib/update');
const { createUpdater, RESTART_CODE } = require('../lib/updater');
const { supervise, putBackFrom } = require('../lib/supervise');
const { createUpdateRoutes } = require('../lib/updateroutes');

const ROOT = path.join(__dirname, '..');
const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const ident = ['-c', 'user.email=t@t', '-c', 'user.name=t'];
// What a published Flaude holds: what package.json lists, from this working copy.
const SHIPPED = ['package.json'].concat(require('../package.json').files);
const { tempDir } = require('./fixtures/tmp');

function copyTree(from, to) {
  fs.cpSync(from, to, { recursive: true, filter: (src) => !/[\\/](\.git|node_modules)([\\/]|$)/.test(src.slice(from.length)) });
}

/** A remote whose main holds a Flaude; commit() puts a change on it. */
function makeRemote() {
  const dir = tempDir('flaude-up-');
  const bare = path.join(dir, 'remote.git');
  const work = path.join(dir, 'work');
  git(dir, 'init', '-q', '--bare', '-b', 'main', bare);
  git(dir, 'init', '-q', '-b', 'main', work);
  // No tidying in the background after a commit: it can hold index.lock when the next commit comes.
  git(work, 'config', 'maintenance.auto', 'false');
  git(work, 'config', 'gc.auto', '0');
  SHIPPED.forEach((name) => copyTree(path.join(ROOT, name), path.join(work, name)));
  const commit = (subject, change = () => {}) => {
    change(work);
    git(work, 'add', '-A');
    git(work, ...ident, 'commit', '-q', '--allow-empty', '-m', subject);
    git(work, 'push', '-q', bare, 'main');
    return git(work, 'rev-parse', 'HEAD');
  };
  const first = commit('first');
  return { dir, bare, work, first, commit };
}

const cloneOf = (remote, name = 'copy', branch = 'main') => {
  const to = path.join(remote.dir, name);
  git(remote.dir, 'clone', '-q', '--branch', branch, remote.bare, to);
  return to;
};

test('update: only a clean copy of main may change itself', async () => {
  const remote = makeRemote();
  const clean = cloneOf(remote, 'clean');
  assert.deepEqual(await steps.installOf({ root: clean, url: remote.bare }), { kind: 'git', clean: true, current: remote.first, reason: '' });
  // The owner's own folder: another branch, local commits.
  const dev = cloneOf(remote, 'dev');
  git(dev, 'checkout', '-q', '-b', 'master');
  assert.equal((await steps.installOf({ root: dev, url: remote.bare })).clean, false);
  const ahead = cloneOf(remote, 'ahead');
  git(ahead, ...ident, 'commit', '-q', '--allow-empty', '-m', 'mine');
  assert.deepEqual(await steps.installOf({ root: ahead, url: remote.bare }).then((one) => [one.clean, one.reason]), [false, '有自己的 commit']);
  const changed = cloneOf(remote, 'changed');
  fs.appendFileSync(path.join(changed, 'app.js'), '\n');
  assert.deepEqual(await steps.installOf({ root: changed, url: remote.bare }).then((one) => [one.clean, one.reason]), [false, '有沒 commit 的改動']);
  // A clone of somewhere else is not this repository's.
  assert.equal((await steps.installOf({ root: clean, url: 'https://example.invalid/other.git' })).clean, false);
  // Neither git nor npm: left alone.
  assert.equal((await steps.installOf({ root: remote.work + '-none', url: remote.bare })).kind, 'unknown');
});

test('update: a checkout is moved to the new main, and put back', async () => {
  const remote = makeRemote();
  const root = cloneOf(remote);
  const second = remote.commit('second: a note', (work) => fs.writeFileSync(path.join(work, 'docs', 'note.md'), 'new\n'));
  assert.equal(await steps.latestOf({ url: remote.bare }), second);
  const side = steps.sideOf(root, 'git', remote.dir);
  const ready = await steps.prepare({ root, kind: 'git', url: remote.bare, from: remote.first, side });
  assert.deepEqual([ready.to, ready.subjects], [second, ['second: a note']]);
  // Checked in the side folder; the copy itself has not changed yet.
  assert.equal(git(root, 'rev-parse', 'HEAD'), remote.first);
  const done = await steps.swap({ root, kind: 'git', from: remote.first, ready });
  assert.equal(git(root, 'rev-parse', 'HEAD'), second);
  assert.ok(fs.existsSync(path.join(root, 'docs', 'note.md')));
  assert.ok(!fs.existsSync(side));
  await steps.rollback(done);
  assert.equal(git(root, 'rev-parse', 'HEAD'), remote.first);
});

test('update: a new version in place counts as such, also when the side folder cannot be removed yet', async (t) => {
  const remote = makeRemote();
  const root = cloneOf(remote);
  const second = remote.commit('second');
  const side = steps.sideOf(root, 'git', remote.dir);
  const ready = await steps.prepare({ root, kind: 'git', url: remote.bare, from: remote.first, side });
  // As Windows says it while a virus scanner reads the pack just fetched.
  const held = (real) => (dir, ...rest) => { if (dir === side) throw Object.assign(new Error('EPERM: operation not permitted, unlink'), { code: 'EPERM' }); return real(dir, ...rest); };
  t.mock.method(fs, 'rmSync', held(fs.rmSync));
  t.mock.method(fs.promises, 'rm', held(fs.promises.rm));
  const done = await steps.swap({ root, kind: 'git', from: remote.first, ready });
  assert.equal(done.to, second);
  assert.equal(git(root, 'rev-parse', 'HEAD'), second);
});

test('update: a new version that does not load is never put in place', async () => {
  const remote = makeRemote();
  const root = cloneOf(remote);
  remote.commit('broken', (work) => fs.writeFileSync(path.join(work, 'app.js'), 'throw new Error("broken on purpose");\n'));
  const side = steps.sideOf(root, 'git', remote.dir);
  await assert.rejects(steps.prepare({ root, kind: 'git', url: remote.bare, from: remote.first, side }), /broken on purpose/);
  assert.equal(git(root, 'rev-parse', 'HEAD'), remote.first);
  // A page script that does not parse counts as well.
  remote.commit('half a script', (work) => fs.writeFileSync(path.join(work, 'app.js'), fs.readFileSync(path.join(ROOT, 'app.js'))) || fs.writeFileSync(path.join(work, 'public', 'tip.js'), 'function (\n'));
  await assert.rejects(steps.prepare({ root, kind: 'git', url: remote.bare, from: remote.first, side }), /SyntaxError/);
});

test('update: a package copy (npx, a global install) is swapped whole, the previous one kept beside it', async () => {
  const remote = makeRemote();
  const modules = path.join(remote.dir, 'npx', 'node_modules');
  const root = path.join(modules, 'flaude');
  fs.mkdirSync(modules, { recursive: true });
  SHIPPED.forEach((name) => copyTree(path.join(remote.work, name), path.join(root, name)));
  // What npm leaves: the commit it installed, in its hidden lockfile.
  const resolved = `git+ssh://git@example.invalid/flaude.git#${remote.first}`;
  fs.writeFileSync(path.join(modules, '.package-lock.json'), JSON.stringify({ packages: { 'node_modules/flaude': { resolved } } }));
  assert.deepEqual(await steps.installOf({ root, url: remote.bare }), { kind: 'package', clean: true, current: remote.first, reason: '' });
  const second = remote.commit('second', (work) => fs.writeFileSync(path.join(work, 'docs', 'note.md'), 'new\n'));
  const ready = await steps.prepare({ root, kind: 'package', url: remote.bare, from: remote.first, side: steps.sideOf(root, 'package') });
  const done = await steps.swap({ root, kind: 'package', from: remote.first, ready });
  assert.ok(fs.existsSync(path.join(root, 'docs', 'note.md')));
  assert.ok(!fs.existsSync(path.join(root, '.git')), 'only what a package holds');
  assert.equal((await steps.installOf({ root, url: remote.bare })).current, second);
  assert.ok(fs.existsSync(path.join(done.prev, 'app.js')));
  await steps.rollback(done);
  assert.ok(!fs.existsSync(path.join(root, 'docs', 'note.md')));
  assert.equal((await steps.installOf({ root, url: remote.bare })).current, remote.first);
});

/** The server's side with stand-in steps. */
function updaterWith({ clean = true, idle = true, prepare } = {}) {
  const dataDir = tempDir('flaude-updater-');
  const seen = { restarts: 0, swaps: 0, looks: 0, events: [] };
  const given = {
    installOf: async () => ({ kind: 'git', clean, current: 'a'.repeat(40), reason: clean ? '' : '在 master 分支，不是 main' }),
    latestOf: async () => { seen.looks += 1; return 'b'.repeat(40); },
    hasCommit: async () => false,
    sideOf: () => path.join(dataDir, 'side'),
    prepare: prepare || (async () => ({ to: 'b'.repeat(40), date: '2026-12-15T10:00:00+08:00', subjects: ['one', 'two'] })),
    swap: async ({ from, ready }) => { seen.swaps += 1; return { from, to: ready.to, kind: 'git', root: '/r', prev: '' }; },
  };
  let quiet = idle;
  const updater = createUpdater({ root: '/r', dataDir, url: 'u', supervised: true, steps: given, times: { firstMs: 1e9, tickMs: 1e9, everyMs: 1e9 },
    emit: (type, data) => seen.events.push(data), idle: () => ({ quiet, why: quiet ? '' : '有 1 個對話在做事' }), restart: () => { seen.restarts += 1; } });
  return { updater, seen, dataDir, setIdle: (value) => { quiet = value; } };
}

test('updater: a newer main is updated to when nothing is at work, and waits while something is', async () => {
  const busy = updaterWith({ idle: false });
  await busy.updater.look();
  assert.equal(busy.updater.view().available, true);
  busy.updater.tick();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual([busy.seen.swaps, busy.seen.restarts], [0, 0]);
  // Asked for while busy: it says why, and a second press does it anyway.
  assert.equal((await busy.updater.now({})).json.busy, true);
  busy.setIdle(true);
  busy.updater.tick();
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual([busy.seen.swaps, busy.seen.restarts], [1, 1]);
  const kept = JSON.parse(fs.readFileSync(path.join(busy.dataDir, 'update.json'), 'utf8'));
  assert.deepEqual([kept.phase, kept.subjects], ['swapped', ['one', 'two']]);
  assert.equal(busy.seen.events.at(-1).restarting, true);
});

test('updater: the next server says once what it was updated to', async () => {
  const { dataDir } = updaterWith();
  fs.writeFileSync(path.join(dataDir, 'update.json'), JSON.stringify({ phase: 'swapped', to: 'a'.repeat(40), date: '2026-12-15T10:00:00+08:00', subjects: ['one'] }));
  const { updater } = { updater: createUpdater({ root: '/r', dataDir, url: 'u', supervised: true, emit: () => {}, idle: () => ({ quiet: true }), restart: () => {},
    steps: { installOf: async () => ({ kind: 'git', clean: true, current: 'a'.repeat(40) }), latestOf: async () => '' }, times: { firstMs: 1e9, tickMs: 1e9, everyMs: 1e9 } }) };
  updater.start();
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(updater.view().news, { date: '2026-12-15T10:00:00+08:00', subjects: ['one'] });
  updater.seen();
  assert.equal(updater.view().news, null);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dataDir, 'update.json'), 'utf8')).phase, 'shown');
  updater.close();
});

test('updater: a development copy never asks about main, shows no mark, and says so in plain words only when asked', async () => {
  const dev = updaterWith({ clean: false });
  await dev.updater.look();
  assert.deepEqual([dev.updater.view().available, dev.updater.view().canApply, dev.seen.looks], [false, false, 0], 'GitHub is not even asked');
  dev.updater.tick();
  const answer = await dev.updater.now({ force: true });
  assert.equal(answer.status, 409);
  assert.equal(answer.json.error, '這份是開發中的版本，不會自己更新');
  assert.match(answer.json.why, /master/, 'the technical reason goes along, for the hover line');
  assert.deepEqual([dev.seen.swaps, dev.seen.restarts], [0, 0]);
});

test('updater: a version that fails its check is not tried again by itself', async () => {
  const bad = updaterWith({ prepare: async () => { throw new Error('broken'); } });
  await bad.updater.look();
  bad.updater.tick();
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(bad.updater.view().trouble, '新版沒裝成，還在用原來的版本');
  bad.updater.tick();
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual([bad.seen.swaps, bad.seen.restarts], [0, 0]);
});

test('update routes: off means no updater at all, and unsent typing counts as at work', async () => {
  const off = createUpdateRoutes({ update: null, dataDir: os.tmpdir(), emit: () => {}, busy: () => ({ convs: [], resting: false }) });
  assert.deepEqual(off.view(), { on: false });
  assert.equal((await off.post('/api/update', {})).status, 409);
  assert.equal(off.idle().quiet, true);
  assert.equal(off.post('/api/typing', { page: 'abc123', typing: true }).status, 200);
  assert.deepEqual(off.idle(), { quiet: false, why: '有打到一半還沒送出的字' });
  off.pageGone('abc123');
  assert.equal(off.idle().quiet, true);
  assert.equal(off.post('/api/typing', { page: '../x', typing: true }).status, 400);
});

/** A child process stand-in for the supervisor. */
function fakeChild() {
  const child = new EventEmitter();
  child.kill = () => setImmediate(() => child.emit('exit', 1));
  return child;
}

test('supervisor: a server that updated itself is started again; a new one that does not come up is put back', async () => {
  const children = [];
  const said = [];
  let putBack = 0;
  let exited = null;
  supervise({ spawnServer: () => { const one = fakeChild(); children.push(one); return one; }, putBack: async () => { putBack += 1; },
    exit: (code) => { exited = code; }, say: (line) => said.push(line), probationMs: 30 });
  children[0].emit('message', { up: true });
  children[0].emit('exit', RESTART_CODE);
  assert.equal(children.length, 2);
  // The new one never says it is up: killed after its time, the old one put back and started.
  await new Promise((resolve) => setTimeout(resolve, 80));
  assert.equal(putBack, 1);
  assert.equal(children.length, 3);
  children[2].emit('message', { up: true });
  children[2].emit('exit', 0);
  assert.equal(exited, 0);
  assert.ok(said.some((line) => /換回原來的版本/.test(line)));
});

test('supervisor: putting back reads what the last swap left and says it failed', async () => {
  const dataDir = tempDir('flaude-putback-');
  fs.writeFileSync(path.join(dataDir, 'update.json'), JSON.stringify({ phase: 'arrived', from: 'a', to: 'b', kind: 'git', root: '/r' }));
  const rolled = [];
  await putBackFrom(dataDir, async (state) => { rolled.push(state.from); })();
  assert.deepEqual(rolled, ['a']);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dataDir, 'update.json'), 'utf8')).phase, 'failed');
});

test('page: the mark says what it can, and the line after an update is one line', () => {
  const { markOf, newsLine, sheetHtml } = require('../public/updates.js');
  assert.equal(markOf({ on: true, available: false }, false), null);
  assert.equal(markOf({ on: false }, false), null);
  assert.equal(markOf({ on: true, available: true, canApply: true }, false).text, '有新版');
  assert.equal(markOf({ on: true, available: true, canApply: false, why: '在 master 分支，不是 main' }, false), null, 'a development copy shows nothing by itself');
  assert.deepEqual([markOf({ on: true, trouble: '新版沒裝成，還在用原來的版本' }, false).text, markOf({ on: true, trouble: 'x' }, false).tone], ['更新沒成功', 'bad']);
  assert.equal(markOf({ on: true, available: false }, true).text, '已更新');
  // Local time: the date is the day it is where he is.
  assert.match(newsLine({ date: '2026-12-15T10:00:00+08:00' }), /^已更新到 12 月 1[45] 日的版本 · /);
  assert.match(sheetHtml({ date: '', subjects: ['<b>x</b>'] }), /&lt;b&gt;x/);
});

test('update: git checks take no lock, and a git refused by a lock about to go waits for it instead of failing', async () => {
  const { runGit } = steps;
  const repo = tempDir('flaude-lock-');
  const run = (args) => execFileSync('git', args, { cwd: repo, windowsHide: true });
  run(['init', '--quiet']);
  run(['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '--quiet', '--allow-empty', '-m', 'one']);
  const lock = path.join(repo, '.git', 'index.lock');
  // Another git (a check of the same copy from the server that is starting) holds the lock for a moment.
  fs.writeFileSync(lock, '');
  assert.equal(await runGit(['status', '--porcelain'], repo), '', 'a check reads past the lock: it takes none');
  setTimeout(() => fs.rmSync(lock, { force: true }), 700);
  await runGit(['reset', '--hard', '--quiet', 'HEAD'], repo);
  assert.equal(fs.existsSync(lock), false);
  // A lock that never goes is still a failure, said as git said it, after the wait.
  fs.writeFileSync(lock, '');
  await assert.rejects(runGit(['reset', '--hard', '--quiet', 'HEAD'], repo, { lockWaitMs: 600 }), /index\.lock/);
  fs.rmSync(lock, { force: true });
});
