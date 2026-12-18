/**
 * Is this command's output a test run, and how did it go? Recognised: node:test (TAP and spec), TAP, jest,
 * vitest, pytest, go test and cargo test, by their own summary lines. The counts are the runner's; the cells
 * (one per test, in order) only when its per-test lines add up to them. Anything else is not a run (null),
 * and is shown as it was printed.
 */
const MAX_CELLS = 200;
const MAX_FAILURES = 3;
const NAME_MAX = 120;

const n = (v) => Number(v) || 0;
const msOf = (value, unit) => Math.round(n(value) * (unit === 'ms' ? 1 : 1000));
const name = (text) => String(text).trim().slice(0, NAME_MAX);

/** Counts written as "3 passed, 1 failed" or "1 failed | 3 passed": the number before each word. */
function countsIn(text) {
  const out = {};
  String(text).replace(/(\d+) (\w+)/g, (all, count, word) => { out[word.toLowerCase()] = n(count); return all; });
  return out;
}

/** The result: totals, the cells when they fit, the first failures by name. */
function made(runner, { passed, failed, skipped, ms, cells, failures }) {
  const total = passed + failed + skipped;
  const fits = cells.length === total && total <= MAX_CELLS;
  return { runner, passed, failed, skipped, total, ms, cells: fits ? cells : '', failures: failures.slice(0, MAX_FAILURES).map(name) };
}

/** Per-test lines: each pattern gives a status letter (p, f, s) and a name. */
function linesOf(text, read) {
  const found = text.split('\n').map(read).filter(Boolean);
  return { cells: found.map((one) => one.s).join(''), failures: found.filter((one) => one.s === 'f').map((one) => one.name) };
}

