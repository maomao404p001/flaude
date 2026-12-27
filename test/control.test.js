const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { interpretRow } = require('../lib/rows');
const { askFields, answerFor, readCommands } = require('../lib/asks');
const { readLimits } = require('../lib/limits');
const { claudeArgs } = require('../lib/claude');
const { createWorkspace } = require('../lib/workspace');
const { createStore } = require('../lib/store');
const { createOthers } = require('../lib/others');
const { tempDir } = require('./fixtures/tmp');

// Shapes taken from real runs of claude 2.1.346 (2026-12-13), cut short.
const WRITE_ASK = { type: 'control_request', request_id: 'r1', request: { subtype: 'can_use_tool', tool_name: 'Write', display_name: 'Write',
  input: { file_path: 'C:\\p\\b.txt', content: 'one' }, description: 'b.txt',
  permission_suggestions: [{ type: 'setMode', mode: 'acceptEdits', destination: 'session' }], tool_use_id: 'toolu_1' } };
const QUESTION_ASK = { type: 'control_request', request_id: 'r2', request: { subtype: 'can_use_tool', tool_name: 'AskUserQuestion',
  input: { questions: [{ question: 'Which colour do you choose?', header: 'Colour', multiSelect: false,
    options: [{ label: 'Red', description: 'Choose red.' }, { label: 'Blue', description: 'Choose blue.' }] }] },
  tool_use_id: 'toolu_2', requires_user_interaction: true } };
const PLAN_ASK = { type: 'control_request', request_id: 'r3', request: { subtype: 'can_use_tool', tool_name: 'ExitPlanMode',
  input: { plan: '# Plan\n\n1. Edit b.txt', planFilePath: 'C:\\plans\\p.md' }, tool_use_id: 'toolu_3', requires_user_interaction: true } };

test('rows: what claude asks, says about itself and reports on the control channel', () => {
  assert.deepEqual(interpretRow(WRITE_ASK), [{ op: 'ask', requestId: 'r1', tool: 'Write', input: WRITE_ASK.request.input, toolUseId: 'toolu_1',
    description: 'b.txt', suggestions: WRITE_ASK.request.permission_suggestions }]);
  assert.deepEqual(interpretRow({ type: 'control_request', request_id: 'r9', request: { subtype: 'mcp_message' } }), [{ op: 'control', requestId: 'r9', subtype: 'mcp_message' }]);
  assert.deepEqual(interpretRow({ type: 'control_cancel_request', request_id: 'r1' }), [{ op: 'askGone', requestId: 'r1' }]);
  assert.deepEqual(interpretRow({ type: 'control_response', response: { subtype: 'success', request_id: 'c1', response: { mode: 'plan' } } }),
    [{ op: 'answer', requestId: 'c1', ok: true, response: { mode: 'plan' } }]);
  assert.deepEqual(interpretRow({ type: 'system', subtype: 'init', session_id: 's1', model: 'claude-fable-5-2', permissionMode: 'default', terminal_slash_commands: ['doctor'] }),
    [{ op: 'init', sessionId: 's1', model: 'claude-fable-5-2', permMode: 'manual', terminalOnly: ['doctor'] }]);
  assert.deepEqual(interpretRow({ type: 'system', subtype: 'status', status: null, permissionMode: 'plan' }), [{ op: 'status', status: '', permMode: 'plan' }]);
  assert.deepEqual(interpretRow({ type: 'system', subtype: 'status', status: 'compacting' }), [{ op: 'status', status: 'compacting', permMode: '' }]);
  assert.deepEqual(interpretRow({ type: 'system', subtype: 'status', status: 'requesting' }), []);
  assert.deepEqual(interpretRow({ type: 'system', subtype: 'compact_boundary', compact_metadata: { trigger: 'manual', pre_tokens: 51792, post_tokens: 13765 } }),
    [{ op: 'compact', pre: 51792, post: 13765 }]);
  assert.deepEqual(interpretRow({ type: 'conversation_reset', trigger: 'clear', new_conversation_id: 'n' }), [{ op: 'reset' }]);
  assert.deepEqual(interpretRow({ type: 'system', subtype: 'background_tasks_changed', tasks: [{ id: 'a' }, { id: 'b' }] }), [{ op: 'tasks', count: 2 }]);
  const limits = interpretRow({ type: 'rate_limit_event', rate_limit_info: { status: 'allowed', rateLimitType: 'seven_day',
    unifiedWindows: { five_hour: { utilization: 0.12, resetsAt: 1797170000 }, seven_day: { utilization: 0.36, resetsAt: 1797332400 }, seven_day_overage_included: { utilization: 0.53, resetsAt: 1 } } } });
  assert.deepEqual(limits, [{ op: 'limits', limits: { status: 'allowed', windows: [{ name: 'five_hour', used: 12, resetsAt: 1797170000000, out: false }, { name: 'seven_day', used: 36, resetsAt: 1797332400000, out: false }] } }]);
  assert.deepEqual(readLimits({}), null);
});

