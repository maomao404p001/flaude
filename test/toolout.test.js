/**
 * What a command printed: short output, and the output of one that failed, is read without a click.
 * Only long output of a command that went well stays folded.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const md = require('../public/md.js');

function loadView() {
  global.self = { FlaudeMd: md, FlaudeAsking: require('../public/asking.js'), FlaudeDiff: require('../public/diff.js'), FlaudeAgents: require('../public/agents.js'), FlaudeOffer: require('../public/offer.js'), FlaudeHtml: require('../public/htmlframe.js'), FlaudeTestBar: require('../public/testbar.js'), FlaudeToolOut: require('../public/toolout.js'), FlaudeLive: require('../public/live.js') };
  delete require.cache[require.resolve('../public/view.js')];
  require('../public/view.js');
  const view = global.self.FlaudeView;
  delete global.self;
  return view;
}

const tool = (extra) => ({ id: 't1', kind: 'tool', name: 'Bash', summary: 'npm test', detail: 'npm test', ...extra });
const lines = (n) => Array.from({ length: n }, (_, i) => `line ${i + 1}`).join('\n');

test('a command\'s short output stands under its line; long output that went well stays folded', () => {
  const { describe } = loadView();
  const short = describe(tool({ result: '3 passed\n0 failed' })).html;
  assert.match(short, /<\/details><pre class="to">3 passed\n0 failed<\/pre>$/);
  assert.equal(short.split('3 passed').length, 2, 'said once, not again inside the fold');
  const long = describe(tool({ result: lines(40) })).html;
  assert.equal(long.includes('<pre class="to'), false);
  assert.match(long, /<details class="tool">.*<pre class="tr">line 1\n/s);
  assert.equal(describe(tool({})).html.includes('<pre class="to'), false, 'still running: nothing to show');
  assert.equal(describe(tool({ result: '' })).html.includes('<pre class="to'), false);
  // Reading a file is not a command: what it read stays behind the click.
  assert.equal(describe(tool({ name: 'Read', result: 'a\nb' })).html.includes('<pre class="to'), false);
  assert.match(describe(tool({ name: 'PowerShell', result: 'ok' })).html, /<pre class="to">ok<\/pre>$/);
});

test('output of anything that failed is shown: all of it when short, its end when long, the whole behind the click', () => {
  const { describe } = loadView();
  const failed = describe(tool({ isError: true, result: 'Exit code 1\n<b>boom</b>' })).html;
  assert.match(failed, /<pre class="to bad">Exit code 1\n&lt;b&gt;boom&lt;\/b&gt;<\/pre>$/);
  const long = describe(tool({ isError: true, result: lines(40) })).html;
  assert.match(long, /<pre class="to bad"><span class="more">前面還有 28 行，點上面那行看全部<\/span>\nline 29\n[^]*line 40<\/pre>$/);
  assert.match(long, /<pre class="tr bad">line 1\nline 2\n/, 'the whole of it is inside the fold');
  assert.match(describe(tool({ name: 'Read', isError: true, result: 'File does not exist.' })).html, /<pre class="to bad">File does not exist\.<\/pre>$/);
  // A very long single line is cut, not spread over the page.
  const wide = describe(tool({ isError: true, result: 'x'.repeat(5000) })).html;
  assert.ok(wide.split('<pre class="to bad">')[1].length < 1400);
  // What the person said no to themselves is not told back to them.
  const refused = describe(tool({ isError: true, result: "The user doesn't want to proceed with this tool use. The tool use was rejected (eg. if it was a file edit, the new_string was NOT written to the file)." })).html;
  assert.equal(refused.includes('<pre class="to'), false);
  // What a hook refused keeps its own way of saying so.
  const hooked = describe(tool({ isError: true, hook: true, result: 'PreToolUse:Bash hook error: 不行' })).html;
  assert.equal(hooked.includes('<pre class="to'), false);
  assert.match(hooked, /被 hook 擋下/);
});

test('an edit that failed says why under its line, even when the change itself is folded', () => {
  const { describe } = loadView();
  const diff = { file: 'C:/x/a.js', old: lines(30), new: lines(31) };
  const html = describe({ id: 't2', kind: 'tool', name: 'Edit', diff, isError: true, result: 'String to replace not found in file.' }).html;
  assert.match(html, /<\/details><pre class="to bad">String to replace not found in file\.<\/pre>$/);
  assert.equal(describe({ id: 't3', kind: 'tool', name: 'Edit', diff, result: 'The file has been updated.' }).html.includes('<pre class="to'), false);
});

test('a command that went well and printed those very words is shown like any other', () => {
  const { describe } = loadView();
  assert.match(describe(tool({ result: "The user doesn't want to proceed with this tool use" })).html, /<pre class="to">The user doesn/);
});
