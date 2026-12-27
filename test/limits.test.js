/**
 * The subscription's limits: kept across restarts and read from Claude Code's own file without spending a
 * turn (lib/limits.js), and drawn on the bar as two lines that fill (public/limitbar.js).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { readLimits, fromClaudeJson, createLimitsKeep } = require('../lib/limits');
const Bar = require('../public/limitbar.js');
const { tempDir } = require('./fixtures/tmp');

const HOUR = 3600000;
const NOW = new Date(2026, 11, 15, 14, 0).getTime();

test('limits: a refused turn marks the window that ran out', () => {
  const said = readLimits({ status: 'rejected', unifiedWindows: { five_hour: { utilization: 0.98, resetsAt: NOW / 1000 + 3600 }, seven_day: { utilization: 0.4, resetsAt: NOW / 1000 + 86400 } } });
  assert.deepEqual(said.windows.map((one) => [one.name, one.out]), [['five_hour', true], ['seven_day', false]]);
});

test('limits: Claude Code\'s own file is read for free; the newest of each window wins; a reset window is dropped', () => {
  const dir = tempDir('flaude-limits-');
  const claudeJson = path.join(dir, '.claude.json');
  fs.writeFileSync(claudeJson, JSON.stringify({ oauthAccount: { secret: 'never read' }, cachedUsageUtilization: { fetchedAtMs: NOW - 2 * HOUR,
    utilization: { five_hour: null, seven_day: { utilization: 13, resets_at: new Date(NOW + 2 * 24 * HOUR).toISOString() } } } }));
  assert.deepEqual(fromClaudeJson(JSON.parse(fs.readFileSync(claudeJson, 'utf8'))).windows.map((one) => [one.name, one.used]), [['seven_day', 13]]);
  let now = NOW;
  const keep = createLimitsKeep({ dataDir: dir, claudeJson, now: () => now });
  assert.deepEqual(keep.current().windows.map((one) => [one.name, one.used, one.at]), [['seven_day', 13, NOW - 2 * HOUR]]);
  // A turn says more, and newer.
  keep.put({ windows: [{ name: 'five_hour', used: 40, resetsAt: NOW + HOUR, out: false }, { name: 'seven_day', used: 15, resetsAt: NOW + 2 * 24 * HOUR, out: false }] });
  assert.deepEqual(keep.current().windows.map((one) => [one.name, one.used]), [['five_hour', 40], ['seven_day', 15]]);
  // Another server on the same folder (a restart) knows it before any turn; without his file, a test copy too.
  const again = createLimitsKeep({ dataDir: dir, now: () => now });
  assert.deepEqual(again.current().windows.map((one) => [one.name, one.used, one.at]), [['five_hour', 40, NOW], ['seven_day', 15, NOW]]);
  // The 5-hour window has reset: it is gone, the week stays.
  now = NOW + 2 * HOUR;
  assert.deepEqual(again.current().windows.map((one) => one.name), ['seven_day']);
  assert.ok(!fs.readFileSync(path.join(dir, 'limits.json'), 'utf8').includes('never read'));
});

test('limit bar: two lines that fill as used, with a tick where the clock is; ahead of it tints, near the end warns', () => {
  // Two hours into the 5-hour window (tick at 40%), a day into the week (tick at 1/7).
  const limits = { windows: [{ name: 'five_hour', used: 62, resetsAt: NOW + 3 * HOUR, at: NOW }, { name: 'seven_day', used: 10, resetsAt: NOW + 6 * 24 * HOUR, at: NOW }] };
  const [five, week] = Bar.linesOf(limits, NOW);
  assert.deepEqual([five.fill, Math.round(five.tick * 100), five.level], [0.62, 40, 'ahead']);
  assert.deepEqual([week.level, week.ahead], ['', false]);
  assert.equal(Bar.linesOf({ windows: [{ name: 'five_hour', used: 80, resetsAt: NOW + HOUR }] }, NOW)[0].level, 'yellow');
  assert.equal(Bar.linesOf({ windows: [{ name: 'five_hour', used: 93, resetsAt: NOW + HOUR }] }, NOW)[0].level, 'red');
  const tip = Bar.tipOf([five, week], NOW);
  assert.match(tip, /5 小時用了 62%，剩 38%，17:00 重算，用得比時間走得快/);
  assert.doesNotMatch(tip, /分鐘前/);
  // No figures on the bar itself: only lines.
  assert.doesNotMatch(Bar.blockHtml([five, week], NOW).replace(/<b>[^<]*<\/b>/g, '').replace(/<[^>]+>/g, ''), /\d/, 'the labels are hidden unless asked for');
});

test('limit bar: unknown is two empty lines, old figures say their age, a spent window counts down to its reset', () => {
  const unknown = Bar.linesOf(null, NOW);
  assert.deepEqual(unknown.map((one) => one.known), [false, false]);
  assert.equal((Bar.blockHtml(unknown, NOW).match(/class="lim /g) || []).length, 2, 'both lines are there');
  assert.match(Bar.tipOf(unknown, NOW), /還不知道/);
  const old = Bar.linesOf({ windows: [{ name: 'seven_day', used: 20, resetsAt: NOW + 24 * HOUR, at: NOW - 20 * 60000 }] }, NOW);
  assert.match(Bar.tipOf(old, NOW), /20 分鐘前的數字/);
  const out = Bar.linesOf({ windows: [{ name: 'five_hour', used: 100, out: true, resetsAt: NOW + 83 * 60000, at: NOW }] }, NOW);
  assert.deepEqual([out[0].level, out[0].fill], ['out', 1]);
  assert.match(Bar.blockHtml(out, NOW), /<span class="cd">1:23<\/span>/);
  assert.match(Bar.tipOf(out, NOW), /5 小時的額度用完了，15:23 恢復（還有 1:23）/);
  // The sheet also holds the other models that are out, until when.
  assert.match(Bar.sheetHtml(out, { codex: NOW + 30 * 60000 }, NOW), /codex<\/span><span>額度用完，14:30 恢復（還有 30 分）/);
});

test('limits: what the person keeps in mind comes with them while it lasts, with the days left; none when the file is not there', () => {
  const fs = require('fs');
  const path = require('path');
  const { notesOf, createLimitsKeep } = require('../lib/limits');
  const dir = tempDir('flaude-notes-');
  const file = path.join(dir, 'usage-notes.json');
  const now = Date.parse('2026-12-24T12:00:00+08:00');
  fs.writeFileSync(file, JSON.stringify([{ label: '2倍', note: '歲末 2 倍', until: '2027-01-03T23:59:00+08:00' }, { label: '舊的', until: '2026-12-01' }, { note: 'no label', until: '2027-06-01' }]));
  assert.deepEqual(notesOf(file, now).map((one) => [one.label, one.daysLeft]), [['2倍', 11]]);
  assert.deepEqual(notesOf(path.join(dir, 'none.json'), now), []);
  const keep = createLimitsKeep({ dataDir: dir, notesFile: file, now: () => now });
  assert.deepEqual(keep.current().notes.map((one) => one.label), ['2倍']);
  assert.equal(createLimitsKeep({ dataDir: dir, now: () => now }).current(), null);
});

test('limits bar: a note kept in mind is a badge with its days left, escaped', () => {
  const Bar = require('../public/limitbar.js');
  const now = Date.parse('2026-12-24T12:00:00+08:00');
  const html = Bar.blockHtml(Bar.linesOf(null, now), now, [{ label: '<2倍>', note: '歲末', daysLeft: 11 }]);
  assert.match(html, /⚡&lt;2倍&gt; 剩 11 天/);
  assert.doesNotMatch(Bar.blockHtml(Bar.linesOf(null, now), now, []), /lnote/);
});