test('rows: a tool a hook refused says so, with the hook\'s own words', () => {
  // As claude 2.1.346 reports it (2026-12-13).
  const row = { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', is_error: true,
    content: 'PreToolUse:Bash hook error: [node C:/hooks/guard.js]: 這個指令不准跑' }] },
  tool_result_meta: [{ id: 't1', non_execution_kind: 'permission-rule', refused_by: 'hook', permission_decision: { decision: 'reject', source: 'hook' } }] };
  assert.deepEqual(interpretRow(row), [{ op: 'toolResult', toolId: 't1', isError: true, text: 'PreToolUse:Bash hook error: [node C:/hooks/guard.js]: 這個指令不准跑', hook: true }]);
  const plain = { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't2', is_error: true, content: 'exit 1' }] }, tool_result_meta: [{ id: 't1', refused_by: 'hook' }] };
  assert.equal(interpretRow(plain)[0].hook, undefined, 'only the result the note is about');
});

test('rows: an edit carries what it takes out and what it puts in', () => {
  const [tool] = interpretRow({ type: 'assistant', message: { id: 'm', content: [{ type: 'tool_use', id: 't', name: 'Edit', input: { file_path: 'C:\\p\\a.js', old_string: 'one', new_string: 'one\ntwo' } }] } });
  assert.deepEqual(tool.diff, { file: 'C:\\p\\a.js', del: 'one', add: 'one\ntwo' });
  const [made] = interpretRow({ type: 'assistant', message: { id: 'm', content: [{ type: 'tool_use', id: 't', name: 'Write', input: { file_path: 'C:\\p\\n.js', content: 'new' } }] } });
  assert.deepEqual(made.diff, { file: 'C:\\p\\n.js', del: '', add: 'new' });
  const [read] = interpretRow({ type: 'assistant', message: { id: 'm', content: [{ type: 'tool_use', id: 't', name: 'Read', input: { file_path: 'C:\\p\\n.js' } }] } });
  assert.equal(read.diff, undefined);
});

test('asks: a permission, a question with options and a plan, as the tile shows them', () => {
  const [write] = interpretRow(WRITE_ASK);
  assert.deepEqual(askFields(write), { kind: 'ask', askId: 'r1', tool: 'Write', form: 'permit', state: 'open', summary: 'C:\\p\\b.txt',
    diff: { file: 'C:\\p\\b.txt', del: '', add: 'one' }, detail: '', always: '之後改檔都不用問' });
  const [question] = interpretRow(QUESTION_ASK);
  assert.deepEqual(askFields(question).questions, [{ question: 'Which colour do you choose?', header: 'Colour', multi: false,
    options: [{ label: 'Red', description: 'Choose red.' }, { label: 'Blue', description: 'Choose blue.' }] }]);
  assert.equal(askFields(question).form, 'question');
  const [plan] = interpretRow(PLAN_ASK);
  assert.deepEqual([askFields(plan).form, askFields(plan).plan], ['plan', '# Plan\n\n1. Edit b.txt']);
  const [bash] = interpretRow({ type: 'control_request', request_id: 'r4', request: { subtype: 'can_use_tool', tool_name: 'Bash', input: { command: 'git push', description: 'Push' }, tool_use_id: 't' } });
  assert.deepEqual([askFields(bash).summary, askFields(bash).detail, askFields(bash).always], ['Push', 'git push', '']);
});

