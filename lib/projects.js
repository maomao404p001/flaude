/**
 * The projects this machine has worked in, so nobody has to type a path to get back to one. Claude
 * Code keeps a folder of transcripts for every folder it has run in (<config>/projects/<slug>/); the
 * slug cannot be turned back into a path, but every transcript row says which folder it ran in.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { isUuid } = require('./claude');
const { projectsDir } = require('./sessions');

const LIMIT = 60;
const BESIDE_LIMIT = 400;
const HEAD_BYTES = 256 * 1024;
const TRIES = 3;
const baseName = (dir) => String(dir).replace(/[\\/]+$/, '').split(/[\\/]/).pop() || String(dir);
const keyOf = (dir) => String(dir).replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase();
const isUnder = (dir, parent) => keyOf(dir) === keyOf(parent) || keyOf(dir).startsWith(`${keyOf(parent)}\\`);
/** Flaude's own data (a development copy keeps it in `data-dev`): scratch, not a project. */
const inDevData = (cwd) => keyOf(cwd).split('\\').includes('data-dev');

/** A folder that cannot be looked into is treated as holding nothing. */
function statOf(file) {
  try { return fs.statSync(file, { throwIfNoEntry: false }) || null; } catch { return null; }
}

/** Where a `.git` file points when the folder is a worktree: the repository it is a copy of, or ''. */
function worktreeOf(gitFile) {
  try {
    const found = /^gitdir:\s*(.+?)[\\/]\.git[\\/]worktrees[\\/]/m.exec(fs.readFileSync(gitFile, 'utf8').slice(0, 2000));
    return found ? path.resolve(path.dirname(gitFile), found[1]) : '';
  } catch { return ''; }
}

/**
 * The folder a person would call the project: the root of the repository `cwd` is in (for a worktree, the
 * repository it was made from), or `cwd` itself. The home folder is never taken for a repository.
 */
function rootOf(cwd, home) {
  if (!path.isAbsolute(cwd)) return cwd;
  let dir = cwd;
  for (let depth = 0; depth < 40; depth += 1) {
    if (keyOf(dir) === keyOf(home)) return cwd;
    const stat = statOf(path.join(dir, '.git'));
    if (stat && stat.isDirectory()) return dir;
    if (stat) return worktreeOf(path.join(dir, '.git')) || dir;
    const up = path.dirname(dir);
    if (up === dir) return cwd;
    dir = up;
  }
  return cwd;
}
/** A Flaude keeps its chats in <data>/chat, beside its workspace.json: somewhere to talk, not a project. */
const isFlaudeChat = (cwd) => baseName(cwd) === 'chat' && fs.existsSync(path.join(path.dirname(cwd), 'workspace.json'));

/** The folder a transcript ran in, from its first rows; '' when it does not say. */
async function cwdOf(file) {
  const handle = await fs.promises.open(file, 'r').catch(() => null);
  if (!handle) return '';
  try {
    const { bytesRead, buffer } = await handle.read(Buffer.alloc(HEAD_BYTES), 0, HEAD_BYTES, 0);
    const found = /"cwd":("(?:[^"\\]|\\.)*")/.exec(buffer.toString('utf8', 0, bytesRead));
    return found ? String(JSON.parse(found[1])) : '';
  } catch { return ''; } finally { await handle.close(); }
}

async function transcriptsIn(folder) {
  const names = await fs.promises.readdir(folder).catch(() => []);
  const found = await Promise.all(names.filter((name) => name.endsWith('.jsonl') && isUuid(name.slice(0, -6))).map(async (name) => {
    const stat = await fs.promises.stat(path.join(folder, name)).catch(() => null);
    return stat ? { file: path.join(folder, name), at: stat.mtimeMs } : null;
  }));
  return found.filter(Boolean).sort((a, b) => b.at - a.at);
}

/**
 * @param {{nearby?:boolean, dir?:string, exclude?:string[], limit?:number, exists?:(cwd:string)=>boolean, home?:string, tmp?:string}} [opts]
 *   exclude: folders that are not projects, nor anything in them (Flaude's own chat folder, the copies to try things in); home: listed last, as itself;
 *   tmp: anything under it is scratch; scratchOk: a test copy given transcripts of its own lists their folders even
 *   there (its scratch projects live in the temp folder)
 */