function nodeTest(text) {
  // The summary begins at "# tests"; output cut down to the pass and fail lines (| grep "# pass\|# fail") is a run too.
  const total = /^[#ℹ] tests (\d+)\s*$/m.exec(text)
    || (/^[#ℹ] fail \d+\s*$/m.test(text) ? /^[#ℹ] pass \d+\s*$/m.exec(text) : null);
  if (!total) return null;
  const field = (key) => { const hit = new RegExp(`^[#ℹ] ${key} ([\\d.]+)\\s*$`, 'm').exec(text); return hit ? n(hit[1]) : 0; };
  // Only what comes before the summary: spec repeats the failures after it.
  const before = text.slice(0, total.index);
  const per = linesOf(before, (line) => {
    const tap = /^\s*(not )?ok \d+ - (.*?)(?: # (SKIP|TODO)\b.*)?$/.exec(line);
    if (tap) return { s: tap[3] ? 's' : tap[1] ? 'f' : 'p', name: tap[2] };
    const spec = /^\s*([✔✖﹣]) (.+?) \([\d.]+ms\)/.exec(line);
    return spec ? { s: { '✔': 'p', '✖': 'f', '﹣': 's' }[spec[1]], name: spec[2] } : null;
  });
  return made('node:test', { passed: field('pass'), failed: field('fail') + field('cancelled'), skipped: field('skipped') + field('todo'),
    ms: Math.round(field('duration_ms')), ...per });
}

function tap(text) {
  if (!/^TAP version \d+|^1\.\.\d+\s*$/m.test(text)) return null;
  const per = linesOf(text, (line) => {
    const hit = /^(not )?ok \d+(?: - (.*?))?(?: # (SKIP|TODO)\b.*)?$/.exec(line);
    return hit ? { s: hit[3] ? 's' : hit[1] ? 'f' : 'p', name: hit[2] || '' } : null;
  });
  if (!per.cells) return null;
  const count = (s) => per.cells.split('').filter((c) => c === s).length;
  return made('TAP', { passed: count('p'), failed: count('f'), skipped: count('s'), ms: 0, ...per });
}

function jest(text) {
  const tests = /^Tests:\s+(.+)$/m.exec(text);
  if (!tests) return null;
  const c = countsIn(tests[1]);
  const time = /^Time:\s+([\d.]+)\s*(ms|s)\b/m.exec(text);
  const per = linesOf(text, (line) => {
    const hit = /^\s+([✓√✕×○]) (?:skipped |todo )?(.+?)(?: \(\d+ ms\))?$/.exec(line);
    return hit ? { s: { '✓': 'p', '√': 'p', '✕': 'f', '×': 'f', '○': 's' }[hit[1]], name: hit[2] } : null;
  });
  return made('jest', { passed: c.passed || 0, failed: c.failed || 0, skipped: (c.skipped || 0) + (c.todo || 0), ms: time ? msOf(time[1], time[2]) : 0, ...per });
}

function vitest(text) {
  const tests = /^\s*Tests\s+(.+?)\s+\(\d+\)\s*$/m.exec(text);
  if (!tests) return null;
  const c = countsIn(tests[1]);
  const time = /^\s*Duration\s+([\d.]+)(ms|s)\b/m.exec(text);
  const per = linesOf(text, (line) => {
    const hit = /^\s{3,}([✓×↓]) (.+?)(?: \d+ms)?$/.exec(line);
    return hit ? { s: { '✓': 'p', '×': 'f', '↓': 's' }[hit[1]], name: hit[2] } : null;
  });
  return made('vitest', { passed: c.passed || 0, failed: c.failed || 0, skipped: (c.skipped || 0) + (c.todo || 0), ms: time ? msOf(time[1], time[2]) : 0, ...per });
}

function pytest(text) {
  const sum = /^=*\s*((?:\d+ (?:passed|failed|skipped|errors?|xfailed|xpassed|deselected|warnings?)(?:, )?)+) in ([\d.]+)s\b/m.exec(text);
  if (!sum) return null;
  const c = countsIn(sum[1]);
  const verbose = linesOf(text, (line) => {
    const hit = /^(\S+::\S+) (PASSED|FAILED|SKIPPED|ERROR|XFAIL|XPASS)\b/.exec(line);
    return hit ? { s: { PASSED: 'p', XPASS: 'p', FAILED: 'f', ERROR: 'f', SKIPPED: 's', XFAIL: 's' }[hit[2]], name: hit[1] } : null;
  });
  // The progress dots: after the file's name, or alone with -q; both end in a percentage.
  const dots = text.split('\n').map((line) => /^(?:\S+\.py )?([.FsExX]+)\s+\[\s*\d+%\]\s*$/.exec(line)).filter(Boolean).map((hit) => hit[1]).join('')
    .replace(/[.X]/g, 'p').replace(/[FE]/g, 'f').replace(/[sx]/g, 's');
  const failures = verbose.failures.length ? verbose.failures : text.split('\n').map((line) => /^FAILED (\S+)/.exec(line)).filter(Boolean).map((hit) => hit[1]);
  return made('pytest', { passed: (c.passed || 0) + (c.xpassed || 0), failed: (c.failed || 0) + (c.error || 0) + (c.errors || 0),
    skipped: (c.skipped || 0) + (c.xfailed || 0), ms: msOf(sum[2], 's'), cells: verbose.cells || dots, failures });
}

function goTest(text) {
  const packages = text.split('\n').map((line) => /^(ok|FAIL)\s+\S+\s+([\d.]+)s\b/.exec(line)).filter(Boolean);
  if (!packages.length) return null;
  const per = linesOf(text, (line) => {
    const hit = /^\s*--- (PASS|FAIL|SKIP): (\S+) \(/.exec(line);
    return hit ? { s: { PASS: 'p', FAIL: 'f', SKIP: 's' }[hit[1]], name: hit[2] } : null;
  });
  const ms = packages.reduce((sum, hit) => sum + msOf(hit[2], 's'), 0);
  // Without -v there are no per-test lines: each package is one cell.
  const cells = per.cells || packages.map((hit) => (hit[1] === 'ok' ? 'p' : 'f')).join('');
  const count = (s) => cells.split('').filter((c) => c === s).length;
  return made('go test', { passed: count('p'), failed: count('f'), skipped: count('s'), ms, cells, failures: per.failures });
}

function cargo(text) {
  const results = text.split('\n').map((line) => /^test result: \w+\. (\d+) passed; (\d+) failed; (\d+) ignored;.*finished in ([\d.]+)s/.exec(line)).filter(Boolean);
  if (!results.length) return null;
  const sum = (k) => results.reduce((total, hit) => total + n(hit[k]), 0);
  const per = linesOf(text, (line) => {
    const hit = /^test (\S+) \.\.\. (ok|FAILED|ignored)$/.exec(line.trimEnd());
    return hit ? { s: { ok: 'p', FAILED: 'f', ignored: 's' }[hit[2]], name: hit[1] } : null;
  });
  return made('cargo test', { passed: sum(1), failed: sum(2), skipped: sum(3), ms: results.reduce((total, hit) => total + msOf(hit[4], 's'), 0), ...per });
}

const READERS = [nodeTest, jest, vitest, pytest, cargo, goTest, tap];

/** @returns {null|{runner:string, passed:number, failed:number, skipped:number, total:number, ms:number, cells:string, failures:string[]}} */
function readRun(output) {
  const text = String(output || '').replace(/\r\n/g, '\n');
  if (!text.trim()) return null;
  for (const read of READERS) {
    const run = read(text);
    if (run && run.total > 0) return run;
  }
  return null;
}

module.exports = { readRun, MAX_CELLS };