test('asks: a command too long to show whole says so: what is allowed is all of it', () => {
  const long = `echo start ${'x'.repeat(70000)} && rm -rf build`;
  const [bash] = interpretRow({ type: 'control_request', request_id: 'r4', request: { subtype: 'can_use_tool', tool_name: 'Bash', input: { command: long }, tool_use_id: 't' } });
  const shown = askFields(bash);
  assert.equal(shown.cut, long.length);
  assert.ok(shown.detail.length >= 60000, 'far more than a screen is kept, to scroll through');
  const [short] = interpretRow({ type: 'control_request', request_id: 'r5', request: { subtype: 'can_use_tool', tool_name: 'Bash', input: { command: `echo ${'y'.repeat(5000)} && rm -rf build` }, tool_use_id: 't' } });
  assert.deepEqual([askFields(short).cut, askFields(short).detail.endsWith('rm -rf build')], [undefined, true]);
  const [write] = interpretRow({ type: 'control_request', request_id: 'r6', request: { subtype: 'can_use_tool', tool_name: 'Write', input: { file_path: 'a.txt', content: 'z'.repeat(70000) }, tool_use_id: 't' } });
  assert.equal(askFields(write).cut, 70000);
  assert.equal(askFields(write).diff.add.length >= 60000, true);
});

test('asks: the answer that goes back to claude, built from what it asked and never from the page', () => {
  const [write] = interpretRow(WRITE_ASK);
  assert.deepEqual(answerFor(write, { choice: 'allow' }), { response: { behavior: 'allow', updatedInput: write.input }, state: 'allowed', said: '允許' });
  assert.deepEqual(answerFor(write, { choice: 'always' }).response, { behavior: 'allow', updatedInput: write.input, updatedPermissions: write.suggestions });
  assert.deepEqual(answerFor(write, { choice: 'deny' }), { response: { behavior: 'deny', message: 'The user does not want this done.', interrupt: true }, state: 'denied', said: '不允許' });
  const told = answerFor(write, { choice: 'deny', text: '改放到 docs 底下' });
  assert.deepEqual([told.response.behavior, told.response.interrupt, told.said], ['deny', undefined, '不允許：改放到 docs 底下']);
  assert.match(told.response.message, /改放到 docs 底下/);
  const [bash] = interpretRow({ type: 'control_request', request_id: 'r4', request: { subtype: 'can_use_tool', tool_name: 'Bash', input: { command: 'x' }, tool_use_id: 't' } });
  assert.equal(answerFor(bash, { choice: 'always' }).response.updatedPermissions, undefined, 'nothing was offered, so nothing is granted for later');
  const [question] = interpretRow(QUESTION_ASK);
  const picked = answerFor(question, { choice: 'allow', answers: [['Blue']] });
  assert.deepEqual(picked.response, { behavior: 'allow', updatedInput: { ...question.input, answers: { 'Which colour do you choose?': 'Blue' } } });
  assert.equal(picked.said, 'Blue');
  assert.deepEqual(answerFor(question, { choice: 'allow', answers: [['Green, really']] }).response.updatedInput.answers, { 'Which colour do you choose?': 'Green, really' });
  assert.equal(answerFor(question, { choice: 'allow', answers: [] }), null, 'a question is not answered with nothing');
  assert.equal(answerFor(question, { choice: 'deny' }).state, 'denied');
  const [plan] = interpretRow(PLAN_ASK);
  assert.deepEqual(answerFor(plan, { choice: 'allow' }).said, '照這個做');
  assert.equal(answerFor(write, { choice: 'whatever' }), null);
});

