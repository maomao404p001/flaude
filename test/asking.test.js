const test = require('node:test');
const assert = require('node:assert/strict');
const { openAsk, askHtml, startState, askStep, modeName, nextMode, tokenAt, commandsFor, insertPick, diffHtml, heldHint, askHint, diffLines } = require('../public/asking.js');


const PERMIT = { id: 'i1', kind: 'ask', askId: 'r1', tool: 'Bash', form: 'permit', state: 'open', summary: 'Push', detail: 'git push <origin>', always: '' };
const EDIT = { id: 'i2', kind: 'ask', askId: 'r2', tool: 'Edit', form: 'permit', state: 'open', summary: 'a.js', detail: '',
  diff: { file: 'C:\\p\\a.js', del: 'one', add: 'one\n<two>' }, always: '之後改檔都不用問' };
const QUESTION = { id: 'i3', kind: 'ask', askId: 'r3', tool: 'AskUserQuestion', form: 'question', state: 'open',
  questions: [{ question: 'Which colour?', header: 'Colour', multi: false, options: [{ label: 'Red', description: 'Warm.' }, { label: 'Blue', description: '' }] },
    { question: 'Which sizes?', header: 'Size', multi: true, options: [{ label: 'S', description: '' }, { label: 'M', description: '' }, { label: 'L', description: '' }] }] };
const PLAN = { id: 'i4', kind: 'ask', askId: 'r4', tool: 'ExitPlanMode', form: 'plan', state: 'open', plan: '# Plan\n\n1. Edit <b.txt>' };
const key = (name, typed = '') => ({ key: name, typed });

test('asking: the one question still open is the last of them', () => {
  assert.equal(openAsk([PERMIT, { ...EDIT, state: 'allowed' }]).askId, 'r1');
  assert.equal(openAsk([PERMIT, EDIT]).askId, 'r2');
  assert.equal(openAsk([{ ...PERMIT, state: 'gone' }, { id: 't', kind: 'text', text: 'x' }]), null);
});

test('asking: a permission is one key: 1 or Enter allows, the last number or Esc refuses, words refuse with a reason', () => {
  const s = startState(PERMIT);
  assert.deepEqual(askStep(PERMIT, s, key('1')).send, { choice: 'allow' });
  assert.deepEqual(askStep(PERMIT, s, key('Enter')).send, { choice: 'allow' });
  assert.deepEqual(askStep(PERMIT, s, key('2')).send, { choice: 'deny' });
  assert.deepEqual(askStep(PERMIT, s, key('Escape')).send, { choice: 'deny' });
  assert.deepEqual(askStep(PERMIT, s, key('Enter', ' 先不要推 ')), { handled: true, state: s, send: { choice: 'deny', text: '先不要推' }, clear: true });
  assert.equal(askStep(PERMIT, s, key('1', '第')).handled, false, 'a digit in the middle of a sentence is a digit');
  assert.equal(askStep(PERMIT, s, key('a')).handled, false);
  assert.equal(askStep(PERMIT, s, key('3')).handled, false, 'there is no third choice here');
  // What Claude Code offers to remember is the choice in the middle.
  assert.deepEqual(askStep(EDIT, s, key('2')).send, { choice: 'always' });
  assert.deepEqual(askStep(EDIT, s, key('3')).send, { choice: 'deny' });
});

