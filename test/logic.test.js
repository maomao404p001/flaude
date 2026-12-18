const test = require('node:test');
const assert = require('node:assert/strict');
const { carried, levelOf, wan, shouldRelay } = require('../lib/baggage');
const { interpretRow, toolSummary, createLineReader } = require('../lib/rows');
const { createSerialQueue } = require('../lib/queue');
const { createOthers, buildOtherPrompt, NO_ANSWER } = require('../lib/others');
const { claudeArgs, claudeEnv, userLine } = require('../lib/claude');
const { checkSend, checkCwd, isLocalRequest } = require('../lib/http');
const { tempDir } = require('./fixtures/tmp');

const tick = () => new Promise((resolve) => setImmediate(resolve));

test('baggage: carried = input + cache read + cache creation', () => {
  assert.equal(carried({ input_tokens: 2, cache_creation_input_tokens: 59270, cache_read_input_tokens: 100, output_tokens: 9 }), 59372);
  assert.equal(carried(undefined), 0);
  assert.equal(carried({ input_tokens: 'x' }), 0);
});

test('baggage: levels and 萬 formatting match the status line', () => {
  assert.equal(levelOf(199999), 'ok');
  assert.equal(levelOf(200000), 'yellow');
  assert.equal(levelOf(350000), 'red');
  assert.equal(wan(317000), '32 萬');
  assert.equal(wan(9000), '9000');
});

test('baggage: relay triggers at the threshold, not below, not while blocked, not when off', () => {
  assert.equal(shouldRelay({ baggage: 249999, relayAt: 250000 }), false);
  assert.equal(shouldRelay({ baggage: 250000, relayAt: 250000 }), true);
  assert.equal(shouldRelay({ baggage: 400000, relayAt: 250000, turns: 3, blockedUntilTurn: 8 }), false);
  assert.equal(shouldRelay({ baggage: 400000, relayAt: 250000, turns: 8, blockedUntilTurn: 8 }), true);
  assert.equal(shouldRelay({ baggage: 400000, relayAt: 0 }), false);
});

test('rows: text delta, usage, result, init — shapes from a real run', () => {
  const delta = { type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'one' } },
    parent_tool_use_id: null, api_message_id: 'msg_1' };
  assert.deepEqual(interpretRow(delta), [{ op: 'textDelta', key: 'msg_1:0', msgId: 'msg_1', text: 'one' }]);
  const assistant = { type: 'assistant', parent_tool_use_id: null, message: { id: 'msg_1', content: [{ type: 'text', text: 'one' }],
    usage: { input_tokens: 2, cache_creation_input_tokens: 59270, cache_read_input_tokens: 0 } } };
  assert.deepEqual(interpretRow(assistant), [{ op: 'textFull', msgId: 'msg_1', text: 'one' }, { op: 'usage', msgId: 'msg_1', carried: 59272 }]);
  assert.deepEqual(interpretRow({ type: 'result', subtype: 'success', is_error: false, result: 'one' }), [{ op: 'done', isError: false, text: 'one' }]);
  assert.deepEqual(interpretRow({ type: 'system', subtype: 'init', session_id: 's1' }), [{ op: 'init', sessionId: 's1' }]);
  assert.deepEqual(interpretRow({ type: 'system', subtype: 'hook_started' }), []);
  assert.deepEqual(interpretRow({ type: 'rate_limit_event' }), []);
  assert.deepEqual(interpretRow(null), []);
});

test('rows: tool call, tool result; a sub-agent\'s tool calls are its steps, not the thread\'s', () => {
  const call = { type: 'assistant', message: { id: 'm2', content: [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'ls  -la', description: 'List files' } }] } };
  const [op] = interpretRow(call);
  assert.equal(op.op, 'tool');
  assert.equal(op.name, 'Bash');
  assert.equal(op.summary, 'List files');
  const result = { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: [{ type: 'text', text: 'a\nb' }] }] } };
  assert.deepEqual(interpretRow(result), [{ op: 'toolResult', toolId: 't1', isError: false, text: 'a\nb' }]);
  assert.deepEqual(interpretRow({ ...call, parent_tool_use_id: 'toolu_x' }), [{ op: 'agentStep', toolId: 'toolu_x', name: 'Bash', summary: 'List files' }]);
  assert.deepEqual(interpretRow({ ...result, parent_tool_use_id: 'toolu_x' }), []);
});

