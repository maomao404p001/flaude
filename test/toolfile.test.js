/**
 * A tool line on a file (Read, Write, Edit, NotebookEdit) keeps the file's whole path, however long, and its
 * name on the line opens the file in a tile like a file link in an answer does (public/client.js).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { interpretRow, fileOf } = require('../lib/rows');
const md = require('../public/md.js');

function loadView() {
  global.self = { FlaudeMd: md, FlaudeAsking: require('../public/asking.js'), FlaudeDiff: require('../public/diff.js'), FlaudeAgents: require('../public/agents.js'), FlaudeOffer: require('../public/offer.js'), FlaudeHtml: require('../public/htmlframe.js'), FlaudeTestBar: require('../public/testbar.js'), FlaudeToolOut: require('../public/toolout.js'), FlaudeLive: require('../public/live.js'), FlaudeStamp: require('../public/stamp.js') };
  delete require.cache[require.resolve('../public/view.js')];
  require('../public/view.js');
  const view = global.self.FlaudeView;
  delete global.self;
  return view;
}

const LONG = `C:\\code\\webshop\\${'deep\\'.repeat(30)}cart.js`;

test('tool file: the path a tool works on is kept whole; a relative or missing one is not', () => {
  assert.equal(fileOf('Read', { file_path: LONG }), LONG);
  assert.equal(fileOf('NotebookEdit', { notebook_path: '/home/a/n.ipynb' }), '/home/a/n.ipynb');
  assert.equal(fileOf('Read', { file_path: 'cart.js' }), '');
  assert.equal(fileOf('Bash', { command: 'ls' }), '');
  const row = { type: 'assistant', message: { id: 'm1', content: [{ type: 'tool_use', id: 't1', name: 'Read', input: { file_path: LONG } }] } };
  const op = interpretRow(row).find((one) => one.op === 'tool');
  assert.equal(op.file, LONG);
  assert.ok(op.summary.length < LONG.length, 'the summary is still clipped');
});

test('tool file: the line shows the file as a link that opens it, escaped', () => {
  const view = loadView();
  const html = view.describe({ id: 't1', kind: 'tool', name: 'Read', summary: 'x', detail: '{}', file: 'C:\\a"b\\cart.js' }).html;
  assert.match(html, /<span class="ts fl" data-path="C:\\a&quot;b\\cart\.js"[^>]*>/);
  assert.doesNotMatch(view.describe({ id: 't2', kind: 'tool', name: 'Bash', summary: 'ls', detail: 'ls' }).html, /data-path/);
});