test('asking: a question is answered by number or in one\'s own words, one question at a time', () => {
  let s = startState(QUESTION);
  const first = askStep(QUESTION, s, key('2'));
  assert.deepEqual([first.send, first.state], [undefined, { at: 1, picks: [['Blue'], []] }]);
  s = first.state;
  // Several may be chosen: a number puts one in or takes it out, Enter is done.
  s = askStep(QUESTION, s, key('1')).state;
  s = askStep(QUESTION, s, key('3')).state;
  s = askStep(QUESTION, s, key('1')).state;
  assert.deepEqual(s.picks[1], ['L']);
  assert.deepEqual(askStep(QUESTION, s, key('Enter')).send, { choice: 'allow', answers: [['Blue'], ['L']] });
  assert.deepEqual(askStep(QUESTION, s, key('Enter', 'XL 也要')).send, { choice: 'allow', answers: [['Blue'], ['L', 'XL 也要']] });
  assert.equal(askStep(QUESTION, { at: 1, picks: [['Blue'], []] }, key('Enter')).send, undefined, 'nothing chosen is not an answer');
  const own = askStep(QUESTION, startState(QUESTION), key('Enter', '綠色'));
  assert.deepEqual([own.state.picks[0], own.clear, own.send], [['綠色'], true, undefined]);
  assert.deepEqual(askStep(QUESTION, s, key('Escape')).send, { choice: 'deny' });
  assert.equal(askStep(QUESTION, s, key('9')).handled, false);
});

test('asking: a plan is approved with Enter, sent back with words', () => {
  const s = startState(PLAN);
  assert.deepEqual(askStep(PLAN, s, key('Enter')).send, { choice: 'allow' });
  assert.deepEqual(askStep(PLAN, s, key('2')).send, { choice: 'deny' });
  assert.deepEqual(askStep(PLAN, s, key('Enter', '先寫測試')).send, { choice: 'deny', text: '先寫測試' });
});

test('asking: what is drawn is escaped, names its keys while open and what was said after', () => {
  const html = askHtml(PERMIT, startState(PERMIT));
  assert.match(html, /git push &lt;origin&gt;/);
  assert.match(html, /<kbd>1<\/kbd>\s*允許/);
  assert.match(html, /<kbd>2<\/kbd>\s*不允許/);
  assert.match(askHtml(EDIT, startState(EDIT)), /之後改檔都不用問/);
  assert.match(askHtml(EDIT, startState(EDIT)), /&lt;two&gt;/);
  const asked = askHtml(QUESTION, { at: 1, picks: [['Blue'], ['M']] });
  assert.match(asked, /Which sizes\?/);
  assert.match(asked, /class="on"[^>]*>.*M/);
  assert.match(asked, /可以選好幾個/);
  assert.match(askHtml(PLAN, startState(PLAN)), /Edit &lt;b\.txt&gt;/);
  const done = askHtml({ ...PERMIT, state: 'denied', said: '不允許：<先不要>' }, null);
  assert.match(done, /不允許：&lt;先不要&gt;/);
  assert.doesNotMatch(done, /<kbd>/);
  assert.match(askHtml({ ...PERMIT, state: 'gone' }, null), /沒有回答/);
});

test('asking: the permission modes have plain names and go round with one key', () => {
  assert.deepEqual(['auto', 'manual', 'acceptEdits', 'plan'].map(modeName), ['自動', '每次問', '改檔不問', '只規劃']);
  assert.deepEqual(['auto', 'manual', 'acceptEdits', 'plan', 'what'].map(nextMode), ['manual', 'acceptEdits', 'plan', 'auto', 'auto']);
});

test('asking: what is being typed at the caret: a command at the start of the line, a file after @', () => {
  assert.deepEqual(tokenAt('/com', 4), { kind: 'slash', query: 'com', from: 0, to: 4 });
  assert.deepEqual(tokenAt('/', 1), { kind: 'slash', query: '', from: 0, to: 1 });
  assert.equal(tokenAt('/compact now', 12), null, 'past the command name it is an argument');
  assert.equal(tokenAt('see /com', 8), null, 'a slash in the middle is a path or a fraction');
  assert.deepEqual(tokenAt('看 @lib/wo 這個', 9), { kind: 'file', query: 'lib/wo', from: 2, to: 9 });
  assert.deepEqual(tokenAt('@', 1), { kind: 'file', query: '', from: 0, to: 1 });
  assert.equal(tokenAt('mail a@b', 8), null, 'an @ inside a word is an address');
  assert.equal(tokenAt('plain', 5), null);
});

