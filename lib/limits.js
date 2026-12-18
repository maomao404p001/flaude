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
 * @param {{dataDir:string, claudeJson?:string, now?:()=>number}} deps claudeJson: Claude Code's own file, or none (a test copy)
 * @returns {{put:(limits:object)=>object|null, current:()=>object|null}}
 */
function createLimitsKeep({ dataDir, claudeJson = '', now = Date.now }) {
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

  const current = () => merged([kept, fromFile()], now());
  return { put, current };
}

module.exports = { readLimits, fromClaudeJson, createLimitsKeep, WINDOWS };
