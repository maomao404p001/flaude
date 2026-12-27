/**
 * A tool that is running looks alive (a sweep in the tile's colour, its seconds counting); when it is done it
 * settles into a tick or a red mark, with how long it took.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const live = require('../public/live.js');

function loadView() {
  global.self = { FlaudeMd: require('../public/md.js'), FlaudeAsking: require('../public/asking.js'), FlaudeDiff: require('../public/diff.js'), FlaudeAgents: require('../public/agents.js'),
    FlaudeOffer: require('../public/offer.js'), FlaudeHtml: require('../public/htmlframe.js'), FlaudeTestBar: require('../public/testbar.js'), FlaudeToolOut: require('../public/toolout.js'), FlaudeLive: live, FlaudeStamp: require('../public/stamp.js') };
  delete require.cache[require.resolve('../public/view.js')];
  require('../public/view.js');
  const view = global.self.FlaudeView;
  delete global.self;
  return view;
}

const at = Date.parse('2026-12-14T10:00:00Z');
const tool = (extra) => ({ id: `i${at.toString(36)}-4`, kind: 'tool', name: 'Bash', summary: 'npm test', detail: 'npm test', ...extra });

test('live: seconds read as a person says them; an item\'s id says when it was written', () => {
  assert.equal(live.elapsedText(400), '');
  assert.equal(live.elapsedText(4200), '4 秒');
  assert.equal(live.elapsedText(75000), '1 分 15 秒');
  assert.equal(live.tookText(800), '');
  assert.equal(live.tookText(3240), '3.2 秒');
  assert.equal(live.tookText(42000), '42 秒');
  assert.equal(live.madeAt({ id: `i${at.toString(36)}-4` }), at);
  assert.equal(live.madeAt({ id: 'x' }), 0);
});

test('live: a running tool line carries a sweep and its start; a finished one a tick, or a red mark, and how long', () => {
  const { describe } = loadView();
  const running = describe(tool({}));
  assert.match(running.className, /\brunning\b/);
  assert.match(running.html, new RegExp(`<span class="tlive"><i></i></span><span class="tsec" data-from="${at}"></span>`));
  assert.doesNotMatch(running.html, /class="tk/);
  const done = describe(tool({ result: 'ok', took: 3240 }));
  assert.doesNotMatch(done.className, /running/);
  assert.match(done.html, /<span class="tk ok"><i><\/i><\/span><span class="took">3\.2 秒<\/span><\/summary>/);
  assert.match(describe(tool({ result: 'no', isError: true, took: 200 })).html, /<span class="tk bad"><i><\/i><\/span><\/summary>/);
  assert.doesNotMatch(describe(tool({ result: 'x', hook: true, isError: true })).className, /running/);
});

test('live: the person\'s own ! command still says Esc stops it, beside the sweep', () => {
  const { describe } = loadView();
  assert.match(describe(tool({ own: true })).html, /<span class="tlive">.*跑著，Esc 停/);
});

test('an edit\'s counts have a class of their own: the today sheet\'s card is .dc, and its box and border landed on them', () => {
  const { describe } = loadView();
  const html = describe(tool({ name: 'Edit', result: 'ok', diff: { file: 'a.js', del: 'a', add: 'b' } })).html;
  assert.match(html, /<span class="ecount"><b class="plus">\+1<\/b> <b class="minus">-1<\/b><\/span><span class="dstat"/);
  assert.doesNotMatch(html, /class="dc"/);
});

test('a test bar plays its fill (and a red-to-green wash) when its line settles, not by how old the line is', () => {
  const { describe } = loadView();
  const html = describe(tool({ id: 'i1-1', result: 'ok', run: { passed: 2, failed: 0, skipped: 0, total: 2, ms: 9, cells: 'pp', failures: [], before: { passed: 1, failed: 1 } } })).html;
  assert.match(html, /<div class="trun ok greened"><span class="tbar">/, 'no fresh class from the id: a run longer than a few seconds still plays');
});
