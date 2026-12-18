const test = require('node:test');
const assert = require('node:assert/strict');
const { ownAnswer, menuCommands } = require('../lib/pickers');

// What each was seen to do in `claude -p --input-format stream-json` (claude 2.1.346, 2026-12-14): see docs/design.md.
test('pickers: a command that opens a picker in the terminal is answered here, in one line, with what to do instead', () => {
  const model = ownAnswer('/model', { model: 'claude-fable-5-2' });
  assert.match(model, /fable-5-2/, 'says what model the tile runs');
  assert.match(model, /不切換模型/);
  assert.match(ownAnswer('/model opus', { model: 'claude-fable-5-2' }), /不切換模型/, 'nor with a name after it: Flaude never switches');
  assert.match(ownAnswer('/model', { model: '' }), /第一句/, 'before claude has said which model, it says when it will show');
  assert.match(ownAnswer('/permissions', {}), /Shift\+Tab/);
  assert.match(ownAnswer('/resume', {}), /Alt\+U/);
  assert.match(ownAnswer('/help', {}), /Alt\+\//);
  assert.match(ownAnswer('/rewind', {}), /Alt\+B/);
  assert.match(ownAnswer('/clear', {}), /Alt\+Enter/);
  assert.match(ownAnswer('/clear', { chat: true }), /Alt\+Enter/, 'in a chat too');
  assert.equal(ownAnswer('/help', { chat: true }), null, 'the rest of a chat goes to claude as typed');
  assert.match(ownAnswer('/memory', {}), /CLAUDE\.md/);
  assert.match(ownAnswer('  /theme  ', {}), /Alt\+T/);
});

test('pickers: everything else goes to Claude Code as typed, which answers what works there and says plainly what does not', () => {
  ['/config', '/context', '/usage', '/compact', '/agents', '/mcp', '/effort low', '/hooks', 'model', 'what /model does', '/models', '/model\nsecond line']
    .forEach((text) => assert.equal(ownAnswer(text, { model: 'x' }), null, text));
});

test('pickers: a listed command that cannot work in this mode is not offered in the / menu', () => {
  const listed = [{ name: 'compact' }, { name: 'fast' }, { name: 'model' }, { name: 'context' }];
  assert.deepEqual(menuCommands(listed).map((one) => one.name), ['compact', 'model', 'context']);
});
