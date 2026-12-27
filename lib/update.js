/**
 * Flaude bringing itself up to date with the public main, in steps another file runs (lib/updater.js, the
 * supervisor in lib/supervise.js, `flaude update`). Only a clean copy of main is ever changed: a git checkout on
 * main with no local changes and no commits of its own, or a package npm put in a node_modules folder (npx, a
 * global install). Anything else, the owner's own folder among them, is a development copy and is left alone.
 *
 * The new version is fetched into a side folder and checked there (the app loads, the page's scripts parse)
 * before anything in the copy changes; the previous version is kept so the supervisor can put it back when the
 * new one does not come up. The data folder is not touched here.
 */
const { execFile } = require('child_process');
const fs = require('fs');
const path = require('path');
const { trace } = require('./updatetrace');

const SHA = /^[0-9a-f]{40}$/;
const GIT_MS = 60000;
// The file in a package copy that says which commit it holds once it has updated itself (npm keeps none for a global install).
const VERSION_FILE = '.flaude-version';
const NEXT = '.flaude-next';
const PREV = '.flaude-prev';

// How long a git refused by another git's index.lock waits for that one to finish.
const LOCK_WAIT_MS = 10000;
const LOCKED = /index\.lock['"]?: File exists/;
// git's own words in English whatever the machine's language: what it says is read here (LOCKED), and a git
// set to Chinese says 檔案已存在 where the check looks for File exists.
const ENGLISH = { LC_ALL: 'C', LANGUAGE: 'C' };

/** One git command, as it went. */
function gitOnce(args, cwd) {
  return new Promise((resolve, reject) => {
    // No password prompt nobody sees; and a check (status) takes no lock it does not need, so it never stands in
    // the way of a git that changes the copy (a swap, a rollback) run by another Flaude at the same moment.
    execFile('git', args, { cwd, timeout: GIT_MS, windowsHide: true, maxBuffer: 8 * 1024 * 1024, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0', ...ENGLISH } },
      (err, stdout, stderr) => (err ? reject(Object.assign(err, { stderr: String(stderr || '') })) : resolve(String(stdout).trim())));
  });
}

/**
 * git, a failure being a failure; but one refused because another git holds the copy's index.lock (it is still
 * finishing) tries again for a while before failing as git said.
 * @param {{lockWaitMs?:number}} [opts]
 */
async function runGit(args, cwd, { lockWaitMs = LOCK_WAIT_MS } = {}) {
  const end = Date.now() + lockWaitMs;
  for (let pause = 100; ; pause = Math.min(pause * 2, 1000)) {
    try {
      return await gitOnce(args, cwd);
    } catch (err) {
      if (!LOCKED.test(`${err.message}${err.stderr}`) || Date.now() + pause > end) throw err;
      trace(`git ${args[0]}: index.lock held, again in ${pause} ms`);
      await new Promise((resolve) => { setTimeout(resolve, pause); });
    }
  }
}

/** The address updates come from: the repository package.json names, or FLAUDE_UPDATE_REMOTE (tests, a fork of one's own). */
function sourceOf(env, pkg) {
  const own = env.FLAUDE_UPDATE_REMOTE;
  if (own) return own;
  const url = pkg && pkg.repository && (pkg.repository.url || pkg.repository);
  return String(url || '').replace(/^git\+/, '');
}

/** Two addresses of one repository compare equal whatever their spelling (.git, a slash at the end, case). */
const sameRepo = (a, b) => {
  const plain = (url) => String(url || '').replace(/^git\+/, '').replace(/\\/g, '/').replace(/\.git\/?$/, '').replace(/\/$/, '').toLowerCase();
  return plain(a) !== '' && plain(a) === plain(b);
};

const readJson = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };

/** The commit npm installed a package copy from, as its hidden lockfile says: '' when it does not say. */
function lockedSha(root) {
  const lock = readJson(path.join(path.dirname(root), '.package-lock.json'));
  const entry = lock && lock.packages && lock.packages[`node_modules/${path.basename(root)}`];
  const found = entry && /#([0-9a-f]{40})$/.exec(String(entry.resolved || ''));
  return { resolved: entry ? String(entry.resolved || '') : '', sha: found ? found[1] : '' };
}

/**
 * What kind of copy is running, and whether it may update itself.
 * @param {{root:string, url:string, git?:Function}} deps
 * @returns {Promise<{kind:'git'|'package'|'unknown', clean:boolean, current:string, reason:string}>}
 */
async function installOf({ root, url, git = runGit }) {
  if (fs.existsSync(path.join(root, '.git'))) return gitCopy(root, url, git);
  if (path.basename(path.dirname(root)) === 'node_modules') {
    const lock = lockedSha(root);
    const own = readJson(path.join(root, VERSION_FILE));
    // The file this updater wrote counts only while npm has not installed something else over it since.
    const mine = own && SHA.test(own.sha) && own.lock === lock.resolved ? own.sha : '';
    return { kind: 'package', clean: true, current: mine || lock.sha, reason: '' };
  }
  return { kind: 'unknown', clean: false, current: '', reason: '不是從 git 或 npm 裝的' };
}

async function gitCopy(root, url, git) {
  const ask = (args) => git(args, root).catch(() => null);
  const [origin, branch, current, changes, ahead] = await Promise.all([ask(['remote', 'get-url', 'origin']), ask(['rev-parse', '--abbrev-ref', 'HEAD']),
    ask(['rev-parse', 'HEAD']), ask(['status', '--porcelain', '--untracked-files=no']), ask(['rev-list', '--count', 'origin/main..HEAD'])]);
  const base = { kind: 'git', clean: false, current: SHA.test(current || '') ? current : '' };
  if (!sameRepo(origin, url)) return { ...base, reason: '這份是從別的地方拿的' };
  if (branch !== 'main') return { ...base, reason: `在 ${branch || '?'} 分支，不是 main` };
  if (changes === null || changes !== '') return { ...base, reason: '有沒 commit 的改動' };
  if (ahead === null || ahead !== '0') return { ...base, reason: '有自己的 commit' };
  return { ...base, clean: true, reason: '' };
}

/** The commit main is at now, by one small request: '' when it cannot be asked. */
async function latestOf({ url, git = runGit }) {
  const out = await git(['ls-remote', url, 'refs/heads/main'], undefined).catch(() => '');
  const sha = out.split(/\s+/)[0] || '';
  return SHA.test(sha) ? sha : '';
}

/** Whether a development copy already has that commit, so the mark is not shown for what it has. */
async function hasCommit({ root, sha, git = runGit }) {
  return git(['merge-base', '--is-ancestor', sha, 'HEAD'], root).then(() => true, () => false);
}

// Run in the side folder by a node of its own: the app loads, and every page script parses.
const CHECK = `
const fs = require('fs'); const path = require('path'); const vm = require('vm');
require('./app');
for (const dir of ['public', 'bin']) {
  for (const name of fs.readdirSync(dir).filter((one) => one.endsWith('.js'))) {
    new vm.Script(fs.readFileSync(path.join(dir, name), 'utf8').replace(/^#!.*/, ''), { filename: name });
  }
}
const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));
if (pkg.name !== 'flaude') throw new Error('not flaude');
for (const one of pkg.files || []) if (!fs.existsSync(one)) throw new Error('missing ' + one);
`;

function runNode(args, cwd) {
  return new Promise((resolve, reject) => {
    execFile(process.execPath, args, { cwd, timeout: GIT_MS, windowsHide: true, env: { ...process.env, FLAUDE_NO_UPDATE: '1' } },
      (err, stdout, stderr) => {
        if (!err) { resolve(String(stdout)); return; }
        // The line that names what went wrong, not the stack under it.
        const lines = String(stderr || err.message).split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
        reject(new Error(lines.find((line) => /^[A-Za-z]*Error\b/.test(line)) || lines[0] || 'the check failed'));
      });
  });
}

/** Where the side folders go: beside a package copy (a rename does not cross disks), in the temp folder for a checkout. */
function sideOf(root, kind, tmp) {
  return kind === 'package' ? path.join(path.dirname(root), NEXT) : path.join(tmp, `flaude-next-${process.pid}`);
}

/**
 * The new version, fetched into the side folder and checked there.
 * @returns {Promise<{side:string, to:string, date:string, subjects:string[]}>}
 */
async function prepare({ root, kind, url, from, side, git = runGit, node = runNode }) {
  trace('prepare: clone');
  fs.rmSync(side, { recursive: true, force: true });
  await git(['clone', '--quiet', '--filter=blob:none', '--branch', 'main', '--single-branch', url, side], undefined);
  const to = await git(['rev-parse', 'HEAD'], side);
  trace(`prepare: check ${to.slice(0, 7)}`);
  await node(['-e', CHECK], side);
  trace('prepare: checked');
  const date = await git(['log', '-1', '--format=%cI'], side).catch(() => '');
  const log = SHA.test(from || '') ? await git(['log', '--format=%s', '-n', '40', `${from}..${to}`], side).catch(() => '') : '';
  return { side, to, date, subjects: log ? log.split('\n').filter(Boolean) : [], kind, root };
}

/**
 * The side folder, no longer needed. On Windows a file in it can be held for a moment (a virus scanner reading what
 * was just fetched): tried again for a few seconds, then left. The new version is in place by now, and that stands.
 */
async function clearSide(side) {
  try { await fs.promises.rm(side, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch (err) { trace(`swap: side folder left (${err.code})`); }
}

/** The files a package copy holds: those package.json lists, and itself. */
const packageEntries = (dir) => {
  const pkg = readJson(path.join(dir, 'package.json')) || {};
  return ['package.json'].concat(Array.isArray(pkg.files) ? pkg.files : []);
};

/**
 * The checked version put in place of the running one; the previous one kept beside it.
 * @returns {Promise<{from:string, to:string, kind:string, root:string, prev:string}>}
 */
async function swap({ root, kind, from, ready, git = runGit }) {
  if (kind === 'git') {
    trace('swap: fetch');
    await git(['fetch', '--quiet', 'origin', 'main'], root);
    trace('swap: merge');
    await git(['merge', '--ff-only', '--quiet', ready.to], root);
    await clearSide(ready.side);
    return { from, to: ready.to, kind, root, prev: '' };
  }
  const prev = path.join(path.dirname(root), PREV);
  fs.rmSync(prev, { recursive: true, force: true });
  fs.mkdirSync(prev);
  const moved = [];
  const placed = [];
  try {
    for (const name of fs.readdirSync(root)) { fs.renameSync(path.join(root, name), path.join(prev, name)); moved.push(name); }
    for (const name of packageEntries(ready.side)) {
      if (!fs.existsSync(path.join(ready.side, name))) continue;
      fs.renameSync(path.join(ready.side, name), path.join(root, name));
      placed.push(name);
    }
    fs.writeFileSync(path.join(root, VERSION_FILE), JSON.stringify({ sha: ready.to, lock: lockedSha(root).resolved }));
  } catch (err) {
    // Half a swap is no version at all: everything goes back as it was.
    placed.forEach((name) => fs.rmSync(path.join(root, name), { recursive: true, force: true }));
    fs.rmSync(path.join(root, VERSION_FILE), { force: true });
    moved.forEach((name) => fs.renameSync(path.join(prev, name), path.join(root, name)));
    throw err;
  }
  await clearSide(ready.side);
  return { from, to: ready.to, kind, root, prev };
}

/** The previous version back in place, after a new one that did not come up. */
async function rollback({ root, kind, from, prev, git = runGit }) {
  if (kind === 'git') {
    if (!SHA.test(from || '')) throw new Error('不知道原來是哪一版');
    trace(`rollback: reset to ${from.slice(0, 7)}`);
    await git(['reset', '--hard', '--quiet', from], root);
    trace('rollback: reset done');
    return;
  }
  if (!prev || !fs.existsSync(prev)) throw new Error('原來的版本不見了');
  for (const name of fs.readdirSync(root)) fs.rmSync(path.join(root, name), { recursive: true, force: true });
  for (const name of fs.readdirSync(prev)) fs.renameSync(path.join(prev, name), path.join(root, name));
}

module.exports = { installOf, latestOf, hasCommit, prepare, swap, rollback, sideOf, sourceOf, sameRepo, runGit, runNode, VERSION_FILE, SHA };
