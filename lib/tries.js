/**
 * Copies of a project to try something in. Each is a git worktree in the data folder (<data>/tries/<id>/<name>),
 * begun from the project as it stands now, what is not committed included; the project itself is not written to
 * until the person takes the result. Taken, the copy's changes are applied to the project as one patch, or not at
 * all; dropped, the copy goes and the patch is left in its place, in case.
 *
 * The copy is detached: no branch is left in the project's repository.
 */
const { execFile } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { findOnPath } = require('./claude');

const GIT_MS = 120000;
const MAX_OUT = 64 * 1024 * 1024;
// Files git has not been told of are taken along up to this; past it (a folder of videos) only what git knows.
const MAX_NEW_FILES = 500;
const MAX_NEW_BYTES = 50 * 1024 * 1024;
const GONE = 'gone';
const ID = /^t-[0-9a-f]{12}$/;
// Left in the git folder while a merge, a rebase, a cherry-pick, a revert or a bisect waits to be finished.
const MIDWAY = ['MERGE_HEAD', 'rebase-merge', 'rebase-apply', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'BISECT_LOG'];
// A command's stray `2>nul` leaves a file of that name, which git for Windows cannot read and nobody meant.
const NOT_NUL = process.platform === 'win32' ? [':(top,exclude,glob,icase)**/nul'] : [];
const SUBMODULE = '160000';
const WHO = { GIT_AUTHOR_NAME: 'Flaude', GIT_AUTHOR_EMAIL: 'flaude@localhost', GIT_COMMITTER_NAME: 'Flaude', GIT_COMMITTER_EMAIL: 'flaude@localhost' };

const gitProgram = () => findOnPath(process.env, process.platform === 'win32' ? ['git.exe'] : ['git']);
const cleanEnv = () => Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key)));
const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
const firstLine = (text) => String(text || '').trim().split('\n')[0].slice(0, 300);

/** @returns {Promise<{ok:boolean, code:number|string, out:string, err:string}>} never throws: what git said no to is the caller's to tell */
function git(cwd, args, { env = {}, input } = {}) {
  const program = gitProgram();
  if (!program) return Promise.resolve({ ok: false, code: '', out: '', err: '這台電腦沒有 git' });
  return new Promise((resolve) => {
    const child = execFile(program, ['-c', 'core.quotepath=false', '-c', 'core.longpaths=true', ...args],
      { cwd, env: { ...cleanEnv(), GIT_TERMINAL_PROMPT: '0', ...env }, timeout: GIT_MS, maxBuffer: MAX_OUT, windowsHide: true },
      (err, out, stderr) => resolve({ ok: !err, code: err ? err.code : 0, out: String(out), err: [stderr, out, err && err.message].map((said) => String(said || '')).find((said) => said.trim()) || '' }));
    if (input !== undefined) { child.stdin.on('error', () => {}); child.stdin.end(input); }
  });
}

/**
 * An index copied with its time. A file changed in the same second as its index was written, to the same size, passes
 * for unchanged by size and time, and git reads such a file only while the index is no newer than it. A copy that
 * carries the time of the copying (every system but Windows gives it that) made git skip the reading a second
 * later, and the change was not in the try. The second is rounded down: an older index only makes git read more.
 */
function copyIndex(from, to) {
  const was = Math.floor(fs.statSync(from).mtimeMs / 1000);
  fs.copyFileSync(from, to);
  fs.utimesSync(to, was, was);
}

/** A folder as Claude Code's permission rules write it: //c/Users/me/project */
const ruleDir = (dir) => `//${path.resolve(dir).replace(/\\/g, '/').replace(/^\/+/, '').replace(/^([A-Za-z]):/, (all, drive) => drive.toLowerCase())}`;

/** What the claude in a copy may not do, whatever it decides: edit the project itself, push, or run Flaude's actions (they take any project). */
const denied = (root) => [`Edit(${ruleDir(root)}/**)`, 'Bash(git push:*)', 'PowerShell(git push:*)', 'mcp__flaude__Act', 'mcp__flaude__Keep'];