test('rows: toolSummary picks the telling field and stays on one short line', () => {
  assert.equal(toolSummary({ file_path: 'C:\\a\\b.js' }), 'C:\\a\\b.js');
  assert.equal(toolSummary({ pattern: 'foo', path: 'src' }), 'foo');
  assert.equal(toolSummary({}), '');
  assert.equal(toolSummary(null), '');
  assert.ok(toolSummary({ command: 'x'.repeat(500) }).length <= 91);
});

test('rows: line reader handles rows split across chunks and multi-byte characters', () => {
  const rows = [];
  const feed = createLineReader((row) => rows.push(row));
  const bytes = Buffer.from('{"a":"殼"}\nnot json\n{"b":2}\n', 'utf8');
  feed(bytes.subarray(0, 7));
  feed(bytes.subarray(7));
  assert.deepEqual(rows, [{ a: '殼' }, { b: 2 }]);
});

test('queue: one at a time, in order', async () => {
  const queue = createSerialQueue();
  const log = [];
  const gates = {};
  const job = (name) => () => new Promise((resolve) => { log.push(`start ${name}`); gates[name] = () => { log.push(`end ${name}`); resolve(); }; });
  queue.push('a', job('a'));
  queue.push('b', job('b'));
  await tick();
  assert.deepEqual(log, ['start a']);
  gates.a();
  await tick(); await tick();
  assert.deepEqual(log, ['start a', 'end a', 'start b']);
  gates.b();
  await tick(); await tick();
  assert.equal(queue.size(), 0);
});

test('queue: a waiting job is replaced by a newer one with the same key; a failing job does not stop the line', async () => {
  const queue = createSerialQueue();
  const log = [];
  let release;
  queue.push('codex', () => new Promise((resolve) => { release = resolve; }));
  await tick();
  assert.equal(queue.push('agy', async () => { log.push('agy old'); }), false);
  assert.equal(queue.push('agy', async () => { log.push('agy new'); throw new Error('boom'); }), true);
  queue.push('last', async () => { log.push('last'); });
  release();
  await tick(); await tick(); await tick(); await tick();
  assert.deepEqual(log, ['agy new', 'last']);
});

