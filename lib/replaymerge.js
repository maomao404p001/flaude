/**
 * A piece put onto a folder by git's own three-way merge, one file at a time: what the file was before the
 * commit (base), what the commit made of it (theirs), and the file as it is here (ours). The paths are the
 * commit's own. Everything is worked out in memory first: one file that does not merge cleanly and nothing at
 * all is written. Why not `git apply --3way`: it needs the old versions in the receiving project's own store
 * (another project does not have them), wants a clean index, stages the result and leaves conflict marks in
 * the files. Here the old versions are read from the library project, and the receiving folder need not be a
 * repository at all; its index is never touched.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const { readObjects } = require('./replaytree');

const MAX_BYTES = 64 * 1024 * 1024;
const CRLF = Buffer.from('\r\n');

const isBinary = (bytes) => bytes.subarray(0, 8000).includes(0);
const toLf = (bytes) => Buffer.from(bytes.toString('latin1').replace(/\r\n/g, '\n'), 'latin1');
const toCrlf = (bytes) => Buffer.from(bytes.toString('latin1').replace(/\r?\n/g, '\r\n'), 'latin1');

/** Where a path of the piece is in the folder, when nothing on the way there leads out of it. */
function inside(root, rel) {
  const where = path.join(root, ...rel.split('/'));
  let there = where;
  while (!fs.existsSync(there) && there !== root) there = path.dirname(there);
  let real = '';
  try { real = fs.realpathSync(there); } catch { return ''; }
  const within = real === root || real.startsWith(root + path.sep);
  const plain = !fs.existsSync(where) || fs.lstatSync(where).isFile();
  return within && plain ? where : '';
}

/** Every blob the piece speaks of, read from the library project in one go. */
async function blobsOf(dir, files) {
  const shas = [...new Set(files.flatMap((file) => [file.old, file.now]).filter(Boolean))];
  const blobs = new Map();
  let total = 0;
  await readObjects(dir, shas, (index, bytes) => {
    total += bytes.length;
    if (total > MAX_BYTES) throw new Error('那一段的檔案太大了');
    blobs.set(shas[index], Buffer.from(bytes));
  });
  return blobs;
}

/** git merge-file on three versions: the merged bytes, or null when they do not merge cleanly. */
function mergeText(scratch, { ours, base, theirs }) {
  const names = { ours: path.join(scratch, 'ours'), base: path.join(scratch, 'base'), theirs: path.join(scratch, 'theirs') };
  fs.writeFileSync(names.ours, ours); fs.writeFileSync(names.base, base); fs.writeFileSync(names.theirs, theirs);
  return new Promise((resolve) => {
    execFile('git', ['merge-file', '-p', names.ours, names.base, names.theirs], { cwd: scratch, encoding: 'buffer', maxBuffer: MAX_BYTES, windowsHide: true },
      (err, stdout) => resolve(err ? null : stdout));
  });
}

/**
 * One file of the piece against the folder.
 * @returns {Promise<{write:Buffer}|{remove:true}|{same:true}|{conflict:string}>} conflict: said to Claude, so in its language
 */
async function oneFile(scratch, where, base, theirs) {
  const had = fs.existsSync(where) ? fs.readFileSync(where) : null;
  const text = had && !isBinary(had) && ![base, theirs].some((one) => one && isBinary(one));
  // A folder that keeps its lines ended the Windows way is compared and merged as git stores them, and written back its own way.
  const crlf = Boolean(text && had.includes(CRLF) && ![base, theirs].some((one) => one && one.includes(CRLF)));
  const ours = crlf ? toLf(had) : had;
  const out = (bytes) => ({ write: crlf ? toCrlf(bytes) : bytes });
  if (!theirs) return !ours ? { same: true } : ours.equals(base) ? { remove: true } : { conflict: 'the piece deletes it, and it was changed here' };
  if (ours && ours.equals(theirs)) return { same: true };
  if (!base) return !ours ? out(theirs) : { conflict: 'a different file of that name is already here' };
  if (!ours) return { conflict: 'there is no such file here' };
  if (ours.equals(base)) return out(theirs);
  const merged = text ? await mergeText(scratch, { ours, base, theirs }) : null;
  if (!merged) return { conflict: 'both sides changed the same lines' };
  // Both sides made the same change: it is already here.
  return merged.equals(ours) ? { same: true } : out(merged);
}

/**
 * @param {{dir:string, target:string, files:Array<{path:string, old:string, now:string, exec:boolean}>}} what dir: the library project
 * @returns {Promise<{ok:true, writes:Array<object>, removes:Array<object>, same:number}|{ok:false, conflicts:Array<{path:string, why:string}>}|{ok:false, error:string}>}
 */
async function plan({ dir, target, files }) {
  const root = fs.realpathSync(target);
  let blobs;
  try { blobs = await blobsOf(dir, files); } catch (err) { return { ok: false, error: err.message }; }
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'flaude-merge-'));
  try {
    let found = { writes: [], removes: [], conflicts: [], same: 0 };
    for (const file of files) {
      const where = inside(root, file.path);
      const got = where ? await oneFile(scratch, where, file.old ? blobs.get(file.old) : null, file.now ? blobs.get(file.now) : null) : { conflict: 'that path cannot be written here' };
      found = got.conflict ? { ...found, conflicts: found.conflicts.concat({ path: file.path, why: got.conflict }) }
        : got.write ? { ...found, writes: found.writes.concat({ path: file.path, where, bytes: got.write, exec: file.exec }) }
          : got.remove ? { ...found, removes: found.removes.concat({ path: file.path, where }) } : { ...found, same: found.same + 1 };
    }
    return found.conflicts.length > 0 ? { ok: false, conflicts: found.conflicts } : { ok: true, writes: found.writes, removes: found.removes, same: found.same };
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}

/** What was planned, written. Called between two states of the folder, so a failure half way is put back (lib/actiontool.js guarded). */
function write(planned) {
  planned.writes.forEach((one) => {
    fs.mkdirSync(path.dirname(one.where), { recursive: true });
    fs.writeFileSync(one.where, one.bytes, fs.existsSync(one.where) ? {} : { mode: one.exec ? 0o755 : 0o644 });
  });
  planned.removes.forEach((one) => fs.rmSync(one.where, { force: true }));
  return { ok: true };
}

module.exports = { plan, write };
