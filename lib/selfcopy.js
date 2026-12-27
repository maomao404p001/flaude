/**
 * A check on Flaude itself works in a copy of it: the Flaude at work reads its own files, and one changed halfway
 * (a check editing, a restart in between) stops it. The copy is a git worktree on a branch of its own, in the data
 * folder; the check changes, tests and commits there, catches up with the branch Flaude runs from, and brings its
 * work home as a fast-forward only — the folder Flaude runs from never holds a file in between.
 */
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { denied } = require('./tries');

const GIT_MS = 60000;
const BRANCH = 'flaude-check/';

function git(cwd, args) {
  return new Promise((resolve) => {
    execFile('git', args, { cwd, timeout: GIT_MS, windowsHide: true, encoding: 'utf8', env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } },
      (err, out, errOut) => resolve({ ok: !err, out: String(out || '').trim(), err: String(errOut || (err && err.message) || '').trim() }));
  });
}

const stampOf = (at) => new Date(at).toISOString().replace(/[-:]/g, '').replace(/\..*$/, '').replace('T', '-');
/** A folder as the disk names it: git writes it so, while the temp or data folder may be given by a link (macOS /var) or a short name (RUNNER~1). */
function realOf(dir) {
  const full = path.resolve(String(dir || ''));
  try { return fs.realpathSync.native(full); } catch { return full; }
}
const dirKey = (dir) => realOf(dir).toLowerCase();

/** The copies git knows of under `base`: folder and branch, from `git worktree list --porcelain`. */
function copiesIn(listing, base) {
  return listing.split(/\r?\n\r?\n/).map((block) => {
    const dir = (block.match(/^worktree (.+)$/m) || [])[1];
    const branch = ((block.match(/^branch refs\/heads\/(.+)$/m) || [])[1]) || '';
    return dir ? { dir: path.resolve(dir), branch } : null;
  }).filter((one) => one && dirKey(one.dir).startsWith(`${dirKey(base)}${path.sep}`) && one.branch.startsWith(BRANCH));
}

/**
 * @param {{root:string, dataDir:string, now?:()=>number}} deps root: the folder Flaude runs from
 */
function createSelfCopy({ root, dataDir, now = Date.now }) {
  const base = path.join(dataDir, 'self');

  /** Copies whose work is home already (their branch is in the one Flaude runs from) and are not in use: gone. */
  async function sweep(inUse = []) {
    const listing = await git(root, ['worktree', 'list', '--porcelain']);
    if (!listing.ok) return;
    const busy = new Set(inUse.map(dirKey));
    for (const one of copiesIn(listing.out, base)) {
      if (busy.has(dirKey(one.dir))) continue;
      const home = await git(root, ['merge-base', '--is-ancestor', one.branch, 'HEAD']);
      if (!home.ok) continue;
      await git(root, ['worktree', 'remove', '--force', one.dir]);
      await git(root, ['branch', '-D', one.branch]);
      try { fs.rmSync(`${one.dir}.settings.json`, { force: true }); } catch { /* gone */ }
    }
    await git(root, ['worktree', 'prune']);
  }

  /** @param {string[]} [inUse] copies a check is still at work in: left alone by the sweep */
  async function make(kind, inUse = []) {
    try {
      await sweep(inUse);
      const home = await git(root, ['symbolic-ref', '-q', '--short', 'HEAD']);
      if (!home.ok) return { error: 'Flaude 的資料夾不在任何分支上，不開複本' };
      const name = `${kind}-${stampOf(now())}`;
      const dir = path.join(base, name);
      const branch = `${BRANCH}${name}`;
      fs.mkdirSync(base, { recursive: true });
      const made = await git(root, ['worktree', 'add', '-q', '-b', branch, dir, 'HEAD']);
      if (!made.ok) return { error: made.err.split(/\r?\n/).pop() || '開不了複本' };
      // The claude in it may not edit the folder Flaude runs from, nor push, whatever it decides (lib/tries.js).
      fs.writeFileSync(`${dir}.settings.json`, JSON.stringify({ permissions: { deny: denied(root) } }));
      return { dir, branch, home: home.out };
    } catch (err) {
      return { error: err.message };
    }
  }

  /** The settings a claude starting in this folder is given: a self copy's, or ''. */
  function settingsFor(cwd) {
    const inside = path.relative(base, path.resolve(String(cwd || '')));
    const name = inside.split(path.sep)[0];
    if (!name || inside.startsWith('..') || path.isAbsolute(inside)) return '';
    const file = path.join(base, `${name}.settings.json`);
    return fs.existsSync(file) ? file : '';
  }

  /** What the check is told on top of its sentence: where it works, and how its work comes home. */
  const noteOf = (copy) => `\n\n這是 Flaude 自己，正在跑的那份在 ${root}（分支 ${copy.home}），不要動那個資料夾。你在它的複本裡改：就是現在這個資料夾，分支 ${copy.branch}。`
    + '在這裡改、跑測試、commit。全部做完後，最後這樣把它帶回去：'
    + `1. 在這裡 \`git rebase ${copy.home}\`，有衝突就 \`git rebase --abort\` 停下來寫出來；rebase 過後在這裡再跑一次全部測試，要全綠。`
    + `2. \`git -C ${root} status --porcelain\` 有任何輸出（那邊有人在改）就停下來寫出來，不要動它。`
    + `3. 只用 \`git -C ${root} merge --ff-only ${copy.branch}\`；不能快轉就停下來寫出來，不要用別的 merge。`
    + '不要重啟 Flaude，不要 push。';

  return { make, sweep, settingsFor, noteOf };
}

module.exports = { createSelfCopy, copiesIn };
