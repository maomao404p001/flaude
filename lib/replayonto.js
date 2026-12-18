/**
 * One piece into the project at hand: a commit (or a run of commits) of a library project put onto the open
 * project from the tile's line. When every file merges cleanly it is done with no turn: a card, the ledger, and
 * the same way back as any run from the line. When one does not, nothing is written, and the sentence goes to
 * this tile's Claude with the piece's diff in front of it as the thing to fit, so it adapts what exists and
 * does not write it afresh. Finding the piece by words: one commit that fits runs, several are listed, none
 * falls through to Claude.
 */
const path = require('path');
const { pieceSentence } = require('./replayline');
const { pieceOf, changesOf, patchOf } = require('./replaypiece');
const { plan, write } = require('./replaymerge');

const SHOWN = 20;
const LEFT_SHOWN = 8;
// How much of a diff that did not fit is put in front of the sentence for Claude; the rest is named, not sent.
const HAND_CHARS = 40000;

const dayOf = (at) => (at ? new Date(at).toISOString().slice(0, 10) : '');
const block = (lines) => ['<flaude-action>', ...lines, '</flaude-action>'].join('\n');

/** What Claude is given when the piece does not fit as it is. */
function handedOf(row, found, conflicts, patch) {
  const shown = patch.length > HAND_CHARS ? `${patch.slice(0, HAND_CHARS)}\n[the diff goes on for ${patch.length - HAND_CHARS} more characters]` : patch;
  return block([`The user asked to bring ${found.count > 1 ? `${found.count} commits ending at` : 'commit'} ${found.tip.short} ("${found.tip.subject}") of their own project ${row.name} into this project.`,
    'Flaude tried to merge it as it is and it does not fit the files here, so nothing was changed. What did not fit:',
    ...conflicts.slice(0, SHOWN).map((one) => `- ${one.path}: ${one.why}`),
    'Its diff follows. Fit it to this project (its names, imports, paths): adapt what the diff holds rather than writing the feature afresh.', '```diff', shown, '```']);
}

/** @param {object} deps as lib/replaypage.js */
function createReplayOnto({ library, ledger, thread, folderOf, tool }) {
  const ran = (item) => ({ status: 200, json: { ran: true, item } });
  const say = (conv, said, text, more = {}) => ran(thread.card(conv, { said, text, still: true, ...more }));

  function choose(conv, said, row, found) {
    return say(conv, said, `${row.name} 有 ${found.count} 個 commit 符合，沒有動手。要哪一個？`, { replay: { kind: 'choose', project: row.name },
      choices: found.many.map((commit) => ({ short: commit.short, day: dayOf(commit.at), subject: commit.subject, say: pieceSentence(row.name, commit.short) })), count: found.count });
  }

  async function handOver(conv, said, row, found, from, changes, conflicts) {
    const patch = await patchOf(row.dir, found.base, found.tip.hash, changes.files);
    thread.card(conv, { said, still: true, text: `${row.name} 的 ${found.tip.short} 套不上這裡的檔案（${conflicts.slice(0, 3).map((one) => one.path).join('、')}），什麼都沒改。交給 Claude，那一段的 diff 一起給它。`,
      replay: { kind: 'handed', ...from } }, handedOf(row, found, conflicts, patch));
    return { status: 200, json: { ran: false, why: 'the piece does not fit as it is; handed to Claude with its diff' } };
  }

  function card(conv, said, row, from, changes, put, target) {
    const { changed } = put;
    const line = ledger.append(target, { said, action: 'replay', changed: changed.map((one) => one.path), from });
    return ran(thread.card(conv, { said, text: `重播 ${row.name} 的 ${from.short}：${changed.slice(0, 3).map((one) => `${one.path} +${one.added} −${one.removed}`).join('、')}（沒有經過 Claude）`,
      act: { name: 'replay', says: `${row.name} 的 ${from.short}：${from.subject}` }, project: path.basename(target),
      replay: { kind: 'piece', ...from, secrets: changes.left.secrets.slice(0, LEFT_SHOWN), left: changes.left.links.length },
      changed: changed.slice(0, SHOWN), files: changed.length, before: put.around.before, after: put.around.after, when: line.when },
    block([`The user brought ${from.commits ? `${from.commits} commits ending at` : 'commit'} ${from.short} ("${from.subject}") of their own project ${row.name} into this project. Flaude merged it itself; no turn was taken and you did not do it.`,
      `It changed: ${changed.slice(0, SHOWN).map((one) => one.path).join(', ')}. Read those files again before editing them.`])));
  }

  async function run(conv, said, asked, row) {
    const target = await tool.targetOf(conv, '');
    if (target.error) return null;
    const found = await pieceOf(row.dir, asked.what);
    if (found.none) return null;
    if (found.many) return choose(conv, said, row, found);
    const { tip } = found;
    // What a replay knows of where it came from; kept on the card and in the ledger.
    const from = { project: row.name, commit: tip.hash, short: tip.short, at: tip.at, subject: tip.subject, ...(found.count > 1 ? { base: found.base, commits: found.count } : {}), stage: asked.what.kind === 'words' ? asked.what.words : asked.what.kind };
    const changes = await changesOf(row.dir, found.base, tip.hash);
    if (!changes.ok) return say(conv, said, `沒有做：${changes.error}。`, { replay: { kind: 'none', ...from } });
    const merged = await plan({ dir: row.dir, target: target.dir, files: changes.files });
    if (!merged.ok && merged.conflicts) return handOver(conv, said, row, found, from, changes, merged.conflicts);
    if (!merged.ok) return say(conv, said, `沒有做：${merged.error}。`, { replay: { kind: 'none', ...from } });
    const already = () => say(conv, said, `${row.name} 的 ${tip.short} 在這裡已經是那個樣子，沒有東西要改。`, { replay: { kind: 'none', ...from } });
    if (merged.writes.length + merged.removes.length === 0) return already();
    const put = await tool.guarded(target.dir, async () => write(merged));
    if (!put.ok) return say(conv, said, `沒有做成（${put.error}），檔案放回原樣了。`, { replay: { kind: 'none', ...from } });
    return put.changed.length === 0 ? already() : card(conv, said, row, from, changes, put, target.dir);
  }

  /**
   * @returns {Promise<object|null>} null: not something for here (no such project in the library, no commit fits, the tile is busy)
   */
  function piece(conv, said, asked) {
    const dir = folderOf(conv);
    const row = dir ? library.named(asked.from) : null;
    if (!row || tool.busy(conv)) return Promise.resolve(null);
    // The folder's turn is taken on the call, before anything is waited for (as lib/actionpage.js does).
    return tool.inFolder(dir, () => run(conv, said, asked, row));
  }

  return { piece };
}

module.exports = { createReplayOnto };
