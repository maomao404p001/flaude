/**
 * The ledger: what was done to each project, one line a time in <data>/ledger/<project>.jsonl: when, what the
 * person said in that turn, which action, with which blanks, which files changed, and `kept` when the line is an
 * action being kept rather than run. A turn that changed files by hand, with no action, is a line too
 * (`action: null`, the files and how many lines went in and out, never their content): it is what could still be
 * kept as an action. git records which lines changed; this records what was done.
 */
const fs = require('fs');
const path = require('path');
const { folderId } = require('./gitsnap');

const MAX_SAID = 400;
const MAX_CHANGED = 200;
const READ_LINES = 500;
// What the page is given for matching stays small however long the ledgers grow: the latest few different
// sentences of each action, each cut short.
const MAX_SAYINGS = 12;
const MAX_SAYING = 200;
const MAX_UNDONE_PATHS = 20;

/** The ledger's name for a folder: the folder's real place, so two ways of writing one folder are one ledger. */
function projectId(dir) {
  let real = dir;
  try { real = fs.realpathSync(dir); } catch { real = path.resolve(dir); }
  return folderId(real);
}

/** @param {{dataDir:string, now?:()=>number}} opts */
function createLedger({ dataDir, now = Date.now }) {
  const dir = path.join(dataDir, 'ledger');
  const fileOf = (project) => path.join(dir, `${projectId(project)}.jsonl`);

  /**
   * @param {string} project its folder
   * @param {{said?:string, action:string|null, params?:object, changed?:string[], kept?:boolean, tree?:string, conv?:string, added?:number, removed?:number}} what
   *   action null: a turn's change made by hand. tree: the project's state before the change (a kept action's: the one it was replayed on).
   *   from: what a replay was made from.
   *   undo: a run taken back, `of` the `when` of its line; neither counts as a use nor as a way the action was asked for
   */
  function append(project, { said = '', action, params = {}, changed = [], kept = false, tree = '', conv = '', added, removed, undo = false, of = '', from = null }) {
    const byHand = action === null;
    const line = { when: new Date(now()).toISOString(), said: String(said).slice(0, MAX_SAID), action, ...(byHand ? {} : { params: { ...params } }),
      changed: changed.slice(0, byHand ? MAX_UNDONE_PATHS : MAX_CHANGED), ...(byHand ? { files: changed.length, added: Number(added) || 0, removed: Number(removed) || 0 } : {}),
      ...(kept ? { kept: true } : {}), ...(tree ? { tree } : {}), ...(conv ? { conv } : {}), ...(undo ? { undo: true, of } : {}),
      // A replay knows what it came from: the library project, the commit, how the stage was said (lib/replaypage.js).
      ...(from ? { from: { ...from } } : {}) };
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(fileOf(project), `${JSON.stringify(line)}\n`);
    return line;
  }

  /** The lines that stand: a run that was taken back is left out, and so is the line that took it back. */
  const standing = (lines) => { const gone = new Set(lines.filter((line) => line.undo).map((line) => line.of)); return lines.filter((line) => !line.undo && !gone.has(line.when)); };

  const parse = (text) => text.split('\n').filter(Boolean).map((row) => { try { return JSON.parse(row); } catch { return null; } }).filter(Boolean);

  /** @returns {Array<object>} a project's lines, oldest first (the latest few hundred) */
  function read(project) {
    try { return parse(fs.readFileSync(fileOf(project), 'utf8')).slice(-READ_LINES); } catch { return []; }
  }

  /** @returns {Object<string, number>} how many times each action was run, over every project */
  function uses() {
    let files = [];
    try { files = fs.readdirSync(dir).filter((name) => name.endsWith('.jsonl')); } catch { files = []; }
    const counts = {};
    files.forEach((name) => {
      let lines = [];
      try { lines = parse(fs.readFileSync(path.join(dir, name), 'utf8')); } catch { lines = []; }
      standing(lines).filter((line) => !line.kept && typeof line.action === 'string').forEach((line) => { counts[line.action] = (counts[line.action] || 0) + 1; });
    });
    return counts;
  }

  /**
   * The sentences that led to each action before, over every project, for matching a typed sentence in the page
   * (lib/actionsay.js): what was said, with which blanks, on which project (by the ledger's own name for it).
   * @param {string} [here] a project's folder: its lines are marked
   * @returns {Object<string, Array<{text:string, params:object, project:string, here:boolean}>>} the latest few of each
   */
  function sayings(here = '') {
    const mine = here ? `${projectId(here)}.jsonl` : '';
    let files = [];
    try { files = fs.readdirSync(dir).filter((name) => name.endsWith('.jsonl')); } catch { files = []; }
    const rows = files.flatMap((name) => {
      let lines = [];
      try { lines = parse(fs.readFileSync(path.join(dir, name), 'utf8')).slice(-READ_LINES); } catch { lines = []; }
      return standing(lines).filter((line) => typeof line.action === 'string' && typeof line.said === 'string' && line.said.trim())
        .map((line) => ({ when: String(line.when || ''), action: line.action, text: line.said.slice(0, MAX_SAYING), params: { ...line.params }, project: name.slice(0, -6), here: name === mine }));
    }).sort((a, b) => (a.when < b.when ? -1 : a.when > b.when ? 1 : 0));
    // Said again the same way with the same blanks on the same project, only the latest is kept.
    const sameAs = (one) => `${one.project}\n${one.text}\n${JSON.stringify(one.params)}`;
    return rows.reduce((all, { when, action, ...one }) => ({ ...all, [action]: (all[action] || []).filter((held) => sameAs(held) !== sameAs(one)).concat(one).slice(-MAX_SAYINGS) }), {});
  }

  return { append, read, uses, sayings };
}

module.exports = { createLedger, projectId };
