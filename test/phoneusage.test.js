/** 用量 on the phone (public/phoneusage.js): the two windows as the desk reads them, in words a glance takes in. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { usageHtml } = require('../public/phoneusage.js');

const NOW = new Date(2026, 11, 28, 14, 0).getTime();
const HOUR = 3600000;

test('nothing known yet: both lines are there, empty, and say when they will be known', () => {
  const html = usageHtml(null, {}, NOW);
  assert.equal((html.match(/class="urow/g) || []).length, 2);
  assert.match(html, /5 小時/);
  assert.match(html, /本週/);
  assert.match(html, /Claude 答完一次就會知道/);
});

test('each window: its figure, what is left and when it comes back; past 90% it turns red', () => {
  const limits = { windows: [{ name: 'five_hour', used: 42, resetsAt: NOW + 2 * HOUR, at: NOW }, { name: 'seven_day', used: 93, resetsAt: NOW + 50 * HOUR, at: NOW }] };
  const html = usageHtml(limits, {}, NOW);
  assert.match(html, /42%/);
  assert.match(html, /剩 58% · 16:00 重算/);
  assert.match(html, /class="urow red"/);
  assert.match(html, /data-fill="0\.420"/);
  assert.match(html, /剛剛的數字/);
});

test('a spent window says when it is back; another model that is out is listed; names are escaped', () => {
  const limits = { windows: [{ name: 'five_hour', used: 100, resetsAt: NOW + 30 * 60000, at: NOW - 20 * 60000 }] };
  const html = usageHtml(limits, { '<Codex>': NOW + HOUR }, NOW);
  assert.match(html, /用完了，14:30 恢復（還有 30 分）/);
  assert.match(html, /&lt;Codex&gt; 額度用完/);
  assert.match(html, /uage stale/);
});
