/**
 * What a project's folder holds at one moment, as a git tree, kept in a repository of Flaude's own in the data
 * folder (<data>/snap/<project>/): git is run with that as its git dir and the project as its work tree, so the
 * project's own repository, if it has one, is neither read nor written. The action system (lib/actiontool.js)
 * uses it to know what a turn changed, to replay an action on the state before it (lib/actionkeep.js), and to
 * put files back after a run that failed.
 *
 * Files are taken byte for byte (no line-ending or filter conversion). What the project's .gitignore files
 * leave out, and node_modules, are not in a snapshot.
 */
const { execFile } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { findOnPath } = require('./claude');

const GIT_MS = 60000;
const MAX_OUT = 32 * 1024 * 1024;
// Files not taken in yet (all of them, the first time): past this a snapshot would be slow and heavy, so there is none.
const MAX_NEW_FILES = 8000;
const MAX_NEW_BYTES = 120 * 1024 * 1024;
// What one project's store may weigh on disk. Past it the store keeps its latest state only; if that alone is
// heavier, the store is removed and the project is not snapshotted again while this Flaude runs.
const MAX_STORE_BYTES = 400 * 1024 * 1024;
const TREE = /^[0-9a-f]{40,64}$/;
// The store's own settings, whatever the person's git is set to: bytes as they are, nothing run, nothing asked.
const SETTINGS = ['core.autocrlf=false', 'core.safecrlf=false', 'core.fsmonitor=false', 'core.untrackedCache=false', 'core.quotepath=false',
  'core.longpaths=true', 'gc.auto=0', 'advice.addEmbeddedRepo=false'].flatMap((one) => ['-c', one]);

const gitProgram = () => findOnPath(process.env, process.platform === 'win32' ? ['git.exe'] : ['git']);
const slashes = (file) => file.split(path.sep).join('/');

/** A name for a folder that is safe as a file name and differs for two folders of one name. */
function folderId(dir) {
  const key = process.platform === 'win32' ? dir.toLowerCase() : dir;
  const base = path.basename(dir).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'project';
  return `${base}-${crypto.createHash('sha1').update(key).digest('hex').slice(0, 10)}`;
}

/** The environment without any GIT_ variable of whoever started Flaude. */
const cleanEnv = () => Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key)));

/** The bytes of every file under a folder; a file that goes away meanwhile counts for nothing. */
async function weigh(dir) {
  const entries = await fs.promises.readdir(dir, { withFileTypes: true }).catch(() => []);
  let bytes = 0;
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) bytes += await weigh(full);
    else bytes += await fs.promises.stat(full).then((stat) => stat.size, () => 0);
  }
  return bytes;
}

