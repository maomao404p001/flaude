/**
 * What a command printed: short output, and the output of one that failed, is read without a click.
 * Only long output of a command that went well stays folded.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const md = require('../public/md.js');

function loadView() {
  global.self = { FlaudeMd: md, FlaudeAsking: require('../public/asking.js'), FlaudeDiff: require('../public/diff.js'), FlaudeAgents: require('../public/agents.js'), FlaudeOffer: require('../public/offer.js'), FlaudeHtml: require('../public/htmlframe.js'), FlaudeTestBar: require('../public/testbar.js'), FlaudeToolOut: require('../public/toolout.js'), FlaudeLive: require('../public/live.js'), FlaudeStamp: require('../public/stamp.js') };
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
  assert.match(failed, /<pre class="to bad">Exit code 1\n[^]*<\/pre>$/);
  // Escaped, and its tag in the colours of HTML: nothing of it runs as markup.
  assert.equal(failed.split('<pre class="to bad">')[1].replace(/<\/?span[^>]*>/g, ''), 'Exit code 1\n&lt;b&gt;boom&lt;/b&gt;</pre>');
  assert.match(failed, /<span class="mtn">b<\/span>/);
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

test('a commit hash in plain output gets a colour of its own: different hashes differ, the same one again keeps its colour', () => {
  const { pieces } = require('../public/toolout.js').readOutput('d39e197 feat: a\n6f35667 feat: b\n1dcd265 feat: c\nd39e197 again; cafe facade 1234567');
  const marked = pieces.filter((piece) => piece.cls.startsWith('hsh '));
  assert.deepEqual(marked.map((piece) => piece.text), ['d39e197', '6f35667', '1dcd265', 'd39e197'], 'words of only letters or only digits are not hashes');
  assert.equal(new Set(marked.slice(0, 3).map((piece) => piece.cls)).size, 3);
  assert.equal(marked[3].cls, marked[0].cls);
  assert.equal(pieces.map((piece) => piece.text).join(''), 'd39e197 feat: a\n6f35667 feat: b\n1dcd265 feat: c\nd39e197 again; cafe facade 1234567', 'nothing is lost');
  // Pieces of a path or a uuid only look like hashes.
  const path = require('../public/toolout.js').readOutput('C:\\Temp\\claude\\5c3396c5eebf101e\\f3863f6d-71e7-4206-aa04-86e664ddd9c6\\tasks\\b.output and a1b2c3d4e5.js');
  assert.equal(path.pieces.filter((piece) => piece.cls.startsWith('hsh ')).length, 0);
});

test('a path is in its own colour and a file\'s opens when clicked; a web address and the full stop after a path are not part of it', () => {
  const { readOutput, htmlOf } = require('../public/toolout.js');
  const said = 'WebKit downloaded to C:\\Users\\jeffb\\AppData\\Local\\ms-playwright\\webkit-2405\nShell cwd was reset to C:\\Users\\jeffb\\code\\allbox.\nsee src/a.js and /c/Users/jeffb/code/allbox/src/exam.js, https://example.com/a/b.js';
  const { pieces } = readOutput(said);
  const paths = pieces.filter((piece) => piece.cls.startsWith('pth'));
  assert.deepEqual(paths.map((piece) => [piece.text, piece.cls]), [
    ['C:\\Users\\jeffb\\AppData\\Local\\ms-playwright\\webkit-2405', 'pth'],
    ['C:\\Users\\jeffb\\code\\allbox', 'pth'],
    ['/c/Users/jeffb/code/allbox/src/exam.js', 'pth fl'],
  ]);
  assert.equal(pieces.map((piece) => piece.text).join(''), said, 'nothing is lost');
  // Git Bash's way of writing it is asked of the file server with its drive.
  assert.match(htmlOf(pieces), /<span class="pth fl" data-path="C:\/Users\/jeffb\/code\/allbox\/src\/exam\.js" title="打開 [^"]+">/);
  // A line and a column after a file are not part of it; a path in an HTML attribute is the page's.
  const at = readOutput('at C:\\project\\src\\app.js:42:10\n<img src="/assets/icons/logo.png">').pieces;
  assert.deepEqual(at.filter((piece) => piece.cls.startsWith('pth')).map((piece) => [piece.text, piece.path]), [['C:\\project\\src\\app.js', 'C:\\project\\src\\app.js']]);
});

test('HTML as printed: the tag\'s name, its attributes and their values each in a colour; the text between is left as it is', () => {
  const { readOutput } = require('../public/toolout.js');
  const said = '59:    return `<fieldset class="q ask" id="q-${n}"><legend class="n">第 ${n} 題</legend></fieldset>`; and a < b > c';
  const { pieces } = readOutput(said);
  const of = (cls) => pieces.filter((piece) => piece.cls === cls).map((piece) => piece.text);
  assert.deepEqual(of('mtn'), ['fieldset', 'legend', 'legend', 'fieldset']);
  assert.deepEqual(of('mta'), ['class', 'id', 'class']);
  assert.deepEqual(of('mts'), ['"q ask"', '"q-${n}"', '"n"']);
  assert.equal(pieces.map((piece) => piece.text).join(''), said, 'nothing is lost');
});

test('a tool\'s name carries the colour of its kind: running, reading, changing, an agent, the web', () => {
  const { describe } = loadView();
  const kind = (name) => (/class="tn (k-[a-z]+)"/.exec(describe(tool({ name, result: 'x' })).html) || [])[1];
  assert.deepEqual(['Bash', 'PowerShell', 'Read', 'Grep', 'Glob', 'Write', 'Agent', 'WebFetch', 'mcp__flaude__Look'].map(kind),
    ['k-run', 'k-run', 'k-read', 'k-read', 'k-read', 'k-edit', 'k-agent', 'k-web', 'k-other']);
});