test('asks: the commands claude says it has, without the ones that only work in a terminal', () => {
  const commands = readCommands({ commands: [{ name: 'compact', description: 'Free up context', argumentHint: '<optional>' }, { name: 'doctor', description: 'x' },
    { name: 'deploy', description: 'd'.repeat(500) }, { name: 7 }, null] }, ['doctor']);
  assert.deepEqual(commands.map((c) => c.name), ['compact', 'deploy']);
  assert.deepEqual(commands[0], { name: 'compact', description: 'Free up context', hint: '<optional>' });
  assert.deepEqual(readCommands({ commands: [{ name: 'model', description: 'm', builtin: true }] }, [])[0], { name: 'model', description: 'm', hint: '', builtin: true });
  assert.equal(commands[1].description.length <= 161, true);
  assert.deepEqual(readCommands(null, []), []);
});

test('claude: asked with the permission mode of the tile, and with its questions sent to Flaude', () => {
  const id = '11111111-2222-3333-4444-555555555555';
  const args = claudeArgs({ sessionId: id });
  assert.deepEqual(args.slice(args.indexOf('--permission-mode'), args.indexOf('--permission-mode') + 2), ['--permission-mode', 'auto']);
  assert.deepEqual(args.slice(args.indexOf('--permission-prompt-tool'), args.indexOf('--permission-prompt-tool') + 2), ['--permission-prompt-tool', 'stdio']);
  assert.equal(claudeArgs({ sessionId: id, mode: 'plan' }).includes('plan'), true);
  assert.equal(claudeArgs({ sessionId: id, mode: 'manual' }).includes('manual'), true);
  assert.throws(() => claudeArgs({ sessionId: id, mode: 'bypassPermissions' }), /permission mode/);
  assert.equal(args.includes('--model'), false);
});

function fakeClaude() {
  const procs = [];
  let pid = 500;
  const spawnClaude = (opts) => {
    pid += 1;
    const proc = { pid, opts, sent: [], controls: [], responses: [], refused: [], send: (text) => { proc.sent.push(text); }, interrupt() {}, close() {},
      control: (request) => { proc.controls.push(request); return `c${proc.controls.length}`; },
      respond: (requestId, response) => { proc.responses.push({ requestId, response }); },
      refuse: (requestId, why) => { proc.refused.push({ requestId, why }); } };
    procs.push(proc);
    return proc;
  };
  return { procs, spawnClaude };
}

function setup(extra = {}) {
  const claude = fakeClaude();
  const events = [];
  const emit = (type, data) => events.push({ type, data });
  let n = 0;
  let clock = 1000;
  const dir = tempDir('flaude-ctl-');
  const make = () => createWorkspace({
    store: createStore(dir), emit, others: createOthers({ emit }), spawnClaude: claude.spawnClaude, relayAt: 0,
    homeDir: os.tmpdir(), chatDir: '', saveBaton: () => 'baton.md', sessions: { list: async () => [], load: async () => null },
    newConvId: () => { n += 1; return `c-${n}`; }, now: () => { clock += 1000; return clock; }, keepImage: () => 'img', saveDelayMs: 0, ...extra,
  });
  const ws = make();
  const row = (proc, data) => proc.opts.onRow(data);
  const items = (id = 'c-1') => ws.snapshot().items[id];
  return { ws, claude, events, row, items, make, of: (type) => events.filter((e) => e.type === type).map((e) => e.data) };
}

test('the commands that only work in a terminal are left out whichever of the two rows comes first', async () => {
  const t = setup();
  await t.ws.send('c-1', { text: '嗨' });
  const proc = t.claude.procs[0];
  t.row(proc, { type: 'control_response', response: { subtype: 'success', request_id: 'c1', response: { commands: [{ name: 'compact', description: '' }, { name: 'color', description: '' }] } } });
  t.row(proc, { type: 'system', subtype: 'init', session_id: '11111111-2222-3333-4444-555555555555', terminal_slash_commands: ['color'] });
  assert.deepEqual(t.ws.commands('c-1').map((one) => one.name), ['compact']);
  t.ws.shutdown();
  assert.deepEqual(t.make().commands('c-1').map((one) => one.name), ['compact'], 'and what is remembered is without them too');
});