test('asking: the commands that fit, by name first; the pick goes into the line', () => {
  const commands = [{ name: 'compact', description: 'Free up context', hint: '' }, { name: 'context', description: 'Show usage', hint: '' },
    { name: 'usage', description: 'Plan limits and context', hint: '' }, { name: 'recompact', description: '', hint: '' }];
  assert.deepEqual(commandsFor(commands, 'co', 8).map((c) => c.name), ['compact', 'context', 'recompact', 'usage']);
  assert.deepEqual(commandsFor(commands, '', 2).map((c) => c.name), ['compact', 'context']);
  assert.deepEqual(commandsFor(commands, 'zz', 8), []);
  // Claude Code's own commands come before the skills of the same fit: /compact is wanted more often than a skill that begins the same.
  const mixed = [{ name: 'coding-standards', description: '', hint: '' }, { name: 'compact', description: '', hint: '', builtin: true }, { name: 'recompact', description: '', hint: '', builtin: true }];
  assert.deepEqual(commandsFor(mixed, 'co', 8).map((c) => c.name), ['compact', 'coding-standards', 'recompact']);
  assert.deepEqual(insertPick('/co', { kind: 'slash', from: 0, to: 3 }, 'compact'), { value: '/compact ', caret: 9 });
  assert.deepEqual(insertPick('看 @wo 這個', { kind: 'file', from: 2, to: 5 }, 'lib/workspace.js'), { value: '看 @lib/workspace.js  這個', caret: 20 });
  assert.deepEqual(insertPick('@li', { kind: 'file', from: 0, to: 3 }, 'lib/'), { value: '@lib/', caret: 5 }, 'a folder is gone into, not finished');
});

test('asking: a question about something too long to show whole says that all of it is what would be allowed', () => {
  const html = askHtml({ ...PERMIT, detail: 'echo start', cut: 70015 }, startState(PERMIT));
  assert.match(html, /class="cut"/);
  assert.match(html, /70015/);
  assert.doesNotMatch(askHtml(PERMIT, startState(PERMIT)), /class="cut"/);
  const many = diffHtml({ file: 'a.txt', del: '', add: Array.from({ length: 2500 }, (_, i) => `line ${i}`).join('\n') });
  assert.match(many, /還有 2460 行/);
});

test('asking: the empty line says how to answer the question that is open', () => {
  assert.match(askHint(PERMIT), /Enter 允許/);
  assert.match(askHint(PERMIT), /打字再 Enter/);
  assert.match(askHint(PLAN), /Enter 照這個做/);
  assert.match(askHint(QUESTION), /按數字選/);
});

test('asking: the last line break of a file is not a line of its own in a diff', () => {
  assert.deepEqual(diffLines({ del: 'one\ntwo\n', add: 'hello\n' }), { out: 2, into: 1 });
  assert.deepEqual(diffLines({ del: '', add: 'a\n\nb' }), { out: 0, into: 3 });
  assert.match(diffHtml({ file: 'b.txt', del: '', add: 'hello\n' }), /class="dr a">\+ hello</);
});

test('asking: an edit is shown as what goes out and what comes in', () => {
  const html = diffHtml({ file: 'C:\\p\\a.js', del: 'one\n<x>', add: 'one\ntwo\nthree' });
  assert.match(html, /a\.js/);
  assert.match(html, /class="dr c">  one<\/span>\n<span class="dr d">- &lt;x&gt;<\/span>\n<span class="dr a">\+ two</);
  assert.doesNotMatch(diffHtml({ file: 'n.js', del: '', add: 'new' }), /class="dr d"/);
});

test('asking: a tile on a conversation that is open in a terminal offers both ways on, never only watching', () => {
  const hint = heldHint();
  assert.match(hint, /Enter 接過來在這裡聊/);
  assert.match(hint, /Alt\+B 分一場出來/);
  assert.doesNotMatch(hint, /只能看/);
});
