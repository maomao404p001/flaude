/**
 * 開新的: a project folder made for a chat's conclusion, where his projects mostly live. The parent is
 * derived from the projects he has worked in (never written into Flaude); the name is one folder he typed.
 * Only an empty folder is made: no git init, no files. A test copy of Flaude makes one only inside its own
 * area (the gate of lib/filedoc.js), so testing creates nothing among his real projects.
 */
const fs = require('fs');
const path = require('path');

const { checkNewName } = require('../public/offer.js');
const keyOf = (dir) => (process.platform === 'win32' ? path.resolve(dir).toLowerCase() : path.resolve(dir));

/**
 * The folder most of his projects sit in; with as many in two, the one used last. '' when there are none.
 * @param {Array<{cwd:string, at?:number, home?:boolean}>} rows lib/projects.js list()
 */
function commonParent(rows) {
  const parents = new Map();
  rows.filter((row) => !row.home && row.cwd && path.isAbsolute(row.cwd)).forEach((row) => {
    const dir = path.dirname(row.cwd);
    const had = parents.get(keyOf(dir)) || { dir, n: 0, at: 0 };
    parents.set(keyOf(dir), { dir: had.dir, n: had.n + 1, at: Math.max(had.at, row.at || 0) });
  });
  const best = [...parents.values()].sort((a, b) => b.n - a.n || b.at - a.at)[0];
  return best ? best.dir : '';
}

/** Where people commonly keep projects, under the home folder; looked for on a machine with no project yet. */
const USUAL = ['code', 'projects', 'dev', 'src', 'repos', 'source/repos', 'Documents/GitHub', 'Desktop/code'];

/**
 * Where a first project goes on a machine where Claude has worked nowhere yet: a folder people keep
 * projects in when one is there, else `projects` under home (made with the first project).
 * @param {string} home @param {(dir:string)=>boolean} [isFolder]
 */
function firstParent(home, isFolder = (dir) => { try { return fs.statSync(dir).isDirectory(); } catch { return false; } }) {
  if (!home || !path.isAbsolute(home)) return '';
  const found = USUAL.map((name) => path.join(home, ...name.split('/'))).find((dir) => isFolder(dir));
  return found || path.join(home, 'projects');
}

/**
 * Makes `parent/name`, empty, and only that (makeParent: and the parent, for a machine's first project).
 * @param {{parent:string, name:string, gate:{allows:(file:string)=>boolean}, makeParent?:boolean}} what
 * @returns {{ok:true, path:string}|{ok:false, bad?:true, exists?:true, path?:string, error:string}}
 */
function makeProjectFolder({ parent, name, gate, makeParent = false }) {
  const checked = checkNewName(name);
  // bad: the name itself is wrong (the page says so under it), not the place.
  if (!checked.ok) return { ...checked, bad: true };
  if (!parent || !path.isAbsolute(parent)) return { ok: false, error: '不知道要建在哪裡：這台電腦還沒有做過事的專案' };
  const where = path.join(parent, checked.value);
  if (!gate.allows(where)) return { ok: false, error: '這是測試用的 Flaude，不在真的專案資料夾裡建東西。要試，啟動時設 FLAUDE_NEW_ROOT 到測試資料夾' };
  if (makeParent) { try { fs.mkdirSync(parent, { recursive: true }); } catch { /* said below */ } }
  let parentIsFolder = false;
  try { parentIsFolder = fs.statSync(parent).isDirectory(); } catch { parentIsFolder = false; }
  if (!parentIsFolder) return { ok: false, error: `${parent} 不在了` };
  // One project per name in any case, on every machine: on a case-sensitive disk (Linux) "Shop" beside "shop" would
  // otherwise be a second folder he did not mean to make.
  const lower = checked.value.toLowerCase();
  const twin = (() => { try { return fs.readdirSync(parent).find((one) => one.toLowerCase() === lower && one !== checked.value); } catch { return undefined; } })();
  if (twin) return existing(path.join(parent, twin));
  try {
    fs.mkdirSync(where);
    return { ok: true, path: where };
  } catch (err) {
    if (err.code !== 'EEXIST') return { ok: false, error: `建不出資料夾：${err.code || err.message}` };
    return existing(where);
  }
}

/** What is already at `where`: a folder offered by the name the disk has for it, or a file that is in the way. */
function existing(where) {
  const real = (() => { try { return fs.realpathSync.native(where); } catch { return where; } })();
  const isFolder = (() => { try { return fs.statSync(real).isDirectory(); } catch { return false; } })();
  return isFolder ? { ok: false, exists: true, path: real, error: `已經有 ${path.basename(real)} 了` }
    : { ok: false, error: `${path.basename(real)} 已經是一個檔案，不是資料夾` };
}

module.exports = { commonParent, firstParent, checkNewName, makeProjectFolder };
