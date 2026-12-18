/**
 * The library: the person's own project folders whose history can be replayed (lib/replaypage.js), kept as a
 * list in <data>/library.json. It is empty until they put a project in it: nothing on the disk is looked for or
 * guessed, and on an install with no list nothing here does anything. Only a folder on this list is ever read,
 * and none is ever written to: every git command here only reads (no hooks, no locks taken, no prompt).
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');

const MAX_PROJECTS = 500;
const MAX_NAME = 64;
const GIT_MS = 60000;
const sameName = (a, b) => a.toLowerCase() === b.toLowerCase();
const realOf = (dir) => { if (!dir) return ''; try { return fs.realpathSync(dir); } catch { return ''; } };

/**
 * A git command that reads a repository and changes nothing in it.
 * @param {string} dir @param {string[]} args @param {{max?:number}} [opts]
 * @returns {Promise<{ok:boolean, out:string}>}
 */
function gitRead(dir, args, { max = 64 * 1024 * 1024 } = {}) {
  const fixed = ['-C', dir, '-c', `core.hooksPath=${os.devNull}`, '-c', 'core.fsmonitor=false', '--no-optional-locks', '--no-pager'];
  const env = { ...process.env, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0' };
  return new Promise((resolve) => {
    execFile('git', fixed.concat(args), { env, maxBuffer: max, timeout: GIT_MS, windowsHide: true }, (err, stdout) => resolve({ ok: !err, out: String(stdout || '') }));
  });
}

/** One row of the file as it can be used: a name people say and a folder that is there. */
function rowOf(raw) {
  const dir = raw && typeof raw.dir === 'string' && path.isAbsolute(raw.dir) ? realOf(raw.dir) : '';
  if (!dir) return null;
  const name = (typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : path.basename(dir)).slice(0, MAX_NAME);
  return { name, dir };
}

/** @param {{dataDir:string}} opts */
function createLibrary({ dataDir }) {
  const file = path.join(dataDir, 'library.json');

  /** @returns {Array<{name:string, dir:string}>} the projects on the list whose folders are there; a name is held once */
  function list() {
    let raw = [];
    try { raw = JSON.parse(fs.readFileSync(file, 'utf8')).projects; } catch { raw = []; }
    return (Array.isArray(raw) ? raw : []).slice(0, MAX_PROJECTS).map(rowOf).filter(Boolean)
      .reduce((kept, row) => (kept.some((one) => sameName(one.name, row.name)) ? kept : kept.concat(row)), []);
  }

  /** The project people mean by a name: one whose name is exactly that, in any case. */
  const named = (name) => list().find((row) => sameName(row.name, String(name).trim())) || null;

  /**
   * A project put on the list (the person's own word, from a tile in it). It must be a git repository.
   * @returns {Promise<{ok:true, name:string, already?:boolean}|{ok:false, error:string}>}
   */
  async function add(folder) {
    const dir = realOf(folder);
    if (!dir) return { ok: false, error: '這個資料夾不在了' };
    const top = await gitRead(dir, ['rev-parse', '--show-toplevel']);
    const root = top.ok ? realOf(top.out.trim()) : '';
    if (!root) return { ok: false, error: '這個資料夾不是 git 專案，沒有可以重播的紀錄' };
    const rows = list();
    const held = rows.find((row) => row.dir === root);
    if (held) return { ok: true, name: held.name, already: true };
    const base = path.basename(root).slice(0, MAX_NAME);
    if (rows.some((row) => sameName(row.name, base))) return { ok: false, error: `庫裡已經有另一個叫 ${base} 的專案` };
    if (rows.length >= MAX_PROJECTS) return { ok: false, error: '庫滿了' };
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(file, `${JSON.stringify({ projects: rows.concat({ name: base, dir: root }) }, null, 2)}\n`);
    return { ok: true, name: base };
  }

  return { list, named, add, file };
}

module.exports = { createLibrary, gitRead };