test('others: prompt carries baton, recent talk and the sentence', () => {
  const prompt = buildOtherPrompt({ baton: '在做殼', recent: [{ who: '使用者', text: '早' }, { who: 'Claude', text: '早安' }], sentence: '這樣對嗎' });
  assert.match(prompt, /直接回答使用者；有不同意 Claude 的地方先講/);
  assert.match(prompt, /在做殼/);
  assert.match(prompt, /【Claude】\n早安/);
  assert.match(prompt, /## 使用者這一句\n這樣對嗎$/);
});

test('others: codex then agy, never both at once; an error shows as 沒有回答', async () => {
  const events = [];
  let live = 0;
  let most = 0;
  const run = async ({ name }) => {
    live += 1; most = Math.max(most, live);
    await tick();
    live -= 1;
    if (name === 'agy') throw new Error('agy failed');
    return 'codex 的答案';
  };
  const others = createOthers({ emit: (type, data) => events.push(data) });
  others.setModels({ names: ['codex', 'agy'], ask: run });
  others.ask({ forId: 'i1', sentence: 'q', recent: [], baton: '', cwd: '.' });
  for (let i = 0; i < 12; i += 1) await tick();
  assert.equal(most, 1);
  const snap = others.snapshot();
  assert.deepEqual([snap.codex.status, snap.codex.text], ['done', 'codex 的答案']);
  assert.deepEqual([snap.agy.status, snap.agy.text], ['none', NO_ANSWER]);
  assert.deepEqual(events.filter((e) => e.name === 'codex').map((e) => e.status), ['waiting', 'running', 'done']);
});

test('others: an answer to an older sentence is dropped', async () => {
  const gates = [];
  const run = ({ prompt }) => new Promise((resolve) => gates.push(() => resolve(prompt.includes('第一句') ? '舊答案' : '新答案')));
  const others = createOthers({ emit: () => {} });
  others.setModels({ names: ['codex'], ask: run });
  others.ask({ forId: 'i1', sentence: '第一句', recent: [], baton: '', cwd: '.' });
  await tick();
  others.ask({ forId: 'i2', sentence: '第二句', recent: [], baton: '', cwd: '.' });
  gates[0]();
  for (let i = 0; i < 6; i += 1) await tick();
  assert.equal(others.snapshot().codex.status, 'running');
  gates[1]();
  for (let i = 0; i < 6; i += 1) await tick();
  assert.deepEqual([others.snapshot().codex.text, others.snapshot().codex.forId], ['新答案', 'i2']);
});

test('claude: arguments — subscription mode only, new or resumed', () => {
  const id = '573192bd-3391-4137-8be2-2e06eb4b5c35';
  const fresh = claudeArgs({ sessionId: id });
  assert.deepEqual(fresh.slice(-2), ['--session-id', id]);
  assert.deepEqual(claudeArgs({ resume: id }).slice(-2), ['--resume', id]);
  ['--bare', '--model', '--dangerously-skip-permissions'].forEach((flag) => assert.equal(fresh.includes(flag), false));
  assert.deepEqual(fresh.slice(fresh.indexOf('--permission-mode'), fresh.indexOf('--permission-mode') + 2), ['--permission-mode', 'auto']);
  assert.throws(() => claudeArgs({ sessionId: 'x; rm -rf' }));
  assert.throws(() => claudeArgs({ resume: '$(whoami)' }));
});

test('claude: environment drops the parent session and API keys, turns the fan-out hook off', () => {
  const env = claudeEnv({ PATH: 'p', CLAUDE_CODE_SESSION_ID: 'abc', ANTHROPIC_API_KEY: 'k', CLAUDE_CODE_MESSAGING_TOKEN: 't' });
  assert.deepEqual(env, { PATH: 'p', OTHER_MODELS_FANOUT: '0' });
  assert.equal(userLine('嗨'), '{"type":"user","message":{"role":"user","content":"嗨"}}\n');
});

test('http: input checks at the boundary', () => {
  assert.deepEqual(checkSend({ text: '  hi ' }), { ok: true, value: { text: 'hi', quote: '', source: '' } });
  assert.equal(checkSend({ text: '   ' }).ok, false);
  assert.equal(checkSend({ text: 5 }).ok, false);
  assert.equal(checkSend({ text: 'a', quote: 7 }).ok, false);
  assert.equal(checkSend({ text: 'a', source: 'evil' }).ok, false);
  assert.equal(checkSend({ text: 'a', quote: 'q', source: 'codex' }).ok, false, 'no such column on this machine');
  assert.equal(checkSend({ text: 'a', quote: 'q', source: 'codex' }, ['codex']).ok, true);
  assert.equal(checkCwd({ cwd: __dirname }).ok, true);
  assert.equal(checkCwd({ cwd: __filename }).ok, false);
  assert.equal(checkCwd({ cwd: 'Z:\\no\\such\\folder-ke' }).ok, false);
  assert.equal(checkCwd({}).ok, false);
});

test('http: only this machine, only this page', () => {
  assert.equal(isLocalRequest({ headers: { host: '127.0.0.1:4497' } }), true);
  assert.equal(isLocalRequest({ headers: { host: 'localhost:4497', origin: 'http://localhost:4497' } }), true);
  assert.equal(isLocalRequest({ headers: { host: '127.0.0.1:4497', origin: 'https://evil.example' } }), false);
  assert.equal(isLocalRequest({ headers: { host: 'evil.example' } }), false);
  assert.equal(isLocalRequest({ headers: {} }), false);
});

test('rows: an error thrown while handling a row is not swallowed as "bad JSON"', () => {
  const feed = createLineReader(() => { throw new Error('handler broke'); });
  assert.throws(() => feed(Buffer.from('{"a":1}\n')), /handler broke/);
});

test('claude: the executable is found on PATH as an absolute path, never in the working folder', () => {
  const fs = require('fs');
  const os = require('os');
  const path = require('path');
  const { findClaude } = require('../lib/claude');
  const dir = tempDir('ke-path-');
  fs.writeFileSync(path.join(dir, 'claude.cmd'), '');
  const found = findClaude({ PATH: ['.', '', 'relative\\dir', dir].join(path.delimiter) }, ['claude.exe', 'claude.cmd']);
  assert.equal(found, path.join(dir, 'claude.cmd'));
  assert.equal(findClaude({ PATH: '.' }, ['claude.cmd']), null);
  fs.rmSync(dir, { recursive: true });
});
