/**
 * How much of the subscription's limits is used: the 5-hour window and the week. Claude Code says so with each
 * turn (a rate_limit_event row), and it keeps what it last fetched in its own ~/.claude.json
 * (cachedUsageUtilization), which is read without spending anything. What was known is kept in the data folder,
 * so the bar is not empty after a restart; a window whose reset time has passed is dropped.
 */
const fs = require('fs');
const path = require('path');

const WINDOWS = ['five_hour', 'seven_day'];
const CACHE_LOOK_MS = 60000;

/**
 * @param {object} info the row's rate_limit_info
 * @returns {null|{status:string, windows:Array<{name:string, used:number, resetsAt:number, out:boolean}>}}
 *   used is a percentage, resetsAt in milliseconds; out: this window is spent
 */
function readLimits(info) {
  const windows = info && typeof info === 'object' && info.unifiedWindows && typeof info.unifiedWindows === 'object' ? info.unifiedWindows : null;
  if (!windows) return null;
  const status = typeof info.status === 'string' ? info.status : '';
  const kept = WINDOWS.filter((name) => windows[name] && Number.isFinite(windows[name].utilization)).map((name) => ({
    name, used: Math.round(windows[name].utilization * 100), resetsAt: (Number(windows[name].resetsAt) || 0) * 1000 }));
  if (!kept.length) return null;
  // Refused: the fullest window is the one that ran out, whatever its figure says.
  const fullest = Math.max(...kept.map((one) => one.used));
  return { status, windows: kept.map((one) => ({ ...one, out: one.used >= 100 || (status === 'rejected' && one.used === fullest) })) };
}

/** What Claude Code last fetched itself, from its ~/.claude.json; null when it keeps nothing of the kind. */
function fromClaudeJson(json) {
  const cached = json && json.cachedUsageUtilization;
  const found = cached && cached.utilization;
  if (!found || !Number.isFinite(cached.fetchedAtMs)) return null;
  const windows = WINDOWS.filter((name) => found[name] && Number.isFinite(found[name].utilization)).map((name) => ({
    name, used: Math.round(found[name].utilization), resetsAt: Date.parse(found[name].resets_at) || 0, at: cached.fetchedAtMs,
    out: found[name].utilization >= 100 }));
  return windows.length ? { status: '', windows } : null;
}

/** The two windows, each the newest known, without those whose reset has passed. */
function merged(lists, now) {
  const all = lists.filter(Boolean).flatMap((one) => one.windows || []);
  const windows = WINDOWS.map((name) => all.filter((one) => one.name === name && (!one.resetsAt || one.resetsAt > now))
    .sort((a, b) => b.at - a.at)[0]).filter(Boolean);
  return windows.length ? { windows } : null;
}

/**
 * What the person wants kept in mind about the subscription, written by hand (~/.claude/usage-notes.json, shared with
 * the terminal's status line): [{ label: '2倍', note: '歲末用量 2 倍', until: '2027-01-03T23:59:00+08:00' }]. Those not
 * yet over, with the days left. Nothing there, or not readable: none.
 */
function notesOf(file, now) {
  let list = [];
  try { list = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return []; }
  return (Array.isArray(list) ? list : []).map((one) => ({ label: String((one && one.label) || '').slice(0, 20), note: String((one && one.note) || '').slice(0, 120), until: Date.parse(one && one.until) || 0 }))
    .filter((one) => one.label && one.until > now).map((one) => ({ ...one, daysLeft: Math.ceil((one.until - now) / 86400000) }));
}

/**
 * @param {{dataDir:string, claudeJson?:string, now?:()=>number}} deps claudeJson: Claude Code's own file, or none (a test copy)
 * @returns {{put:(limits:object)=>object|null, current:()=>object|null}}
 */
function createLimitsKeep({ dataDir, claudeJson = '', notesFile = '', now = Date.now }) {
  const file = path.join(dataDir, 'limits.json');
  let kept = null;
  try { kept = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { kept = null; }
  let cache = null;
  let lookedAt = -Infinity;

  // Claude Code's file is read at most once a minute: it changes only when Claude Code fetches again.
  function fromFile() {
    if (!claudeJson || now() - lookedAt < CACHE_LOOK_MS) return cache;
    lookedAt = now();
    try { cache = fromClaudeJson(JSON.parse(fs.readFileSync(claudeJson, 'utf8'))); } catch { cache = null; }
    return cache;
  }

  // When each window was said is stamped as it comes in: that is how old the bar's figure is.
  function put(limits) {
    const said = { windows: ((limits && limits.windows) || []).map((one) => ({ ...one, at: one.at || now() })) };
    kept = merged([kept, said], now());
    try { fs.mkdirSync(dataDir, { recursive: true }); fs.writeFileSync(file, JSON.stringify(kept)); } catch { /* shown for this run only */ }
    return current();
  }

  const current = () => {
    const known = merged([kept, fromFile()], now());
    const notes = notesFile ? notesOf(notesFile, now()) : [];
    return notes.length ? { ...(known || { windows: [] }), notes } : known;
  };
  return { put, current };
}

/**
 * The limits of each account apart (lib/accounts.js), spoken of as one: what is put or asked for is the one in use.
 * @param {{accounts:object, main:object, other:(id:string)=>object}} deps main: the first account's keep; other: makes another's
 */
function createLimitsByAccount({ accounts, main, other }) {
  let keeps = { main };
  function keepOf(id) {
    if (!keeps[id]) keeps = { ...keeps, [id]: other(id) };
    return keeps[id];
  }
  /** What is known of an account, without what was said while another was logged in there. */
  function of(id) {
    const known = keepOf(id).current();
    if (!known) return known;
    const windows = (known.windows || []).filter((one) => !(one.at < accounts.sinceOf(id)));
    return windows.length || known.notes ? { ...known, windows } : null;
  }
  // With more than one account the bar says which this is.
  function current() {
    const known = of(accounts.current());
    if (!accounts.many()) return known;
    const notes = (main.current() || {}).notes;
    return { windows: [], ...(known || {}), ...(notes ? { notes } : {}), account: accounts.numberOf(accounts.current()) };
  }
  return { put: (limits) => { keepOf(accounts.current()).put(limits); return current(); }, current, of };
}

module.exports = { notesOf, readLimits, fromClaudeJson, createLimitsKeep, createLimitsByAccount, WINDOWS };
