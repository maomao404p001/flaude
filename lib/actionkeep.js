/**
 * The gate an action passes before it is kept: replayed on the project as it was before the change, with the
 * blanks as given, it must leave exactly what the change made by hand left. The state before is a snapshot Flaude
 * took when the turn began (lib/gitsnap.js); a copy of it is written to a scratch folder, the candidate run.js is
 * run there (lib/actionrun.js), and the result is compared with the project as it is now, file for file. Any
 * difference, and the answer names the files; nothing is kept.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const SHOWN = 8;

const names = (list) => list.slice(0, SHOWN).join(', ') + (list.length > SHOWN ? ` and ${list.length - SHOWN} more` : '');

/** Why the replay is not the hand-made change, in words Claude can act on. */
function explain(differs, hand) {
  const touched = new Set(hand.map((one) => one.path));
  const wrong = differs.filter((one) => touched.has(one.path)).map((one) => one.path);
  const extra = differs.filter((one) => !touched.has(one.path)).map((one) => one.path);
  const bits = [];
  if (wrong.length) bits.push(`after the replay these differ from what was done by hand: ${names(wrong)}`);
  if (extra.length) bits.push(`the replay changed what the hand-made change did not touch: ${names(extra)}`);
  return bits.join('; ');
}

/**
 * @param {{snaps:object, runner:object, dir:string, before:string, run:string, values:object}} ask
 *   dir: the project folder; before: the tree of the snapshot to replay on; run: the candidate run.js; values: its blanks
 * @returns {Promise<{ok:true, changed:string[]}|{ok:false, error:string, nothing?:boolean}>}
 */
async function checkKeep({ snaps, runner, dir, before, run, values }) {
  const after = await snaps.snapshot(dir);
  if (!after.ok) return { ok: false, error: `Flaude could not read the project's state now (${after.why}).` };
  const { repo } = after;
  const hand = await snaps.changes(repo, before, after.tree);
  if (hand.length === 0) return { ok: false, nothing: true, error: 'Nothing in the project differs from the state the replay would start from, so there is no change to check the action against.' };
  const scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'flaude-keep-')));
  try {
    const copy = path.join(scratch, 'project');
    const runFile = path.join(scratch, 'run.js');
    await snaps.checkout(repo, before, copy);
    fs.writeFileSync(runFile, run);
    const ran = await runner.run({ runFile, dir: copy, params: values });
    if (!ran.ok) return { ok: false, error: `Replayed on the state before the change, run.js failed: ${ran.error}` };
    const result = await snaps.treeOf(repo, copy, before);
    if (result === after.tree) return { ok: true, changed: hand.map((one) => one.path) };
    const differs = await snaps.changes(repo, result, after.tree);
    return { ok: false, error: `Replayed on the state before the change, run.js did not reproduce it: ${explain(differs, hand)}.` };
  } catch (err) {
    return { ok: false, error: `The replay could not be checked: ${err.message}` };
  } finally {
    try { fs.rmSync(scratch, { recursive: true, force: true }); } catch { /* the temp folder is cleaned by the system */ }
  }
}

module.exports = { checkKeep, explain };
