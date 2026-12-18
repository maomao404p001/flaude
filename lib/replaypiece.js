/**
 * One piece of a library project: the commit (or run of commits) a person means, found by its own name or by
 * words in the commits' subjects and the paths they touched, and what it changed, file by file. All of it is
 * read out of the library project, which is never changed. Putting it onto a folder: lib/replaymerge.js.
 * Left out of a piece, and said: `.env*` files, links and sub-repositories.
 */
const path = require('path');
const { gitRead } = require('./library');
const { safe } = require('./replaytree');
const { piecesOf, MAX_CANDIDATES } = require('./stage');

const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';
const HASH = /^[0-9a-f]{7,40}$/;
const SECRET = /^\.env(\..*)?$/i;
const MAX_FILES = 400;
const MAX_PATCH = 32 * 1024 * 1024;
const ROW = '%x01%H%x09%ct%x09%s';

const commitOf = (hash, at, subject) => ({ hash, short: hash.slice(0, 7), at: Number(at) * 1000 || 0, subject: String(subject).slice(0, 200) });

async function named(dir, hash) {
  if (!HASH.test(hash)) return null;
  const found = await gitRead(dir, ['log', '-1', '--format=%H%x09%ct%x09%s', `${hash}^{commit}`, '--']);
  const [full, at, ...subject] = found.out.trim().split('\t');
  return found.ok && /^[0-9a-f]{40}$/.test(full) ? commitOf(full, at, subject.join('\t')) : null;
}

/**
 * The commits a few words can mean: those whose subject holds every word, then those that touched a path
 * holding every word. Oldest first within each. Merges are not pieces.
 * @returns {Promise<Array<object>>}
 */
async function find(dir, words) {
  const pieces = piecesOf(words);
  if (pieces.length === 0) return [];
  const log = await gitRead(dir, ['log', '--no-merges', '--name-only', `--format=${ROW}`, 'HEAD', '--']);
  const commits = log.out.split('\x01').filter(Boolean).map((block) => {
    const [head, ...files] = block.split('\n');
    const [hash, at, ...subject] = head.split('\t');
    return { ...commitOf(hash, at, subject.join('\t')), files: files.filter(Boolean) };
  }).filter((commit) => /^[0-9a-f]{40}$/.test(commit.hash)).reverse();
  const inAll = (text) => pieces.every((piece) => text.toLowerCase().includes(piece));
  const bySubject = commits.filter((commit) => inAll(commit.subject));
  const byPath = commits.filter((commit) => !bySubject.includes(commit) && commit.files.some(inAll));
  return bySubject.concat(byPath).map(({ files, ...commit }) => commit);
}

/**
 * What a person named: one commit, a run from one commit to a later one, or words.
 * @param {{kind:'commit', hash:string}|{kind:'range', from:string, to:string}|{kind:'words', words:string}} what
 * @returns {Promise<{ok:true, base:string, tip:object, count:number}|{ok:false, many:object[], count:number}|{ok:false, none:true}>}
 */
async function pieceOf(dir, what) {
  const none = { ok: false, none: true };
  if (what.kind === 'range') {
    const [from, to] = await Promise.all([named(dir, what.from), named(dir, what.to)]);
    if (!from || !to || from.hash === to.hash) return none;
    const inLine = await gitRead(dir, ['merge-base', '--is-ancestor', from.hash, to.hash]);
    if (!inLine.ok) return none;
    const count = await gitRead(dir, ['rev-list', '--count', `${from.hash}..${to.hash}`]);
    return { ok: true, base: from.hash, tip: to, count: Number(count.out.trim()) || 1 };
  }
  let tip = null;
  if (what.kind === 'commit') tip = await named(dir, what.hash);
  else {
    const found = await find(dir, what.words);
    if (found.length > 1) return { ok: false, many: found.slice(0, MAX_CANDIDATES), count: found.length };
    tip = found[0] || null;
  }
  if (!tip) return none;
  const parent = await gitRead(dir, ['rev-parse', '--verify', '--quiet', `${tip.hash}^1`]);
  return { ok: true, base: parent.ok && parent.out.trim() ? parent.out.trim() : EMPTY_TREE, tip, count: 1 };
}

/**
 * What changed between two states of a library project, file by file, and what of it is left out.
 * @returns {Promise<{ok:true, files:Array<{path:string, old:string, now:string, exec:boolean}>, left:{secrets:string[], links:string[]}}|{ok:false, error:string}>}
 *   old / now: the blob before and after; '' where the file was not there
 */
async function changesOf(dir, base, tip) {
  const raw = await gitRead(dir, ['diff', '--raw', '-z', '--no-renames', '--no-abbrev', base, tip, '--']);
  if (!raw.ok) return { ok: false, error: '讀不到那一段改了什麼' };
  const parts = raw.out.split('\0').filter(Boolean);
  const left = { secrets: [], links: [] };
  let files = [];
  for (let at = 0; at + 1 < parts.length; at += 2) {
    const [oldMode, newMode, oldSha, newSha] = parts[at].replace(/^:/, '').split(' ');
    const file = parts[at + 1];
    if (SECRET.test(path.posix.basename(file))) left.secrets.push(file);
    else if ([oldMode, newMode].some((mode) => mode === '120000' || mode === '160000') || !safe(file)) left.links.push(file);
    else files = files.concat({ path: file, old: /^0+$/.test(oldSha) ? '' : oldSha, now: /^0+$/.test(newSha) ? '' : newSha, exec: newMode === '100755' });
  }
  if (files.length === 0) return { ok: false, error: '那一段沒有可以帶過來的改動' };
  if (files.length > MAX_FILES) return { ok: false, error: `那一段改了 ${files.length} 個檔，太多了` };
  return { ok: true, files, left };
}

/** The same change as a diff to read: what is handed to Claude when it does not fit as it is. */
async function patchOf(dir, base, tip, files) {
  const patch = await gitRead(dir, ['diff', '--no-renames', '--no-ext-diff', '--no-textconv', '--no-color', base, tip, '--', ...files.map((file) => `:(literal)${file.path}`)], { max: MAX_PATCH });
  return patch.ok ? patch.out : '';
}

module.exports = { pieceOf, find, changesOf, patchOf };