/** @param {{dataDir:string, maxNewFiles?:number, maxNewBytes?:number, maxStoreBytes?:number}} opts */
function createSnaps({ dataDir, maxNewFiles = MAX_NEW_FILES, maxNewBytes = MAX_NEW_BYTES, maxStoreBytes = MAX_STORE_BYTES }) {
  const base = path.join(dataDir, 'snap');
  let counter = 0;
  // Stores removed for their weight, by path: why the project is not snapshotted any more in this run.
  let given = {};
  // The gits at work now, ended when the server closes: a snapshot of a large folder must not outlive it.
  const running = new Set();
  let stopped = false;

  /** One git command of a store, on a work tree; never throws. */
  function git(repo, args, { index = '', tree = repo.dir, input = null, making = false } = {}) {
    const program = gitProgram();
    if (!program) return Promise.resolve({ ok: false, out: '', err: 'git is not installed' });
    if (stopped) return Promise.resolve({ ok: false, out: '', err: 'the server is closing' });
    // `git init` is told where by its argument; everything after it by the two variables.
    const env = { ...cleanEnv(), GIT_TERMINAL_PROMPT: '0', GIT_CONFIG_NOSYSTEM: '1', ...(making ? {} : { GIT_DIR: repo.store, GIT_WORK_TREE: tree }), ...(index ? { GIT_INDEX_FILE: index } : {}) };
    return new Promise((resolve) => {
      const child = execFile(program, SETTINGS.concat(args), { cwd: tree, timeout: GIT_MS, windowsHide: true, maxBuffer: MAX_OUT, encoding: 'utf8', env },
        (err, out, said) => { running.delete(child); resolve({ ok: !err, out: String(out || ''), err: String(said || (err && err.message) || '').trim().slice(0, 400) }); });
      running.add(child);
      if (input !== null) child.stdin.end(input);
    });
  }

  /** The store of a folder, made the first time: a bare repository that converts nothing and leaves node_modules out. */
  async function storeOf(dir) {
    if (stopped) throw new Error('the server is closing');
    const real = fs.realpathSync(dir);
    if (!fs.statSync(real).isDirectory()) throw new Error('that is not a folder');
    const repo = { dir: real, store: path.join(base, folderId(real)) };
    if (given[repo.store]) throw new Error(given[repo.store]);
    if (fs.existsSync(path.join(repo.store, 'HEAD'))) return repo;
    fs.mkdirSync(repo.store, { recursive: true });
    const made = await git(repo, ['init', '-q', '--bare', repo.store], { making: true });
    // Closed while the store was being made: nothing more is written where the data folder may already be gone.
    if (!made.ok || stopped) throw new Error(made.err || (stopped ? 'the server is closing' : 'git init failed'));
    fs.mkdirSync(path.join(repo.store, 'info'), { recursive: true });
    fs.writeFileSync(path.join(repo.store, 'info', 'attributes'), '* -text -filter -ident\n');
    fs.writeFileSync(path.join(repo.store, 'info', 'exclude'), 'node_modules/\n');
    return repo;
  }

  const tempIndex = (repo) => { counter += 1; return path.join(repo.store, `index-${process.pid}-${counter}`); };
  const drop = (file) => { [file, `${file}.lock`].forEach((one) => { try { fs.rmSync(one, { force: true }); } catch { /* already gone */ } }); };

  /** Files not taken in yet, counted and weighed: a folder of videos, or one with no .gitignore over its builds, is not snapshotted. */
  async function tooMuchNew(repo) {
    const listed = await git(repo, ['ls-files', '--others', '--exclude-standard', '-z']);
    if (!listed.ok) return listed.err || 'git could not list the files';
    const files = listed.out.split('\0').filter(Boolean);
    if (files.length > maxNewFiles) return `it holds ${files.length} files not ignored by a .gitignore, too many to snapshot`;
    let bytes = 0;
    for (const file of files) {
      const stat = await fs.promises.stat(path.join(repo.dir, file)).catch(() => null);
      bytes += stat ? stat.size : 0;
      if (bytes > maxNewBytes) return 'it holds large files not ignored by a .gitignore, too much to snapshot';
    }
    return '';
  }

  /**
   * The folder as it is on disk now, as a tree.
   * @returns {Promise<{ok:true, tree:string, repo:object}|{ok:false, why:string}>}
   */
  async function snapshot(dir) {
    let repo = null;
    try { repo = await storeOf(dir); } catch (err) { return { ok: false, why: err.message }; }
    const heavy = await tooMuchNew(repo);
    if (heavy) return { ok: false, why: heavy };
    const added = await git(repo, ['add', '-A']);
    if (!added.ok) { drop(path.join(repo.store, 'index.lock')); return { ok: false, why: added.err || 'git add failed' }; }
    const wrote = await git(repo, ['write-tree']);
    const tree = wrote.out.trim();
    return wrote.ok && TREE.test(tree) ? { ok: true, tree, repo } : { ok: false, why: wrote.err || 'git write-tree failed' };
  }

  /**
   * What differs between two trees.
   * @returns {Promise<Array<{path:string, status:'A'|'M'|'D', added:number, removed:number}>>} paths from the folder's top
   */
  async function changes(repo, from, to) {
    const raw = await git(repo, ['diff-tree', '-r', '--no-renames', '--raw', '-z', from, to]);
    const counted = await git(repo, ['diff-tree', '-r', '--no-renames', '--numstat', '-z', from, to]);
    if (!raw.ok || !counted.ok) throw new Error(raw.err || counted.err || 'git diff-tree failed');
    const lines = {};
    counted.out.split('\0').filter(Boolean).forEach((row) => {
      const [added, removed, ...name] = row.split('\t');
      lines[name.join('\t')] = { added: Number(added) || 0, removed: Number(removed) || 0 };
    });
    const parts = raw.out.split('\0');
    const found = [];
    for (let at = 0; at + 1 < parts.length; at += 2) {
      const letter = parts[at].trim().split(' ').pop().charAt(0);
      const file = parts[at + 1];
      found.push({ path: file, status: letter === 'A' || letter === 'D' ? letter : 'M', ...(lines[file] || { added: 0, removed: 0 }) });
    }
    return found;
  }

  /** The files of a tree written into an empty folder. */
  async function checkout(repo, tree, into) {
    const index = tempIndex(repo);
    fs.mkdirSync(into, { recursive: true });
    try {
      const read = await git(repo, ['read-tree', tree], { index });
      if (!read.ok) throw new Error(read.err || 'git read-tree failed');
      const out = await git(repo, ['checkout-index', '-a', `--prefix=${slashes(into)}/`], { index });
      if (!out.ok) throw new Error(out.err || 'git checkout-index failed');
    } finally { drop(index); }
  }

  /** What another folder (a copy made by checkout, then changed) holds, as a tree; `from` is the tree it was made of. */
  async function treeOf(repo, folder, from) {
    const index = tempIndex(repo);
    try {
      const read = await git(repo, ['read-tree', from], { index, tree: folder });
      if (!read.ok) throw new Error(read.err || 'git read-tree failed');
      const added = await git(repo, ['add', '-A'], { index, tree: folder });
      if (!added.ok) throw new Error(added.err || 'git add failed');
      const wrote = await git(repo, ['write-tree'], { index, tree: folder });
      if (!wrote.ok || !TREE.test(wrote.out.trim())) throw new Error(wrote.err || 'git write-tree failed');
      return wrote.out.trim();
    } finally { drop(index); }
  }

  /**
   * The folder's files put back as they were in `tree`: what was changed or removed since is written again from
   * it, what was added since is removed. Only files a snapshot sees.
   * @returns {Promise<string[]>} the paths put back
   */
  async function restore(repo, tree) {
    const now = await snapshot(repo.dir);
    if (!now.ok) throw new Error(now.why);
    const differs = await changes(repo, tree, now.tree);
    const back = differs.filter((one) => one.status !== 'A').map((one) => one.path);
    differs.filter((one) => one.status === 'A').forEach((one) => { try { fs.rmSync(path.join(repo.dir, one.path), { force: true }); } catch { /* left */ } });
    if (back.length > 0) {
      const index = tempIndex(repo);
      try {
        const read = await git(repo, ['read-tree', tree], { index });
        const out = read.ok ? await git(repo, ['checkout-index', '-f', '-z', '--stdin'], { index, input: back.map((file) => `${file}\0`).join('') }) : read;
        if (!out.ok) throw new Error(out.err || 'git could not put the files back');
      } finally { drop(index); }
    }
    return differs.map((one) => one.path);
  }

  /**
   * One run taken back: the files that differ between two states of the folder go back to the first, each only
   * if it still is as the second left it. A file changed since (by the person, by Claude) is left as it is and
   * named, so taking a run back never takes anything else with it.
   * @returns {Promise<{back:string[], left:string[]}>}
   */
  async function putBack(dir, before, after) {
    const now = await snapshot(dir);
    if (!now.ok) throw new Error(now.why);
    const { repo } = now;
    const ran = await changes(repo, before, after);
    const since = new Set((await changes(repo, after, now.tree)).map((one) => one.path));
    const mine = ran.filter((one) => !since.has(one.path));
    mine.filter((one) => one.status === 'A').forEach((one) => { try { fs.rmSync(path.join(repo.dir, one.path), { force: true }); } catch { /* left */ } });
    const back = mine.filter((one) => one.status !== 'A').map((one) => one.path);
    if (back.length > 0) {
      const index = tempIndex(repo);
      try {
        const read = await git(repo, ['read-tree', before], { index });
        const out = read.ok ? await git(repo, ['checkout-index', '-f', '-z', '--stdin'], { index, input: back.map((file) => `${file}\0`).join('') }) : read;
        if (!out.ok) throw new Error(out.err || 'git could not put the files back');
      } finally { drop(index); }
    }
    return { back: mine.map((one) => one.path), left: ran.filter((one) => since.has(one.path)).map((one) => one.path) };
  }

  /**
   * Everything in a folder's store that is not part of the trees in `keep` (or of the latest snapshot) is removed.
   * The caller sees to it that nothing else is using the store meanwhile. The store holds loose objects only and
   * no refs but these, written here as files.
   * A store still heavier than it may be keeps the last of `keep` only; heavier even so, it is removed whole.
   * @returns {Promise<{ok:boolean, why?:string, kept?:string[]}>} kept: the trees that can still be read
   */
  async function prune(repo, keep) {
    const wanted = keep.filter((tree) => TREE.test(tree));
    const first = await dropAllBut(repo, wanted);
    if (!first.ok) return first;
    if (await weigh(path.join(repo.store, 'objects')) <= maxStoreBytes) return { ok: true, kept: wanted };
    const last = wanted.slice(-1);
    const second = await dropAllBut(repo, last);
    if (!second.ok) return second;
    const bytes = await weigh(path.join(repo.store, 'objects'));
    if (bytes <= maxStoreBytes) return { ok: true, kept: last };
    try { fs.rmSync(repo.store, { recursive: true, force: true }); } catch { /* what is left is removed the next time */ }
    given = { ...given, [repo.store]: `one state of it takes ${Math.round(bytes / 1048576)} MB in Flaude's data folder, more than Flaude keeps for a project` };
    return { ok: true, kept: [] };
  }

  async function dropAllBut(repo, trees) {
    const refs = path.join(repo.store, 'refs', 'keep');
    try {
      fs.rmSync(refs, { recursive: true, force: true });
      fs.mkdirSync(refs, { recursive: true });
      trees.forEach((tree, n) => fs.writeFileSync(path.join(refs, String(n)), `${tree}\n`));
    } catch (err) { return { ok: false, why: err.message }; }
    const done = await git(repo, ['prune', '--expire=now']);
    return done.ok ? { ok: true } : { ok: false, why: done.err || 'git prune failed' };
  }

  /** The server is closing: no git is started after this, and the ones at work are ended. */
  function stop() {
    stopped = true;
    running.forEach((child) => { try { child.kill(); } catch { /* already gone */ } });
  }

  return { snapshot, changes, checkout, treeOf, restore, putBack, prune, stop };
}

module.exports = { createSnaps, folderId, hasGit: () => Boolean(gitProgram()) };
