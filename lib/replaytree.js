/**
 * A commit's files written into a new folder: the tracked files of that commit and nothing else. The content is
 * read out of the repository as data (git's own objects, one after another) and written by Flaude: nothing of
 * the project is run, no hook, no filter, no install. Left out, and said: `.env*` files (a secret that was
 * committed is not carried on), links, sub-repositories, and names that cannot be a file here.
 * No history is carried: the new folder starts from that state, not from his commits.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { gitRead } = require('./library');

const MAX_FILES = 20000;
const MAX_BYTES = 500 * 1024 * 1024;
const SECRET = /^\.env(\..*)?$/i;
const BAD_NAME = /[<>:"|?*\u0000-\u001f]|^(con|prn|aux|nul|com\d|lpt\d)(\.|$)|[. ]$/i;

/** A path of the tree that may be written under the new folder: plain parts, none of them `.git` or `..`. */
function safe(file) {
  const parts = file.split('/');
  return parts.length > 0 && parts.every((part) => part && part !== '.' && part !== '..' && part.toLowerCase() !== '.git' && !part.includes('\\') && !BAD_NAME.test(part));
}

/**
 * The tracked files of a commit, sorted into what is written and what is left out.
 * @returns {Promise<{ok:true, files:Array<{path:string, sha:string, size:number, exec:boolean}>, left:{secrets:string[], links:string[], repos:string[], names:string[]}}|{ok:false, error:string}>}
 */
async function planOf(dir, commit) {
  const listed = await gitRead(dir, ['ls-tree', '-r', '-z', '-l', '--full-tree', commit]);
  if (!listed.ok) return { ok: false, error: '讀不到那個 commit 的檔案' };
  const rows = listed.out.split('\0').filter(Boolean).map((row) => {
    const tab = row.indexOf('\t');
    const [mode, type, sha, size] = row.slice(0, tab).split(/\s+/);
    return { mode, type, sha, size: Number(size) || 0, path: row.slice(tab + 1) };
  });
  const left = { secrets: [], links: [], repos: [], names: [] };
  const files = rows.filter((row) => {
    if (row.type === 'commit') { left.repos.push(row.path); return false; }
    if (row.mode === '120000') { left.links.push(row.path); return false; }
    if (row.type !== 'blob') return false;
    if (SECRET.test(path.posix.basename(row.path))) { left.secrets.push(row.path); return false; }
    if (!safe(row.path)) { left.names.push(row.path); return false; }
    return true;
  }).map((row) => ({ path: row.path, sha: row.sha, size: row.size, exec: row.mode === '100755' }));
  if (files.length === 0) return { ok: false, error: '那個 commit 沒有可以帶過來的檔案' };
  if (files.length > MAX_FILES) return { ok: false, error: `那個 commit 有 ${files.length} 個檔，太多了` };
  if (files.reduce((sum, file) => sum + file.size, 0) > MAX_BYTES) return { ok: false, error: '那個 commit 的檔案太大了' };
  return { ok: true, files, left };
}

/** Every object asked for, in order, as git hands them out: `<sha> <type> <size>\n<bytes>\n`. */
function readObjects(dir, shas, onObject) {
  return new Promise((resolve, reject) => {
    const child = spawn('git', ['-C', dir, '-c', `core.hooksPath=${os.devNull}`, '--no-optional-locks', 'cat-file', '--batch'],
      { env: { ...process.env, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0' }, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
    let held = Buffer.alloc(0);
    let index = 0;
    let failed = null;
    const take = () => {
      while (!failed && index < shas.length) {
        const end = held.indexOf(10);
        if (end < 0) return;
        const head = held.subarray(0, end).toString('utf8').split(' ');
        const size = Number(head[2]);
        if (head[0] !== shas[index] || head[1] !== 'blob' || !Number.isFinite(size)) { failed = new Error('git 給的內容對不上'); child.kill(); return; }
        if (held.length < end + 1 + size + 1) return;
        try { onObject(index, held.subarray(end + 1, end + 1 + size)); } catch (err) { failed = err; child.kill(); return; }
        held = held.subarray(end + 1 + size + 1);
        index += 1;
      }
    };
    child.stdout.on('data', (chunk) => { held = held.length ? Buffer.concat([held, chunk]) : chunk; take(); });
    child.on('error', reject);
    child.on('close', () => (failed ? reject(failed) : index === shas.length ? resolve() : reject(new Error('git 沒有給完內容'))));
    child.stdin.on('error', () => undefined);
    child.stdin.end(`${shas.join('\n')}\n`);
  });
}

/**
 * @param {{dir:string, commit:string, target:string}} what target: a folder that is there and empty
 * @returns {Promise<{ok:true, files:number, bytes:number, left:object}|{ok:false, error:string}>}
 */
async function writeTree({ dir, commit, target }) {
  const plan = await planOf(dir, commit);
  if (!plan.ok) return plan;
  if (fs.readdirSync(target).length > 0) return { ok: false, error: '那個資料夾不是空的' };
  const root = path.resolve(target);
  const put = (index, bytes) => {
    const file = plan.files[index];
    const where = path.join(root, ...file.path.split('/'));
    if (!where.startsWith(root + path.sep)) throw new Error('路徑跑到資料夾外面了');
    fs.mkdirSync(path.dirname(where), { recursive: true });
    fs.writeFileSync(where, bytes, { mode: file.exec ? 0o755 : 0o644, flag: 'wx' });
  };
  try {
    await readObjects(dir, plan.files.map((file) => file.sha), put);
  } catch (err) {
    return { ok: false, error: `沒有寫完：${err.message}` };
  }
  return { ok: true, files: plan.files.length, bytes: plan.files.reduce((sum, file) => sum + file.size, 0), left: plan.left };
}

/** Every file under a folder, as tree paths. */
function filesUnder(root, at = '') {
  return fs.readdirSync(path.join(root, at), { withFileTypes: true }).flatMap((entry) => {
    const rel = at ? `${at}/${entry.name}` : entry.name;
    return entry.isDirectory() ? filesUnder(root, rel) : [rel];
  });
}

const blobId = (bytes) => crypto.createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');

/**
 * Whether a folder is still exactly what was written into it from that commit: the same files, the same bytes,
 * nothing more. Asked of the repository again, so nothing about the folder has to be kept anywhere.
 */
async function untouched({ dir, commit, target }) {
  const plan = await planOf(dir, commit);
  if (!plan.ok) return false;
  let there = [];
  try { there = filesUnder(target); } catch { return false; }
  if (there.length !== plan.files.length) return false;
  const want = new Map(plan.files.map((file) => [file.path, file.sha]));
  return there.every((rel) => {
    if (!want.has(rel)) return false;
    try { return blobId(fs.readFileSync(path.join(target, ...rel.split('/')))) === want.get(rel); } catch { return false; }
  });
}

module.exports = { writeTree, untouched, planOf, safe, readObjects };