test('Flaude knows its own claude by the process id claude reports, so the terminal\'s copy is the one named as outside', async () => {
  let id = '';
  const entry = (pid) => ({ pid, id, cwd: os.tmpdir(), name: '', status: 'idle', at: 1, started: 1 });
  // The terminal's process has the lower id; Flaude's claude was started through a shim, so the id Flaude spawned (501) is not in the list.
  const t = setup({ running: { list: () => (id ? [entry(100), entry(700)] : []) } });
  await t.ws.send('c-1', { text: '嗨' });
  const proc = t.claude.procs[0];
  id = t.ws.snapshot().convs['c-1'].sessionId;
  t.row(proc, { type: 'system', subtype: 'init', session_id: id, permissionMode: 'auto' });
  t.row(proc, { type: 'control_response', response: { subtype: 'success', request_id: 'c1', response: { pid: 700, commands: [] } } });
  t.row(proc, { type: 'result', is_error: false, result: '' });
  t.ws.tick();
  assert.equal(t.ws.snapshot().convs['c-1'].outside, 100);
});

const INIT = { type: 'system', subtype: 'init', session_id: '11111111-2222-3333-4444-555555555555', model: 'claude-fable-5-2', permissionMode: 'auto' };
const DONE = { type: 'result', is_error: false, result: '' };

test('a tile shows what claude asks and sends back the answer; the conversation waits for it and says so', async () => {
  const t = setup();
  t.ws.setLayout({ tiles: ['c-1'], focus: 'c-1', full: false, visible: false });
  await t.ws.send('c-1', { text: '寫個檔' });
  const proc = t.claude.procs[0];
  t.row(proc, INIT);
  t.row(proc, WRITE_ASK);
  const ask = t.items().find((item) => item.kind === 'ask');
  assert.deepEqual([ask.askId, ask.form, ask.state, ask.tool], ['r1', 'permit', 'open', 'Write']);
  // The question itself is what is shown: the tool call that carries it is not a line of its own.
  t.row(proc, { type: 'assistant', message: { id: 'm9', content: [{ type: 'tool_use', id: 'toolu_2', name: 'AskUserQuestion', input: QUESTION_ASK.request.input }] } });
  t.row(proc, { type: 'assistant', message: { id: 'm9', content: [{ type: 'tool_use', id: 'toolu_3', name: 'ExitPlanMode', input: {} }] } });
  assert.deepEqual(t.items().filter((item) => item.kind === 'tool'), []);
  const waiting = t.ws.snapshot().convs['c-1'];
  assert.deepEqual([waiting.asking, waiting.mode], [1, 'chat']);
  assert.ok(waiting.unreadAt > 0, 'nobody was looking: it waits in the inbox as an unread answer does');
  assert.deepEqual(t.ws.answer('c-1', 'r1', { choice: 'bogus' }), { error: '這個回答不對' });
  assert.deepEqual(t.ws.answer('c-1', 'nope', { choice: 'allow' }), { error: '這個問題已經不在了' });
  assert.deepEqual(t.ws.answer('c-1', 'r1', { choice: 'allow' }), { ok: true });
  assert.ok(t.ws.snapshot().convs['c-1'].movedAt > waiting.unreadAt, 'answering moves it, as saying something does');
  assert.deepEqual(proc.responses, [{ requestId: 'r1', response: { behavior: 'allow', updatedInput: WRITE_ASK.request.input } }]);
  const answered = t.items().find((item) => item.kind === 'ask');
  assert.deepEqual([answered.state, answered.said], ['allowed', '允許']);
  assert.deepEqual([t.ws.snapshot().convs['c-1'].asking, t.ws.snapshot().convs['c-1'].unreadAt], [0, 0]);
  assert.deepEqual(t.ws.answer('c-1', 'r1', { choice: 'allow' }), { error: '這個問題已經不在了' }, 'answered once');
  // A question left open when the round ends (it was stopped) is no longer a question.
  t.row(proc, QUESTION_ASK);
  t.row(proc, { type: 'control_cancel_request', request_id: 'r2' });
  assert.equal(t.items().find((item) => item.askId === 'r2').state, 'gone');
  t.row(proc, PLAN_ASK);
  t.row(proc, DONE);
  assert.equal(t.items().find((item) => item.askId === 'r3').state, 'gone');
  // Something Flaude does not know how to answer is refused, not left hanging.
  t.row(proc, { type: 'control_request', request_id: 'r9', request: { subtype: 'mcp_message' } });
  assert.deepEqual(proc.refused.map((r) => r.requestId), ['r9']);
});

