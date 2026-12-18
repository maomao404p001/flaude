/** What Claude Code guesses the person says next: kept while the conversation waits for them, gone once they speak. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { interpretRow } = require('../lib/rows');
const { claudeArgs, knowsHints } = require('../lib/claude');
const { createConversation } = require('../lib/conversation');

// As claude 2.1.347 wrote it (2026-12-15), about 1.3 s after the result of the second turn and later ones.
const ROW = { type: 'prompt_suggestion', suggestion: '好，說明怎麼移除', uuid: '48bcb928-9f44-47f3-86ff-1b0362261c69', session_id: 's' };
const ID = '48bcb928-9f44-47f3-86ff-1b0362261c69';

function setup() {
  const procs = [];
  const conv = createConversation({
    spawnClaude: (opts) => { const proc = { opts, send: () => {}, interrupt: () => {}, close: () => {} }; procs.push(proc); return proc; },
    emit: () => {}, store: { load: () => ({}), save: () => {} }, others: { ask: () => {}, snapshot: () => ({}), names: () => [], clear: () => {} },
    saveBaton: () => 'b', relayAt: 250000, homeDir: 'C:\\home' });
  const row = (one) => procs[procs.length - 1].opts.onRow(one);
  const hint = () => conv.snapshot().state.hint;
  const round = (text) => { conv.submit({ text }); row({ type: 'system', subtype: 'init', session_id: ID }); row({ type: 'result', is_error: false, result: 'ok' }); };
  return { conv, row, hint, round };
}

test('hint: the row becomes one line of plain text; an empty or very long one is none', () => {
  assert.deepEqual(interpretRow(ROW), [{ op: 'hint', text: '好，說明怎麼移除' }]);
  assert.deepEqual(interpretRow({ ...ROW, suggestion: ' a\n b ' }), [{ op: 'hint', text: 'a b' }]);
  [undefined, '', '  ', 7, 'x'.repeat(301)].forEach((suggestion) => assert.deepEqual(interpretRow({ ...ROW, suggestion }), []));
});

test('hint: there while the conversation waits, gone as soon as the person says something, and not taken in the middle of a round', () => {
  const t = setup();
  assert.equal(t.hint(), '');
  t.round('嗨');
  t.row(ROW);
  assert.equal(t.hint(), '好，說明怎麼移除');
  t.conv.submit({ text: '別的' });
  assert.equal(t.hint(), '');
  t.row(ROW);
  assert.equal(t.hint(), '', 'a late one is about the round before');
  t.row({ type: 'result', is_error: false, result: 'ok' });
  assert.equal(t.hint(), '');
});

test('hint: another conversation put on the tile does not keep it', () => {
  const t = setup();
  t.round('嗨');
  t.row(ROW);
  t.conv.setCwd('C:\\other');
  assert.equal(t.hint(), '');
});

test('hint: asked for only of a Claude Code that knows the flag; an older one would not start with it', () => {
  assert.equal(knowsHints('  --prompt-suggestions [value]   Turn on prompt suggestions.'), true);
  assert.equal(knowsHints('  --resume [value]'), false);
  assert.equal(claudeArgs({ sessionId: ID }).includes('--prompt-suggestions'), false);
  const args = claudeArgs({ sessionId: ID, hints: true });
  assert.deepEqual(args.slice(args.indexOf('--prompt-suggestions'), args.indexOf('--prompt-suggestions') + 2), ['--prompt-suggestions', 'true']);
  assert.ok(claudeArgs({ sessionId: ID, hints: true, lean: true }).includes('--prompt-suggestions'));
});
