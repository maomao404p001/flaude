const test = require('node:test');
const assert = require('node:assert/strict');
const { changedLines, languageOf, isMarkdown, describe, themeOf, forwards, hexOf } = require('../public/filetext.js');

test('filetext: a change on disk is the lines between what stayed the same at the start and at the end', () => {
  assert.deepEqual(changedLines('a\nb\nc\n', 'a\nB\nB2\nc\n'), { from: 2, toBefore: 2, toAfter: 3 });
  assert.deepEqual(changedLines('a\nb\n', 'a\nb\nc\n'), { from: 3, toBefore: 2, toAfter: 3 }, 'a line added at the end');
  assert.deepEqual(changedLines('a\nb\nc\n', 'a\nc\n'), { from: 2, toBefore: 2, toAfter: 1 }, 'a line taken out');
  assert.equal(changedLines('same\n', 'same\n'), null);
});

test('filetext: the language comes from what Monaco itself says it knows, by extension or by name', () => {
  const known = [{ id: 'javascript', extensions: ['.js', '.cjs'] }, { id: 'markdown', extensions: ['.md'] }, { id: 'dockerfile', filenames: ['Dockerfile'] }];
  assert.equal(languageOf('C:\\code\\a.CJS', known), 'javascript');
  assert.equal(languageOf('/x/Dockerfile', known), 'dockerfile');
  assert.equal(languageOf('C:\\notes.weird', known), 'plaintext');
  assert.equal(isMarkdown('C:\\README.md'), true);
  assert.equal(isMarkdown('C:\\a.mdx'), true);
  assert.equal(isMarkdown('C:\\a.js'), false);
});

test('filetext: what is not text says what it is, never its bytes', () => {
  assert.equal(describe({ kind: 'binary', size: 3072 }), '二進位檔（3 KB），不是文字，這裡不開');
  assert.equal(describe({ kind: 'large', size: 3.5 * 1024 * 1024 }), '這個檔案 3.5 MB，超過 2 MB 的文字檔不在這裡開');
  assert.equal(describe({ kind: 'missing' }), '檔案不在了');
  assert.equal(describe({ kind: 'folder' }), '這是資料夾，不是檔案');
});

test('filetext: the editor\'s colours are Flaude\'s palette, light or dark', () => {
  const vars = { bg: '#1a1b26', fg: '#c0caf5', dim: '#565f89', faint: '#3b4261', accent: '#7aa2f7', green: '#9ece6a', yellow: '#e0af68', red: '#f7768e', line: '#292e42', soft: '#24283b', mid: '#a9b1d6', tc: '#bb9af7' };
  const theme = themeOf(vars, true);
  assert.equal(theme.base, 'vs-dark');
  assert.equal(theme.colors['editor.background'], '#1a1b26');
  assert.equal(theme.colors['editor.foreground'], '#c0caf5');
  assert.ok(theme.rules.some((rule) => rule.token === 'string' && rule.foreground === '9ece6a'));
  assert.equal(themeOf(vars, false).base, 'vs');
  assert.equal(hexOf('rgb(26, 27, 38)'), '#1a1b26');
  assert.equal(hexOf('#ABC'), '#aabbcc');
});

test('filetext: inside the editor every Alt key is Flaude\'s, and Ctrl+S saves; the rest is the editor\'s', () => {
  assert.equal(forwards({ altKey: true, code: 'ArrowUp' }), 'flaude', 'Alt+Up moves the focus, not the line');
  assert.equal(forwards({ altKey: true, ctrlKey: true, code: 'KeyQ' }), '', 'AltGr (Ctrl+Alt) types characters');
  assert.equal(forwards({ ctrlKey: true, code: 'KeyS' }), 'save');
  assert.equal(forwards({ ctrlKey: true, shiftKey: true, code: 'KeyV' }), 'flip');
  assert.equal(forwards({ code: 'KeyS' }), '');
});

test('a question asked under a file names the file, the lines picked, and quotes the part', () => {
  const { askOf } = require('../public/filetext.js');
  const file = 'C:\\code\\allbox\\docs\\focus.md';
  assert.deepEqual(askOf({ file, picked: null, question: ' 這份還準嗎 ' }), { text: `關於 ${file}：這份還準嗎` });
  const lines = askOf({ file, picked: { text: '1/24 之後', from: 12, to: 18 }, question: '改成月底' });
  assert.deepEqual(lines, { text: `關於 ${file}（第 12–18 行）：改成月底`, quote: '1/24 之後' });
  assert.equal(askOf({ file, picked: { text: 'x', from: 3, to: 3 }, question: 'a' }).text, `關於 ${file}（第 3 行）：a`);
  // Picked in the rendering: no lines are known; the part alone is a question too.
  assert.deepEqual(askOf({ file, picked: { text: '書籤', from: 0, to: 0 }, question: '' }), { text: `關於 ${file}（引用的那段）：這段`, quote: '書籤' });
  assert.equal(askOf({ file, picked: null, question: '  ' }), null, 'nothing asked, nothing sent');
});

test('a question under a file goes to the conversation that opened it, never to another one when that one is closed', () => {
  const { askTargetOf } = require('../public/filetext.js');
  const open = new Set(['a', 'b']);
  const isConv = (one) => open.has(one);
  const order = ['a', 'f', 'b'];
  assert.equal(askTargetOf({ id: 'f', from: 'b', order, isConv }), 'b');
  assert.equal(askTargetOf({ id: 'f', from: 'gone', order, isConv }), '', 'its own is closed: none');
  assert.equal(askTargetOf({ id: 'f', from: '', order, isConv }), 'a', 'none recorded: the nearest before it');
  assert.equal(askTargetOf({ id: 'f', from: '', order: ['f', 'b'], isConv }), 'b', 'none before: the first there is');
  assert.equal(askTargetOf({ id: 'f', from: '', order: ['f'], isConv }), '');
});

test('the ask line says which tile gets the question, and that a work tile will act on it', () => {
  const { askWordsOf } = require('../public/filetext.js');
  assert.match(askWordsOf({ name: 'allbox', chat: false }), /Enter 交給「allbox」做事：它會照著動手改$/);
  assert.match(askWordsOf({ name: '閒聊', chat: true }), /Enter 交給「閒聊」聊天$/);
  assert.match(askWordsOf(null), /這裡沒有對話格可以交給$/);
  assert.match(askWordsOf({ name: 'a', chat: true }, '1/24  之後'), /^問選起來的那段：1\/24 之後…/);
  assert.doesNotMatch(askWordsOf({ name: 'a', chat: false }), /送去對話/);
});
