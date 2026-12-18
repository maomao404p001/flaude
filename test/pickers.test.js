const test = require('node:test');
const assert = require('node:assert/strict');
const { ownAnswer, menuCommands, modelAsked, limitHop } = require('../lib/pickers');

test('the limit of the model a tile runs: it goes on with opus; any other limit, or opus itself, is left as it is', () => {
  const said = "You've hit your Fable limit · resets Dec 22, 7pm (Asia/Taipei). Switch to another model, or manage usage credits at https://claude.ai/settings/usage, to continue.";
  const hop = limitHop(said, 'claude-fable-5-2');
  assert.equal(hop.model, 'opus');
  assert.match(hop.says, /Fable 的額度用完了（Dec 22, 7pm 恢復）.*opus.*\/model fable/);
  assert.equal(limitHop(said, 'claude-opus-5-5'), null, 'already elsewhere: the limit is not this tile\'s');
  assert.equal(limitHop("You've hit your Opus limit · resets 3am", 'claude-opus-5-5'), null, 'opus out: nowhere further to go');
  assert.equal(limitHop("You've hit your limit · resets 3am", 'claude-fable-5-2'), null, 'the whole subscription: another model does not help');
  assert.equal(limitHop('API Error: 500', 'claude-fable-5-2'), null);
});

// What each was seen to do in `claude -p --input-format stream-json` (claude 2.1.346, 2026-12-14): see docs/design.md.
test('pickers: a command that opens a picker in the terminal is answered here, in one line, with what to do instead', () => {
  const model = ownAnswer('/model', { model: 'claude-fable-5-2' });
  assert.match(model, /fable-5-2/, 'says what model the tile runs');
  assert.match(model, /\/model opus/, 'says how to switch');
  assert.equal(modelAsked('/model opus'), 'opus');
  assert.equal(modelAsked('  /model Sonnet  '), 'sonnet');
  assert.equal(modelAsked('/model claude-opus-5-5[1m]'), 'claude-opus-5-5[1m]');
  ['/model', '/model a b', '/model --x', '/model ;rm', '/models opus'].forEach((text) => assert.equal(modelAsked(text), '', text));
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