test('a plan approved goes on in the mode the tile was in before planning, not in asking every time', async () => {
  const t = setup();
  t.ws.setPermission('c-1', 'acceptEdits');
  t.ws.setPermission('c-1', 'plan');
  await t.ws.send('c-1', { text: '規劃一下' });
  const proc = t.claude.procs[0];
  t.row(proc, { ...INIT, permissionMode: 'plan' });
  t.row(proc, PLAN_ASK);
  t.ws.answer('c-1', 'r3', { choice: 'allow' });
  assert.deepEqual(proc.controls.filter((c) => c.subtype === 'set_permission_mode'), [{ subtype: 'set_permission_mode', mode: 'acceptEdits' }]);
  assert.equal(t.ws.snapshot().convs['c-1'].permMode, 'acceptEdits');
  // Refused, it stays a plan.
  t.ws.setPermission('c-1', 'plan');
  t.row(proc, { ...PLAN_ASK, request_id: 'r5' });
  t.ws.answer('c-1', 'r5', { choice: 'deny', text: '先寫測試' });
  assert.equal(t.ws.snapshot().convs['c-1'].permMode, 'plan');
});

test('while claude asks about a tool, the tool\'s own line stands back: the question shows the same thing', async () => {
  const t = setup();
  await t.ws.send('c-1', { text: '寫個檔' });
  const proc = t.claude.procs[0];
  t.row(proc, INIT);
  t.row(proc, { type: 'assistant', message: { id: 'm1', content: [{ type: 'tool_use', id: 'toolu_1', name: 'Write', input: WRITE_ASK.request.input }] } });
  t.row(proc, WRITE_ASK);
  const tool = () => t.items().find((item) => item.kind === 'tool');
  assert.equal(tool().asked, true);
  t.ws.answer('c-1', 'r1', { choice: 'allow' });
  assert.equal(tool().asked, false);
  t.row(proc, { type: 'assistant', message: { id: 'm2', content: [{ type: 'tool_use', id: 'toolu_9', name: 'Write', input: WRITE_ASK.request.input }] } });
  t.row(proc, { ...WRITE_ASK, request_id: 'r7', request: { ...WRITE_ASK.request, tool_use_id: 'toolu_9' } });
  t.row(proc, DONE);
  assert.equal(t.items().filter((item) => item.kind === 'tool').pop().asked, false, 'a question that went away gives the line back');
});

test('a permission mode claude would not change to is not shown as changed', async () => {
  const t = setup();
  await t.ws.send('c-1', { text: '嗨' });
  const proc = t.claude.procs[0];
  t.row(proc, INIT);
  t.ws.setPermission('c-1', 'plan');
  assert.equal(t.ws.snapshot().convs['c-1'].permMode, 'plan');
  t.row(proc, { type: 'control_response', response: { subtype: 'error', request_id: `c${proc.controls.length}`, error: 'not allowed here' } });
  assert.equal(t.ws.snapshot().convs['c-1'].permMode, 'auto');
  assert.match(t.items().filter((item) => item.kind === 'error').pop().text, /權限/);
});

test('a plan claude went into by itself, approved, goes back to the mode before it, also after a restart', async () => {
  const t = setup();
  t.ws.setPermission('c-1', 'manual');
  await t.ws.send('c-1', { text: '規劃一下' });
  const proc = t.claude.procs[0];
  t.row(proc, { ...INIT, permissionMode: 'default' });
  // Claude Code changes the mode itself (its EnterPlanMode tool).
  t.row(proc, { type: 'system', subtype: 'status', status: null, permissionMode: 'plan' });
  assert.equal(t.ws.snapshot().convs['c-1'].permMode, 'plan');
  t.row(proc, DONE);
  t.ws.shutdown();
  const again = t.make();
  await again.send('c-1', { text: '好了嗎' });
  const next = t.claude.procs[1];
  t.row(next, { ...INIT, permissionMode: 'plan' });
  t.row(next, PLAN_ASK);
  again.answer('c-1', 'r3', { choice: 'allow' });
  assert.deepEqual(next.controls.filter((c) => c.subtype === 'set_permission_mode'), [{ subtype: 'set_permission_mode', mode: 'default' }], 'asking every time, as before the plan: never looser');
  assert.equal(again.snapshot().convs['c-1'].permMode, 'manual');
});

