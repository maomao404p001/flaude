/**
 * A stage of a library project: the commit a person means when they say "the latest", a version, a commit's own
 * short name, or "when it first had subtitles". The last is looked for in the commits' subjects, with no model:
 * one commit that fits is the stage; several are handed back as candidates and nothing is chosen for the person.
 */
const { gitRead } = require('./library');

const MAX_CANDIDATES = 5;
const TAG = /^[A-Za-z0-9][A-Za-z0-9._-]{0,60}$/;
const HASH = /^[0-9a-f]{7,40}$/;
const ROW = '%H%x09%ct%x09%s';

/** One commit as the card says it. */
function commitOf(row) {
  const [hash, at, ...subject] = row.split('\t');
  return /^[0-9a-f]{40}$/.test(hash || '') ? { hash, short: hash.slice(0, 7), at: Number(at) * 1000 || 0, subject: subject.join('\t').slice(0, 200) } : null;
}

async function one(dir, rev) {
  const found = await gitRead(dir, ['log', '-1', `--format=${ROW}`, `${rev}^{commit}`, '--']);
  return found.ok ? commitOf(found.out.trim()) : null;
}

/** The pieces of what was said that a subject must all hold: words, and runs of Chinese as they stand. */
const piecesOf = (words) => String(words).toLowerCase().split(/[\s,，、]+/).filter((piece) => piece.length >= 2 || /[一-鿿]/.test(piece));

/**
 * @param {string} dir a library project's folder
 * @param {{kind:'latest'}|{kind:'tag', tag:string}|{kind:'commit', hash:string}|{kind:'words', words:string}} stage
 * @returns {Promise<{ok:true, commit:object}|{ok:false, many:object[], count:number}|{ok:false, none:true}>}
 */
async function resolve(dir, stage) {
  const single = (commit) => (commit ? { ok: true, commit } : { ok: false, none: true });
  if (stage.kind === 'latest') return single(await one(dir, 'HEAD'));
  if (stage.kind === 'commit') return single(HASH.test(stage.hash) ? await one(dir, stage.hash) : null);
  if (stage.kind === 'tag') {
    if (!TAG.test(stage.tag)) return { ok: false, none: true };
    const bare = stage.tag.replace(/^v/i, '');
    for (const name of [stage.tag, `v${bare}`, bare]) {
      const commit = await one(dir, `refs/tags/${name}`);
      if (commit) return { ok: true, commit };
    }
    return { ok: false, none: true };
  }
  const pieces = piecesOf(stage.words);
  if (pieces.length === 0) return { ok: false, none: true };
  const log = await gitRead(dir, ['log', `--format=${ROW}`, 'HEAD', '--']);
  // Oldest first: "when it first had" is the earliest commit that says so.
  const fits = log.out.split('\n').map(commitOf).filter(Boolean).filter((commit) => pieces.every((piece) => commit.subject.toLowerCase().includes(piece))).reverse();
  if (fits.length === 1) return { ok: true, commit: fits[0] };
  return fits.length === 0 ? { ok: false, none: true } : { ok: false, many: fits.slice(0, MAX_CANDIDATES), count: fits.length };
}

module.exports = { resolve, piecesOf, MAX_CANDIDATES };
