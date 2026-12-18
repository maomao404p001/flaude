/**
 * The running server's side of updating itself (the steps are lib/update.js). It asks now and then whether main
 * has moved; the bar shows a quiet mark when it has; when nothing is at work and nothing is typed and unsent, a
 * clean copy fetches, checks and swaps, and the server ends with RESTART_CODE so the supervisor (lib/supervise.js)
 * starts the new one. What happened is kept in <data>/update.json, so the next server can say it once.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const steps = require('./update');
const { trace } = require('./updatetrace');

const RESTART_CODE = 75;
const EVERY_MS = 3 * 60 * 60 * 1000;
const FIRST_MS = 30 * 1000;
const TICK_MS = 60 * 1000;
const STATE = 'update.json';
// What a development copy says when asked to update: in a person's words; the reason (a branch, a commit) goes on hover.
const DEV_WORDS = '這份是開發中的版本，不會自己更新';

/**
 * @param {object} deps
 * @param {string} deps.root the folder this Flaude runs from  @param {string} deps.dataDir  @param {string} deps.url where main is
 * @param {boolean} deps.supervised whether something starts the server again when it ends (lib/supervise.js)
 * @param {(type:string, data:object)=>void} deps.emit  @param {()=>{quiet:boolean, why:string}} deps.idle
 * @param {()=>void} deps.restart ends this server for the new version
 * @param {object} [deps.steps] lib/update.js, replaced in tests  @param {object} [deps.times] {everyMs, firstMs, tickMs}
 */
function createUpdater({ root, dataDir, url, supervised, emit, idle, restart, steps: given = steps, times = {}, tmp = os.tmpdir() }) {
  const file = path.join(dataDir, STATE);
  const read = () => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return {}; } };
  const write = (state) => { try { fs.mkdirSync(dataDir, { recursive: true }); fs.writeFileSync(file, JSON.stringify(state)); } catch { /* said on the bar only */ } };
  let install = { kind: 'unknown', clean: false, current: '', reason: '' };
  let latest = '';
  let available = false;
  let applying = false;
  let trouble = '';
  let kept = read();
  let news = null;
  let failed = null;

  // What the server before this one left: a swap this one is the result of, or a new version that was put back.
  function arrive(current) {
    if (kept.phase === 'swapped' && kept.to && kept.to === current) {
      news = { date: kept.date || '', subjects: Array.isArray(kept.subjects) ? kept.subjects : [] };
      kept = { ...kept, phase: 'arrived' };
      write(kept);
    } else if (kept.phase === 'arrived') {
      news = { date: kept.date || '', subjects: Array.isArray(kept.subjects) ? kept.subjects : [] };
    } else if (kept.phase === 'failed') {
      failed = { to: kept.to || '', why: kept.why || '' };
    }
  }

  const canApply = () => install.clean && supervised;
  function view() {
    return { available, applying, canApply: canApply(), why: canApply() ? '' : install.reason || (supervised ? '' : '這樣啟動的不能自己重開'),
      news, failed: failed ? { why: failed.why } : null, trouble };
  }
  const tell = () => emit('update', view());

  async function look() {
    install = await given.installOf({ root, url }).catch(() => install);
    // A development copy is not asked about main at all: its own history says nothing about what was published
    // (main is published from another branch), so a mark there would be shown for nothing.
    if (!install.clean) { available = false; tell(); return; }
    const found = await given.latestOf({ url });
    if (!found) return;
    latest = found;
    const has = install.current === found || (install.kind === 'git' && install.current && await given.hasCommit({ root, sha: found }));
    if (!has && !available) trace(`look: main is at ${found.slice(0, 7)}, newer`);
    available = !has;
    tell();
  }

  async function apply() {
    if (applying || !available || !canApply()) return false;
    applying = true;
    trouble = '';
    tell();
    try {
      const side = given.sideOf(root, install.kind, tmp);
      const ready = await given.prepare({ root, kind: install.kind, url, from: install.current, side });
      const done = await given.swap({ root, kind: install.kind, from: install.current, ready });
      kept = { phase: 'swapped', ...done, date: ready.date, subjects: ready.subjects, at: Date.now() };
      write(kept);
      trace(`apply: swapped to ${String(done.to).slice(0, 7)}, restarting`);
      emit('update', { ...view(), restarting: true });
      restart();
      return true;
    } catch (err) {
      trace(`apply: failed: ${String(err.message || err).slice(0, 120)}`);
      applying = false;
      // This version is not tried again by itself; pressing the mark still can.
      failed = { to: latest, why: String(err.message || err).slice(0, 200) };
      trouble = '新版沒裝成，還在用原來的版本';
      tell();
      return false;
    }
  }

  // By itself only when nothing is at work, nothing typed is waiting, and this version has not already failed.
  function tick() {
    if (!available || !canApply() || applying || (failed && failed.to === latest)) return;
    if (idle().quiet) apply();
  }

  /** The bar's mark, Alt+R, `flaude update`. @returns {Promise<{status:number, json:object}>} */
  async function now(body) {
    if (!canApply()) return { status: 409, json: { error: DEV_WORDS, why: view().why } };
    if (!available) await look().catch(() => undefined);
    if (!available) return { status: 200, json: { ok: true, already: true } };
    const quiet = idle();
    if (!quiet.quiet && body.force !== true) return { status: 409, json: { busy: true, error: `${quiet.why}：做完會自己換，或再按一次現在就換` } };
    failed = null;
    const started = await apply();
    return started ? { status: 200, json: { ok: true } } : { status: 500, json: { error: trouble || '新版沒裝成' } };
  }

  /** The once-only line has been shown; a put-back version is not mentioned again either. */
  function seen() {
    news = null;
    failed = failed && failed.to ? { ...failed, why: '' } : null;
    if (kept.phase === 'arrived' || kept.phase === 'failed') { kept = { ...kept, phase: 'shown' }; write(kept); }
    tell();
  }

  const timers = [];
  function start() {
    given.installOf({ root, url }).then((found) => { install = found; arrive(found.current); tell(); }, () => undefined);
    const first = setTimeout(() => look().catch(() => undefined), times.firstMs === undefined ? FIRST_MS : times.firstMs);
    const again = setInterval(() => look().catch(() => undefined), times.everyMs || EVERY_MS);
    const ticking = setInterval(tick, times.tickMs || TICK_MS);
    [first, again, ticking].forEach((one) => { one.unref(); timers.push(one); });
  }

  return { start, look, tick, now, seen, view, close: () => timers.forEach((one) => clearInterval(one)) };
}

module.exports = { createUpdater, RESTART_CODE, STATE, DEV_WORDS };