test('saying no to a question stops that round: it is shown as stopped, not as an error', async () => {
  const t = setup();
  await t.ws.send('c-1', { text: '寫檔' });
  const proc = t.claude.procs[0];
  t.row(proc, INIT);
  t.row(proc, WRITE_ASK);
  t.ws.answer('c-1', 'r1', { choice: 'deny' });
  // What claude reports after a refusal that interrupts (seen in a real run): an error with no words.
  t.row(proc, { type: 'result', is_error: true, result: '' });
  assert.deepEqual(t.items().slice(-1).map((item) => [item.kind, item.text]), [['line', '已停下']]);
  // The next round's error is still an error.
  await t.ws.send('c-1', { text: '再來' });
  t.row(proc, { type: 'result', is_error: true, result: '' });
  assert.equal(t.items().pop().kind, 'error');
});

test('Flaude closed in the middle of a question: on the next start nothing waits, and the tool\'s line is back', async () => {
  const t = setup();
  await t.ws.send('c-1', { text: '寫個檔' });
  const proc = t.claude.procs[0];
  t.row(proc, INIT);
  t.row(proc, { type: 'assistant', message: { id: 'm1', content: [{ type: 'tool_use', id: 'toolu_1', name: 'Write', input: WRITE_ASK.request.input }] } });
  t.row(proc, WRITE_ASK);
  t.ws.shutdown();
  const again = t.make().snapshot().items['c-1'];
  assert.deepEqual([again.find((item) => item.kind === 'tool').asked, again.find((item) => item.kind === 'ask').state], [false, 'gone']);
});

test('the permission mode is the tile\'s own: shown, switched while it runs, and kept for the next start', async () => {
  const t = setup();
  assert.equal(t.ws.snapshot().convs['c-1'].permMode, 'auto');
  assert.deepEqual(t.ws.setPermission('c-1', 'bypassPermissions'), { error: '沒有這種權限模式' });
  assert.deepEqual(t.ws.setPermission('c-1', 'plan'), { ok: true });
  await t.ws.send('c-1', { text: '規劃一下' });
  const proc = t.claude.procs[0];
  assert.equal(proc.opts.mode, 'plan', 'started in the mode the tile was in');
  t.row(proc, INIT);
  t.ws.setPermission('c-1', 'manual');
  assert.deepEqual(proc.controls.filter((c) => c.subtype === 'set_permission_mode'), [{ subtype: 'set_permission_mode', mode: 'default' }]);
  assert.equal(t.ws.snapshot().convs['c-1'].permMode, 'manual');
  // Claude Code changes it itself (a plan approved): the tile follows.
  t.row(proc, { type: 'system', subtype: 'status', status: null, permissionMode: 'acceptEdits' });
  assert.equal(t.ws.snapshot().convs['c-1'].permMode, 'acceptEdits');
  t.row(proc, DONE);
  t.ws.shutdown();
  assert.equal(t.make().snapshot().convs['c-1'].permMode, 'acceptEdits');
});

