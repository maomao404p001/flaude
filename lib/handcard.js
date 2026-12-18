/**
 * 交給: a work conversation's Claude writes a job for another project as a marked block (lib/work-prompt.md,
 * public/md.js), the page shows it as a card, and one press opens a tile in that project with the card's words as
 * its first sentence. Which card went where is kept in the record of the conversation that wrote it, so the same
 * card never opens two, and the card can say how the work is going.
 */
const path = require('path');
const { MSG_ID, EDIT_MAX } = require('./answerkeep');
const { carriedName } = require('./handoff');

const WORK_PROMPT_FILE = path.join(__dirname, 'work-prompt.md');
// What lib/conversation.js writes in the thread when he stops a round.
const STOPPED = /^已停下/;
const baseName = (dir) => String(dir).replace(/[\\/]+$/, '').split(/[\\/]/).pop() || String(dir);

const plainPath = (dir) => String(dir).replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();

/** The one project on the server's own list a card names, by its path or its folder name; '' for none, or for a name several have. */
function oneProject(rows, named) {
  const wanted = plainPath(named);
  const found = wanted ? rows.filter((row) => !row.home && (plainPath(row.cwd) === wanted || row.name.toLowerCase() === wanted)) : [];
  return found.length === 1 ? found[0].cwd : '';
}

/** @returns {{ok:true, value:{key:string, text:string}}|{ok:false, error:string}} the card that was pressed and its words */
function checkHandCard({ msg, i, text } = {}) {
  const fine = typeof msg === 'string' && MSG_ID.test(msg) && Number.isInteger(i) && i >= 0 && i < 1000;
  if (!fine) return { ok: false, error: '這張卡不對' };
  if (typeof text !== 'string' || !text.trim() || text.length > EDIT_MAX) return { ok: false, error: '卡上沒有字，或太長' };
  return { ok: true, value: { key: `${msg}:${i}`, text } };
}

/**
 * How a conversation stands, for the card that began it.
 * @param {object} now its summary  @param {object[]} items
 * @returns {'work'|'ask'|'done'|'stuck'}
 */
function standing(now, items) {
  if (now.asking) return 'ask';
  if (now.mode !== 'idle' || now.queued || now.tasks) return 'work';
  const since = items.slice(items.map((item) => item.kind).lastIndexOf('user') + 1);
  const last = since[since.length - 1];
  const broke = Boolean(last) && (last.kind === 'error' || (last.kind === 'line' && STOPPED.test(last.text)));
  return broke || now.lost || now.cut ? 'stuck' : 'done';
}

/**
 * @param {{meta:(id:string)=>object|null, patchMeta:(id:string, patch:object)=>void, nameOf:(id:string)=>string,
 *   stateOf:(id:string)=>string, told:(id:string)=>void, save:()=>void,
 *   start:(from:string, how:{cwd:string, title:string, note:string, text:string, meta:object})=>string}} deps
 *   stateOf: '' for a conversation not in memory
 */
function createHandCards({ meta, patchMeta, nameOf, stateOf, told, save, start }) {
  /** Every card of a conversation that went somewhere still there, and how that goes. */
  function of(id) {
    const handed = Object.entries((meta(id) || {}).handed || {}).filter(([, one]) => meta(one.id));
    // Not in memory: as it was last seen; one that was at work then did not finish.
    return Object.fromEntries(handed.map(([key, one]) => [key, { ...one, state: stateOf(one.id) || (one.state === 'done' ? 'done' : 'stuck') }]));
  }

  /** @returns {{id:string, already?:true}|{error:string}} the conversation the card began */
  function press({ id, key, cwd, text }) {
    if (!meta(id)) return { error: '找不到這場對話' };
    const before = of(id)[key];
    if (before) return { id: before.id, already: true };
    const project = baseName(cwd);
    const from = nameOf(id);
    const made = start(id, { cwd, text, title: carriedName(project, from), note: `從「${from}」交過來`, meta: { handedFrom: { id, key } } });
    // Those whose conversation is gone are let go of; the rest all stay, or an old card could begin its work twice.
    const there = Object.entries(meta(id).handed || {}).filter(([, one]) => meta(one.id));
    patchMeta(id, { handed: { ...Object.fromEntries(there), [key]: { id: made, project, state: 'work' } } });
    save();
    told(id);
    return { id: made };
  }

  /** A conversation changed: the card that began it, if one did, says so when its state is another one. */
  function changed(id) {
    const from = (meta(id) || {}).handedFrom;
    const record = from ? meta(from.id) : null;
    const one = record ? (record.handed || {})[from.key] : null;
    const state = stateOf(id);
    if (!one || one.id !== id || !state || one.state === state) return;
    patchMeta(from.id, { handed: { ...record.handed, [from.key]: { ...one, state } } });
    told(from.id);
  }

  return { of, press, changed };
}

module.exports = { createHandCards, checkHandCard, oneProject, standing, WORK_PROMPT_FILE };