function createProjects({ nearby = false, dir = projectsDir(), exclude = [], limit = LIMIT, exists = fs.existsSync, home = os.homedir(), tmp = os.tmpdir(), scratchOk = false } = {}) {
  const skipped = exclude;
  let cache = {};

  async function one(folder) {
    const files = await transcriptsIn(folder);
    if (files.length === 0) return null;
    const key = `${folder}:${files[0].file}:${files[0].at}:${files.length}`;
    if (cache[key]) return { key, value: cache[key] };
    let cwd = '';
    for (const entry of files.slice(0, TRIES)) {
      cwd = await cwdOf(entry.file);
      if (cwd) break;
    }
    return { key, value: { cwd, name: baseName(cwd), at: files[0].at, count: files.length } };
  }

  // Where programs keep their own things: the temp folder, and the app-data folders under home.
  const scratch = scratchOk ? [] : [tmp].concat(['AppData', '.claude', '.cache', 'Library'].map((name) => path.join(home, name)));
  const isProject = (cwd) => Boolean(cwd) && !skipped.some((folder) => isUnder(cwd, folder)) && exists(cwd) && !isFlaudeChat(cwd)
    && !scratch.some((folder) => isUnder(cwd, folder)) && !inDevData(cwd);

  /** Folders of one repository become one row: used when any of them was, holding all their conversations. */
  function byProject(used) {
    const rows = {};
    used.forEach(({ cwd, at, count }) => {
      const root = keyOf(cwd) === keyOf(home) ? home : rootOf(cwd, home);
      const had = rows[keyOf(root)];
      rows[keyOf(root)] = { cwd: root, name: baseName(root), at: Math.max(at, had ? had.at : 0), count: count + (had ? had.count : 0) };
    });
    return rows;
  }

  /**
   * @returns {Promise<Array<{cwd:string, name:string, at:number, count:number, home?:true}>>} most recently
   *   used first; the home folder is not a project, and is the last row so it can still be reached
   */
  async function list() {
    const entries = await fs.promises.readdir(dir, { withFileTypes: true }).catch(() => []);
    const read = (await Promise.all(entries.filter((entry) => entry.isDirectory()).map((entry) => one(path.join(dir, entry.name))))).filter(Boolean);
    cache = Object.fromEntries(read.map((entry) => [entry.key, entry.value]));
    const rows = byProject(read.map((entry) => entry.value).filter((used) => isProject(used.cwd)));
    const atHome = rows[keyOf(home)] || { cwd: home, name: baseName(home), at: 0, count: 0 };
    const used = Object.values(rows).filter((row) => keyOf(row.cwd) !== keyOf(home) && isProject(row.cwd))
      .sort((a, b) => b.at - a.at).slice(0, limit);
    return used.concat(nearby ? await beside(used) : [], { ...atHome, home: true });
  }

  /**
   * The folders that stand beside the projects already worked in: a project Claude has never run in on this
   * machine can still be picked by its name. Only where projects are kept (a folder holding one that was used),
   * never the home folder's own children; by name, after everything that was used.
   */
  async function beside(used) {
    const parents = [...new Set(used.map((row) => path.dirname(row.cwd)))]
      .filter((parent) => keyOf(parent) !== keyOf(home) && keyOf(path.dirname(parent)) !== keyOf(parent));
    const known = new Set(used.map((row) => keyOf(row.cwd)).concat(parents.map(keyOf)));
    const found = await Promise.all(parents.map(async (parent) => {
      const entries = await fs.promises.readdir(parent, { withFileTypes: true }).catch(() => []);
      return entries.filter((entry) => entry.isDirectory() && !/^[.$]|^node_modules$/.test(entry.name))
        .map((entry) => path.join(parent, entry.name));
    }));
    return found.flat().filter((cwd) => !known.has(keyOf(cwd)) && isProject(cwd))
      .sort((a, b) => baseName(a).localeCompare(baseName(b))).slice(0, BESIDE_LIMIT)
      .map((cwd) => ({ cwd, name: baseName(cwd), at: 0, count: 0 }));
  }

  return { list };
}

module.exports = { createProjects, baseName };