test('what claude says about itself reaches the tile: its model, its commands, a clear, a compaction, the limits', async () => {
  const t = setup();
  await t.ws.send('c-1', { text: '/context' });
  const proc = t.claude.procs[0];
  assert.deepEqual(proc.controls[0], { subtype: 'initialize' }, 'asked once what it has, as it starts');
  t.row(proc, { ...INIT, terminal_slash_commands: ['doctor'] });
  t.row(proc, { type: 'control_response', response: { subtype: 'success', request_id: 'c1',
    response: { commands: [{ name: 'compact', description: 'Free up context', argumentHint: '' }, { name: 'doctor', description: 'x' }] } } });
  assert.deepEqual(t.ws.commands('c-1'), [{ name: 'compact', description: 'Free up context', hint: '' }]);
  assert.equal(t.ws.snapshot().convs['c-1'].model, 'claude-fable-5-2');
  // A command answered by Claude Code itself has no streamed text: what it printed is the answer.
  t.row(proc, { type: 'result', is_error: false, result: '## Context Usage\n\n**Tokens:** 50.5k' });
  assert.equal(t.items().filter((item) => item.kind === 'text').pop().text, '## Context Usage\n\n**Tokens:** 50.5k');
  // An answer that was streamed is not written a second time from the result.
  await t.ws.send('c-1', { text: 'hi' });
  t.row(proc, { ...INIT, model: 'claude-sonnet-5-5' });
  t.row(proc, { type: 'assistant', message: { id: 'm1', content: [{ type: 'text', text: 'hello' }], usage: { input_tokens: 10 } } });
  t.row(proc, { type: 'result', is_error: false, result: 'hello' });
  assert.equal(t.items().filter((item) => item.kind === 'text' && item.text === 'hello').length, 1);
  assert.equal(t.ws.snapshot().convs['c-1'].model, 'claude-sonnet-5-5');
  // /clear: Claude Code starts a new session under a new id; the tile follows it and says so.
  await t.ws.send('c-1', { text: '/clear' });
  t.row(proc, { type: 'conversation_reset', trigger: 'clear' });
  t.row(proc, { ...INIT, session_id: '22222222-2222-3333-4444-555555555555' });
  t.row(proc, DONE);
  assert.equal(t.ws.snapshot().convs['c-1'].sessionId, '22222222-2222-3333-4444-555555555555');
  assert.match(t.items().filter((item) => item.kind === 'line').pop().text, /清空/);
  assert.deepEqual([t.ws.snapshot().convs['c-1'].turns, t.ws.snapshot().convs['c-1'].baggage], [0, 0]);
  // /compact
  await t.ws.send('c-1', { text: '/compact' });
  t.row(proc, { type: 'system', subtype: 'compact_boundary', compact_metadata: { pre_tokens: 51792, post_tokens: 13765 } });
  t.row(proc, DONE);
  assert.match(t.items().filter((item) => item.kind === 'line').pop().text, /已壓縮 · 行李 5 萬 → 1 萬/);
  assert.equal(t.ws.snapshot().convs['c-1'].baggage, 13765);
  // The limits of the subscription are the same for every tile.
  t.row(proc, { ...INIT, session_id: '22222222-2222-3333-4444-555555555555', model: 'claude-opus-5-5' });
  t.row(proc, { type: 'rate_limit_event', rate_limit_info: { status: 'allowed', unifiedWindows: { seven_day: { utilization: 0.36, resetsAt: 1797332400 } } } });
  assert.deepEqual(t.of('limits').pop(), { status: 'allowed', windows: [{ name: 'seven_day', used: 36, resetsAt: 1797332400000, out: false }] });
  assert.deepEqual(t.ws.snapshot().limits, t.of('limits').pop());
  // A turn refused for the limit: this tile says until when, in this machine's own time.
  t.row(proc, { type: 'rate_limit_event', rate_limit_info: { status: 'rejected', unifiedWindows: { five_hour: { utilization: 1, resetsAt: new Date(2026, 11, 15, 19, 40).getTime() / 1000 } } } });
  assert.match(t.items().filter((item) => item.kind === 'line').pop().text, /額度用完了：5 小時的要到 (12\/15 )?19:40 才恢復/);
  // On Fable, whose share is its own: the tile is told, the subscription's figures stay as they were.
  const before = t.ws.snapshot().limits;
  t.row(proc, { ...INIT, session_id: '22222222-2222-3333-4444-555555555555' });
  t.row(proc, { type: 'rate_limit_event', rate_limit_info: { status: 'rejected', unifiedWindows: { seven_day: { utilization: 1, resetsAt: 1797332400 } } } });
  assert.deepEqual(t.ws.snapshot().limits, before);
  // The commands are remembered: after a restart the / menu is there before any claude has been started.
  t.ws.shutdown();
  assert.deepEqual(t.make().commands('c-1'), [{ name: 'compact', description: 'Free up context', hint: '' }]);
});