/** @param {{dataDir:string}} opts */
function createTries({ dataDir }) {
  const base = path.join(dataDir, 'tries');
  let lines = {};

  /** One thing at a time in one project: two results taken at once would each be checked against a project the other is changing. */
  function inTurn(root, job) {
    const run = (lines[root] || Promise.resolve()).then(job, job);
    lines = { ...lines, [root]: run.catch(() => undefined) };
    return run;
  }

  /** Runs `job` with an index of its own, begun as a copy of the folder's, so the folder's is not touched. */
  async function withIndex(dir, job) {
    const own = await git(dir, ['rev-parse', '--git-path', 'index']);
    const file = path.join(base, `index-${crypto.randomBytes(8).toString('hex')}`);
    fs.mkdirSync(base, { recursive: true });
    const env = { GIT_INDEX_FILE: file };
    try {
      try { copyIndex(path.resolve(dir, own.out.trim()), file); } catch { await git(dir, ['read-tree', 'HEAD'], { env }); }
      return await job(env);
    } finally { [file, `${file}.lock`].forEach((one) => fs.rmSync(one, { force: true })); }
  }

  async function newFilesFit(root) {
    const listed = await git(root, ['ls-files', '--others', '--exclude-standard', '-z']);
    const files = listed.out.split('\0').filter(Boolean);
    if (!listed.ok || files.length > MAX_NEW_FILES) return false;
    const bytes = files.reduce((sum, file) => { try { return sum + fs.statSync(path.join(root, file)).size; } catch { return sum; } }, 0);
    return bytes <= MAX_NEW_BYTES;
  }

  /** What a folder holds now, as a tree of its repository ('' when git would not), and what git said of files it could not read. */
  const treeOf = (dir, all) => withIndex(dir, async (env) => {
    const added = await git(dir, ['add', all ? '-A' : '-u', '--ignore-errors', '--', ':/', ...NOT_NUL], { env });
    // 1: some files could not be read, the others are in.
    const tree = added.ok || added.code === 1 ? await git(dir, ['write-tree'], { env }) : added;
    return { tree: tree.ok ? tree.out.trim() : '', unread: added.ok ? '' : firstLine(added.err) };
  });

  const treeNow = async (root) => (await treeOf(root, await newFilesFit(root))).tree;
  const treeIn = async (dir, commit) => (await git(dir, ['rev-parse', `${commit}^{tree}`])).out.trim();

  /** A state of the project as a commit that follows `parent`; '' when git would not. */
  async function commitTree(root, tree, parent) {
    const made = await git(root, ['commit-tree', tree, '-p', parent, '-m', 'the project as it stood'], { env: WHO });
    return made.ok ? made.out.trim() : '';
  }

  /** The project as it stands, as a commit on top of its last one; that last one when nothing is uncommitted. */
  async function commitOf(root) {
    const head = await git(root, ['rev-parse', '--verify', 'HEAD']);
    const tree = head.ok ? await treeNow(root) : '';
    if (!tree) return '';
    return tree === await treeIn(root, 'HEAD') ? head.out.trim() : commitTree(root, tree, head.out.trim());
  }

  /**
   * @param {string} dir the project's folder (or one inside it)
   * @returns {Promise<{ok:true, id:string, root:string, dir:string, cwd:string, base:string}|{error:string}>}
   */
  async function start(dir) {
    const top = await git(dir, ['rev-parse', '--show-toplevel']);
    if (!top.ok) return { error: gitProgram() ? '這個專案沒有用 git，沒辦法各做一份再讓你挑' : '這台電腦沒有 git，沒辦法各做一份再讓你挑' };
    const root = path.resolve(top.out.trim());
    const prefix = (await git(dir, ['rev-parse', '--show-prefix'])).out.trim();
    const from = await commitOf(root);
    if (!from) return { error: '這個專案還沒有任何 commit，先 commit 一次再來' };
    const id = `t-${crypto.randomBytes(6).toString('hex')}`;
    const copy = path.join(base, id, path.basename(root));
    fs.mkdirSync(path.dirname(copy), { recursive: true });
    const made = await git(root, ['worktree', 'add', '--detach', copy, from]);
    if (!made.ok) { fs.rmSync(path.dirname(copy), { recursive: true, force: true }); return { error: `開不了副本：${firstLine(made.err)}` }; }
    fs.writeFileSync(path.join(base, id, 'settings.json'), JSON.stringify({ permissions: { deny: denied(root) } }));
    return { ok: true, id, root, dir: copy, cwd: path.join(copy, prefix), base: from };
  }

  /** The settings a claude starting in this folder is given; '' when the folder is no copy. */
  function settingsFor(cwd) {
    const inside = path.relative(base, path.resolve(String(cwd || '')));
    const id = inside.split(path.sep)[0];
    const file = ID.test(id) ? path.join(base, id, 'settings.json') : '';
    return file && fs.existsSync(file) ? file : '';
  }

  /** The commit the copy's changes are counted from: the newer one once it has been merged into the copy. */
  async function baseOf(one) {
    if (!one.next) return one.base;
    return (await git(one.dir, ['merge-base', '--is-ancestor', one.next, 'HEAD'])).ok ? one.next : one.base;
  }

  /** What the copy changed that a patch of it would not hold, in a few words; '' when the patch is all of it. */
  async function missedIn(one, from, { tree, unread }) {
    if (unread) return `有檔案 git 讀不到：${unread}`;
    const raw = await git(one.dir, ['diff', '--raw', '--no-renames', from, tree]);
    const moved = raw.out.split('\n').some((row) => row.slice(1, 14).split(' ').includes(SUBMODULE));
    if (moved) return '它動到了子模組，那裡的改動收不進來';
    if (!fs.existsSync(path.join(one.dir, '.gitmodules'))) return '';
    const inside = await git(one.dir, ['submodule', 'foreach', '--quiet', '--recursive', 'git status --porcelain']);
    return inside.ok && !inside.out.trim() ? '' : '它動到了子模組，那裡的改動收不進來';
  }

  /** @returns {Promise<{files:Array<{path:string, added:number, removed:number}>, added:number, removed:number, base:string, tree:string, missed:string}|null>} what the copy changed */
  async function changes(one) {
    if (!fs.existsSync(one.dir)) return null;
    const from = await baseOf(one);
    const held = await treeOf(one.dir, true);
    const { tree } = held;
    if (!tree) return null;
    const stat = await git(one.dir, ['diff', '--numstat', '--no-renames', '-z', from, tree]);
    if (!stat.ok) return null;
    // `-` for a file that is not text.
    const files = stat.out.split('\0').filter(Boolean).map((row) => row.split('\t')).map(([added, removed, ...name]) => ({ path: name.join('\t'), added: Number(added) || 0, removed: Number(removed) || 0 }));
    return { files, added: files.reduce((n, file) => n + file.added, 0), removed: files.reduce((n, file) => n + file.removed, 0), base: from, tree, missed: await missedIn(one, from, held) };
  }

  /** The copy's changes written to <id>/changes.patch. @returns {Promise<string>} the file, '' when there is nothing or git would not */
  async function patchOf(one, found) {
    if (!found || found.files.length === 0) return '';
    const file = path.join(base, one.id, 'changes.patch');
    const made = await git(one.dir, ['diff', '--binary', '--full-index', '--no-renames', `--output=${file}`, found.base, found.tree]);
    return made.ok && fs.existsSync(file) ? file : '';
  }

  /** Commits just these files, when they were clean before; anything else that is staged or changed is left as it is. */
  async function commitFiles(root, files, title) {
    const input = files.map((file) => `${file}\0`).join('');
    const from = ['--pathspec-from-file=-', '--pathspec-file-nul'];
    const added = await git(root, ['--literal-pathspecs', 'add', '-A', ...from], { input });
    const done = added.ok ? await git(root, ['--literal-pathspecs', 'commit', '-q', '-m', title, '--only', ...from], { input }) : added;
    if (done.ok) return { commit: (await git(root, ['rev-parse', '--short', 'HEAD'])).out.trim() };
    await git(root, ['--literal-pathspecs', 'reset', '-q', ...from], { input });
    return { commit: '', why: `commit 沒過：${firstLine(done.err)}` };
  }

  async function isMidway(root) {
    const dir = path.resolve(root, (await git(root, ['rev-parse', '--git-dir'])).out.trim());
    return MIDWAY.some((name) => fs.existsSync(path.join(dir, name)));
  }

  /** The patch does not go in: the project moved on in the same place, or something else is in the way, which no merge would move. */
  async function refused(one, found, why) {
    const now = await treeNow(one.root);
    if (!now || now === await treeIn(one.root, found.base)) return { error: `套不進專案，專案沒有動：${firstLine(why)}` };
    // It follows what the copy is counted from, not the project's last commit: what the person has put aside since is then seen as taken out.
    const next = await commitTree(one.root, now, found.base);
    return next ? { behind: true, next } : { error: '專案在同一個地方也改過，套不進去。專案沒有動' };
  }

  /** The patch is in: its files committed, when that takes along nothing of the person's. */
  async function settle(one, names, title, clean) {
    if (!clean) return { commit: '', why: '這幾個檔原本就有還沒 commit 的改動，所以改好了但沒有 commit' };
    // A commit on no branch is lost from sight at the next checkout.
    if (!(await git(one.root, ['symbolic-ref', '-q', 'HEAD'])).ok) return { commit: '', why: '專案現在不在任何分支上，所以改好了但沒有 commit' };
    return commitFiles(one.root, names, title);
  }

  /**
   * Puts the copy's changes into the project, all of them or none.
   * @param {()=>boolean} [still] asked right before the project is written to: false when the copy is at work again
   * @returns {Promise<{ok:true, files:number, commit:string, why?:string}|{behind:true, next:string}|{error:string}>}
   *   behind: the project has changed in the same places meanwhile; `next` is the commit to merge into the copy
   */
  const keep = (one, title, still = () => true) => inTurn(one.root, async () => {
    const found = await changes(one);
    if (!found) return { error: '讀不到這份副本，專案沒有動' };
    if (found.missed) return { error: `${found.missed}。專案沒有動，副本在 ${one.dir}` };
    if (await isMidway(one.root)) return { error: '專案的 merge 或 rebase 還在做到一半，先弄完再收。專案沒有動' };
    if (found.files.length === 0) return { ok: true, files: 0, commit: '' };
    const patch = await patchOf(one, found);
    if (!patch) return { error: '整理不出改動，專案沒有動' };
    const fits = await git(one.root, ['apply', '--check', '--whitespace=nowarn', patch]);
    if (!fits.ok) return refused(one, found, fits.err);
    const names = found.files.map((file) => file.path);
    const status = await git(one.root, ['status', '--porcelain', '--no-renames', '--untracked-files=all', '-z']);
    const dirty = new Set(status.out.split('\0').filter(Boolean).map((row) => row.slice(3)));
    const clean = status.ok && !names.some((name) => dirty.has(name));
    if (!still()) return { error: '它還在做，做完再收。專案沒有動' };
    const applied = await git(one.root, ['apply', '--whitespace=nowarn', patch]);
    if (!applied.ok) return { error: `套不進專案：${firstLine(applied.err)}` };
    return { ok: true, files: names.length, ...await settle(one, names, title, clean) };
  });

  /** This copy is done with: whatever of it is still here at the next start goes then. */
  function mark(one) {
    const home = path.join(base, one.id);
    if (ID.test(one.id) && fs.existsSync(home)) fs.writeFileSync(path.join(home, GONE), one.root);
  }

  /** The copy's folder goes; its patch stays. A folder something still holds open is marked and goes at the next start. */
  async function remove(one, tries = 10) {
    const home = path.join(base, one.id);
    if (!ID.test(one.id) || !fs.existsSync(home)) return;
    mark(one);
    for (let n = 0; n < tries; n += 1) {
      // Node's own removal takes a link inside the copy as a link: what it points at is never gone into.
      // Named in full, or Windows takes a file called nul for the device.
      try { fs.rmSync(path.toNamespacedPath(one.dir), { recursive: true, force: true }); } catch { /* still held open */ }
      if (!fs.existsSync(one.dir)) break;
      await wait(500);
    }
    await git(one.root, ['worktree', 'prune']);
    if (fs.existsSync(one.dir)) return;
    [GONE, 'settings.json'].forEach((name) => fs.rmSync(path.join(home, name), { force: true }));
    if (fs.readdirSync(home).length === 0) fs.rmSync(home, { recursive: true, force: true });
  }

  /**
   * @returns {Promise<{ok:true, patch:string, left:string, removed:Promise<void>}>} patch: where the changes were put; removed: when
   *   the folder is gone; left: the folder, when it holds changes the patch does not, and so stays
   */
  async function drop(one) {
    const found = await changes(one);
    const patch = await patchOf(one, found);
    const whole = found ? !found.missed && (found.files.length === 0 || Boolean(patch)) : !fs.existsSync(one.dir);
    if (!whole) return { ok: true, patch, left: one.dir, removed: Promise.resolve() };
    return { ok: true, patch, left: '', removed: remove(one).catch(() => undefined) };
  }

  /** The folders a start before this one could not remove. */
  async function sweep() {
    const homes = fs.existsSync(base) ? fs.readdirSync(base).filter((id) => ID.test(id) && fs.existsSync(path.join(base, id, GONE))) : [];
    for (const id of homes) {
      const root = fs.readFileSync(path.join(base, id, GONE), 'utf8');
      await remove({ id, root, dir: path.join(base, id, path.basename(root)) }, 1);
    }
  }

  /** Whether the project as it was when this fell behind is really in the copy now. */
  const merged = async (one) => Boolean(one.next) && await baseOf(one) === one.next;

  /** Commits here that are not where this branch is pushed to; 0 when it is pushed nowhere. */
  async function unpushed(dir) {
    const ahead = await git(dir, ['rev-list', '--count', '@{upstream}..HEAD']);
    return ahead.ok ? Number(ahead.out.trim()) || 0 : 0;
  }

  return { merged, unpushed, start, changes, keep, drop, mark, remove, sweep, settingsFor, dir: base };
}

module.exports = { createTries, denied, ruleDir };
