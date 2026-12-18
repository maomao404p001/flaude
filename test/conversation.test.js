const test = require('node:test');
const assert = require('node:assert/strict');
const { createConversation } = require('../lib/conversation');
const { BATON_PROMPT } = require('../lib/relay');

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
// A timer's effect, waited for rather than guessed at: a full run on a busy machine is late by tens of milliseconds.
const until = async (check, ms = 10000) => {
  for (const end = Date.now() + ms; Date.now() < end; await wait(5)) if (check()) return true;
  return false;
};

/** A stand-in for the claude process: records what it was sent and lets the test play rows back. */
function fakeClaude() {
  const procs = [];
  const spawnClaude = (opts) => {
    const proc = { opts, sent: [], closed: false, interrupted: false,
      send: (text) => proc.sent.push(text), interrupt: () => { proc.interrupted = true; }, close: () => { proc.closed = true; } };
    procs.push(proc);
    return proc;
  };
  let n = 0;
  const reply = (proc, text, tokens) => {
    n += 1;
    const id = `msg_${n}`;
    proc.opts.onRow({ type: 'system', subtype: 'init', session_id: 'x' });
    proc.opts.onRow({ type: 'stream_event', api_message_id: id, event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } } });
    proc.opts.onRow({ type: 'assistant', message: { id, content: [{ type: 'text', text }], usage: { input_tokens: tokens } } });
    proc.opts.onRow({ type: 'result', is_error: false, result: text });
  };
  return { procs, spawnClaude, reply };
}

function setup(extra = {}) {
  const claude = fakeClaude();
  const events = [];
  const batons = [];
  const asked = [];
  const saved = [];
  const conv = createConversation({
    spawnClaude: claude.spawnClaude,
    emit: (type, data) => events.push({ type, data }),
    store: { load: () => extra.loaded || {}, save: (state) => saved.push(state) },
    others: { ask: (job) => asked.push(job), snapshot: () => ({}), names: () => ['codex'], clear: () => {} },
    saveBaton: (text) => { batons.push(text); return 'baton.md'; },
    relayAt: 250000,
    homeDir: 'C:\\home',
    ...extra.deps,
  });
  const items = () => conv.snapshot().items;
  return { claude, conv, events, batons, asked, saved, items };
}

test('a sentence goes to claude, the streamed reply becomes one item, baggage and turns update', () => {
  const t = setup();
  t.conv.submit({ text: '嗨' });
  assert.equal(t.claude.procs.length, 1);
  assert.equal(t.claude.procs[0].opts.cwd, 'C:\\home');
  assert.deepEqual(t.claude.procs[0].sent, ['嗨']);
  assert.equal(t.conv.snapshot().state.mode, 'chat');
  t.claude.reply(t.claude.procs[0], '你好', 61000);
  const state = t.conv.snapshot().state;
  assert.deepEqual([state.mode, state.turns, state.baggage, state.level], ['idle', 1, 61000, 'ok']);
  assert.deepEqual(t.items().map((it) => [it.kind, it.text]), [['user', '嗨'], ['text', '你好']]);
  assert.equal(t.items()[1].first, true);
  assert.ok(t.events.some((e) => e.type === 'item' && e.data.kind === 'text'));
  assert.deepEqual(t.asked, [], 'Enter asks Claude only; the others are asked with their own key');
});

test('replying to a block puts the quote first', () => {
  const t = setup();
  t.conv.submit({ text: '為什麼', quote: '用 SSE', source: '' });
  assert.deepEqual(t.claude.procs[0].sent, ['> 用 SSE\n\n為什麼']);
});

test('sentences sent while claude is answering wait in line and go one by one, in order', () => {
  const t = setup();
  t.conv.submit({ text: '一' });
  t.conv.submit({ text: '二' });
  t.conv.submit({ text: '三' });
  const proc = t.claude.procs[0];
  assert.deepEqual(proc.sent, ['一']);
  assert.deepEqual(t.items().map((it) => it.queued), [false, true, true]);
  assert.equal(t.conv.snapshot().state.queued, 2);
  t.claude.reply(proc, 'a', 100);
  assert.deepEqual(proc.sent, ['一', '二']);
  t.claude.reply(proc, 'b', 100);
  t.claude.reply(proc, 'c', 100);
  assert.deepEqual(proc.sent, ['一', '二', '三']);
  assert.equal(t.claude.procs.length, 1);
  assert.deepEqual(t.items().filter((it) => it.kind === 'user').map((it) => it.queued), [false, false, false]);
});

test('relay: over the threshold the baton is written, saved, handed to a new conversation, and the page keeps its items', () => {
  const t = setup();
  t.conv.submit({ text: '很長的對話' });
  const old = t.claude.procs[0];
  t.claude.reply(old, '答案', 310000);
  assert.equal(t.conv.snapshot().state.mode, 'relay');
  assert.equal(old.sent[1], BATON_PROMPT);
  t.conv.submit({ text: '換場中送的' });
  const baton = '正在做殼。已決定用 SSE。還欠接力測試。動過 app.js。使用者說：開始做吧。';
  t.claude.reply(old, baton, 320000);
  assert.deepEqual(t.batons, [baton]);
  assert.equal(t.claude.procs.length, 2);
  const fresh = t.claude.procs[1];
  assert.equal(fresh.opts.resume, undefined);
  assert.match(fresh.sent[0], /接力棒/);
  assert.ok(fresh.sent[0].endsWith(baton));
  assert.equal(old.closed, false, 'the old conversation stays until the new one has answered');
  t.claude.reply(fresh, '收到', 90000);
  assert.equal(old.closed, true);
  const state = t.conv.snapshot().state;
  assert.deepEqual([state.baggage, state.era, state.relay], [90000, 1, '']);
  assert.deepEqual(fresh.sent.slice(1), ['換場中送的'], 'the sentence sent during the relay goes to the new conversation');
  const kinds = t.items().map((it) => [it.kind, it.era, it.text]);
  assert.deepEqual(kinds.slice(0, 2), [['user', 0, '很長的對話'], ['text', 0, '答案']]);
  assert.ok(kinds.some(([kind, , text]) => kind === 'line' && text === '已接力 · 行李 31 萬 → 9 萬'));
  assert.equal(t.items().some((it) => it.text === baton || it.text === '收到'), false, 'the baton rounds are not shown');
  t.conv.askOthers('下一句');
  assert.ok(t.asked[t.asked.length - 1].prompt.includes(baton), 'codex / agy get the latest baton');
});

test('relay does not start in the middle of a round or below the threshold', () => {
  const t = setup();
  t.conv.submit({ text: 'q' });
  const proc = t.claude.procs[0];
  proc.opts.onRow({ type: 'assistant', message: { id: 'm', content: [], usage: { input_tokens: 400000 } } });
  assert.equal(t.conv.snapshot().state.mode, 'chat');
  assert.deepEqual(proc.sent, ['q']);
  const u = setup();
  u.conv.submit({ text: 'q' });
  u.claude.reply(u.claude.procs[0], 'a', 249999);
  assert.equal(u.conv.snapshot().state.mode, 'idle');
});

test('relay failure (baton round errors): stays in the old conversation, shows 接力失敗, loses no message', () => {
  const t = setup();
  t.conv.submit({ text: '一' });
  const old = t.claude.procs[0];
  t.claude.reply(old, 'a', 300000);
  t.conv.submit({ text: '二' });
  old.opts.onRow({ type: 'result', is_error: true, result: 'boom' });
  const state = t.conv.snapshot().state;
  assert.deepEqual([state.relay, state.era, state.mode], ['failed', 0, 'chat']);
  assert.equal(t.claude.procs.length, 1);
  assert.deepEqual(old.sent, ['一', BATON_PROMPT, '二']);
  t.claude.reply(old, 'b', 300000);
  assert.equal(t.conv.snapshot().state.mode, 'idle', 'no immediate second attempt');
});

test('relay failure (new conversation dies): old one keeps going', () => {
  const t = setup();
  t.conv.submit({ text: '一' });
  const old = t.claude.procs[0];
  t.claude.reply(old, 'a', 300000);
  t.claude.reply(old, '這是一根夠長的接力棒，寫了正在做的事和還欠的事。', 300000);
  const fresh = t.claude.procs[1];
  fresh.opts.onExit(1, 'cannot start');
  assert.equal(t.conv.snapshot().state.relay, 'failed');
  assert.equal(old.closed, false);
  t.conv.submit({ text: '二' });
  assert.deepEqual(old.sent.slice(-1), ['二']);
});

test('relay timeout: the round is interrupted, then the conversation carries on with queued messages', async () => {
  const t = setup({ deps: { batonTimeoutMs: 20, drainTimeoutMs: 20 } });
  t.conv.submit({ text: '一' });
  const old = t.claude.procs[0];
  t.claude.reply(old, 'a', 300000);
  t.conv.submit({ text: '二' });
  await until(() => old.interrupted);
  assert.equal(old.interrupted, true);
  old.opts.onRow({ type: 'result', is_error: true, result: '' });
  assert.equal(t.conv.snapshot().state.relay, 'failed');
  assert.deepEqual(old.sent.slice(-1), ['二']);
});

test('relay timeout with a stuck process: it is closed and the queued message resumes the same session', async () => {
  const t = setup({ deps: { batonTimeoutMs: 15, drainTimeoutMs: 15 } });
  t.conv.submit({ text: '一' });
  const old = t.claude.procs[0];
  t.claude.reply(old, 'a', 300000);
  t.conv.submit({ text: '二' });
  await until(() => old.closed && t.claude.procs.length === 2 && t.claude.procs[1].sent.length);
  assert.equal(old.closed, true);
  assert.equal(t.claude.procs.length, 2);
  assert.equal(t.claude.procs[1].opts.resume, t.claude.procs[0].opts.sessionId);
  assert.deepEqual(t.claude.procs[1].sent, ['二']);
});

test('a saved session is resumed; if it cannot be resumed a fresh one gets the same sentence', () => {
  const id = '573192bd-3391-4137-8be2-2e06eb4b5c35';
  const t = setup({ loaded: { cwd: 'C:\\work', sessionId: id, started: true, turns: 4, baggage: 80000, items: [] } });
  t.conv.submit({ text: '還在嗎' });
  assert.equal(t.claude.procs[0].opts.resume, id);
  assert.equal(t.claude.procs[0].opts.cwd, 'C:\\work');
  t.claude.procs[0].opts.onExit(1, 'No conversation found');
  assert.equal(t.claude.procs.length, 2);
  assert.equal(t.claude.procs[1].opts.resume, undefined);
  assert.deepEqual(t.claude.procs[1].sent, ['還在嗎']);
  assert.equal(t.items().some((it) => it.kind === 'error'), false);
});

test('claude exiting mid-answer shows an error line and the next sentence resumes', () => {
  const t = setup();
  t.conv.submit({ text: '一' });
  const proc = t.claude.procs[0];
  proc.opts.onRow({ type: 'system', subtype: 'init', session_id: 'x' });
  proc.opts.onExit(3, 'crashed');
  assert.equal(t.items().slice(-1)[0].kind, 'error');
  t.conv.submit({ text: '二' });
  assert.equal(t.claude.procs[1].opts.resume, proc.opts.sessionId);
});

test('tool calls become one item that later receives its result', () => {
  const t = setup();
  t.conv.submit({ text: '看一下' });
  const proc = t.claude.procs[0];
  proc.opts.onRow({ type: 'assistant', message: { id: 'm1', content: [{ type: 'tool_use', id: 'tu1', name: 'Read', input: { file_path: 'a.js' } }] } });
  proc.opts.onRow({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'tu1', content: 'file text' }] } });
  const tool = t.items().find((it) => it.kind === 'tool');
  assert.deepEqual([tool.name, tool.summary, tool.result], ['Read', 'a.js', 'file text']);
});

test('changing folder starts a new conversation, and is refused while claude is answering', () => {
  const t = setup();
  t.conv.submit({ text: '一' });
  assert.equal(t.conv.setCwd('C:\\other'), false);
  t.claude.reply(t.claude.procs[0], 'a', 5000);
  assert.equal(t.conv.setCwd('C:\\other'), true);
  assert.equal(t.claude.procs[0].closed, true);
  t.conv.submit({ text: '二' });
  assert.equal(t.claude.procs[1].opts.cwd, 'C:\\other');
  assert.equal(t.claude.procs[1].opts.resume, undefined);
  assert.deepEqual(t.items().map((it) => it.text), ['二'], 'a new conversation starts on a clean page');
  assert.equal(t.conv.snapshot().state.turns, 0);
});

test('opening an existing conversation shows its past and continues it with --resume in its own folder', () => {
  const t = setup();
  const id = '573192bd-3391-4137-8be2-2e06eb4b5c35';
  const past = [{ id: 'h0', era: 0, kind: 'user', text: '之前問的' }, { id: 'h1', era: 0, kind: 'text', text: '之前答的' }];
  assert.equal(t.conv.openSession({ id, cwd: 'C:\\proj', turns: 42, baggage: 180000, items: past }), true);
  assert.ok(t.events.some((e) => e.type === 'snapshot' && e.data.items.length === 2));
  const state = t.conv.snapshot().state;
  assert.deepEqual([state.cwd, state.turns, state.baggage], ['C:\\proj', 42, 180000]);
  t.conv.submit({ text: '接著做' });
  assert.equal(t.claude.procs[0].opts.resume, id);
  assert.equal(t.claude.procs[0].opts.cwd, 'C:\\proj');
  assert.equal(t.conv.openSession({ id, cwd: 'C:\\proj', turns: 1, baggage: 1, items: [] }), false, 'not while claude is answering');
});

test('stop: the answer is interrupted, a quiet line is shown instead of an error, and the conversation goes on', () => {
  const t = setup();
  assert.equal(t.conv.stop(), false);
  t.conv.submit({ text: '寫一千行' });
  const proc = t.claude.procs[0];
  assert.equal(t.conv.stop(), true);
  assert.equal(proc.interrupted, true);
  proc.opts.onRow({ type: 'result', subtype: 'error_during_execution', is_error: true, result: '' });
  assert.deepEqual(t.items().slice(-1).map((it) => [it.kind, it.text]), [['line', '已停下']]);
  assert.equal(t.conv.snapshot().state.mode, 'idle');
  t.conv.submit({ text: '好，改寫十行' });
  assert.deepEqual(proc.sent.slice(-1), ['好，改寫十行']);
});

test('an errored round never starts a relay', () => {
  const t = setup();
  t.conv.submit({ text: '一' });
  const proc = t.claude.procs[0];
  proc.opts.onRow({ type: 'assistant', message: { id: 'm', content: [], usage: { input_tokens: 400000 } } });
  proc.opts.onRow({ type: 'result', is_error: true, result: 'overloaded' });
  assert.equal(t.conv.snapshot().state.mode, 'idle');
});

test('an idle claude process is closed and the next sentence resumes the session', async () => {
  const t = setup({ deps: { idleMs: 10 } });
  t.conv.submit({ text: '一' });
  t.claude.reply(t.claude.procs[0], 'a', 5000);
  await until(() => t.claude.procs[0].closed);
  assert.equal(t.claude.procs[0].closed, true);
  t.conv.submit({ text: '二' });
  assert.equal(t.claude.procs[1].opts.resume, t.claude.procs[0].opts.sessionId);
});

test('/model with a name: the waiting process goes, the next sentence resumes the same session on that model, and the one after keeps it', () => {
  const t = setup();
  t.conv.submit({ text: '一' });
  t.claude.reply(t.claude.procs[0], 'a', 5000);
  t.conv.submit({ text: '/model opus' });
  assert.equal(t.claude.procs[0].closed, true, 'the process on the old model is let go at once');
  assert.match(t.items().pop().text, /opus/);
  assert.equal(t.claude.procs.length, 1, 'nothing is started until something is said');
  t.conv.submit({ text: '二' });
  assert.deepEqual([t.claude.procs[1].opts.resume, t.claude.procs[1].opts.model], [t.claude.procs[0].opts.sessionId, 'opus']);
  t.claude.reply(t.claude.procs[1], 'b', 5000);
  t.claude.procs[1].close();
  t.conv.rest();
  t.conv.submit({ text: '三' });
  assert.equal(t.claude.procs[t.claude.procs.length - 1].opts.model, undefined, 'the session keeps it: named once');
});

test('a round that ends on the limit of the tile\'s model is said again at once on opus, in the same session, before what was queued', () => {
  const t = setup();
  t.conv.submit({ text: '一' });
  const first = t.claude.procs[0];
  first.opts.onRow({ type: 'system', subtype: 'init', session_id: 'x', model: 'claude-fable-5-2' });
  t.conv.submit({ text: '二' });
  first.opts.onRow({ type: 'result', is_error: true, result: "You've hit your Fable limit · resets Dec 22, 7pm (Asia/Taipei). Switch to another model" });
  assert.equal(first.closed, true);
  const next = t.claude.procs[1];
  assert.deepEqual([next.opts.model, next.opts.resume, next.sent], ['opus', first.opts.sessionId, ['一']]);
  assert.match(t.items().find((it) => it.kind === 'line').text, /改用 opus/);
  assert.equal(t.items().filter((it) => it.kind === 'error').length, 0, 'no red error: it went on');
  // On opus too: the error stands, and nothing goes round again.
  next.opts.onRow({ type: 'system', subtype: 'init', session_id: 'x', model: 'claude-opus-5-5' });
  next.opts.onRow({ type: 'result', is_error: true, result: "You've hit your Opus limit · resets 3am" });
  assert.equal(t.claude.procs.length, 2);
  assert.equal(t.items().filter((it) => it.kind === 'error').length, 1);
});

test('out of the limit after a tool ran: the model is switched for the next sentence, but this one is not said again', () => {
  const t = setup();
  t.conv.submit({ text: '下單' });
  const first = t.claude.procs[0];
  first.opts.onRow({ type: 'system', subtype: 'init', session_id: 'x', model: 'claude-fable-5-2' });
  first.opts.onRow({ type: 'assistant', message: { id: 'm1', content: [{ type: 'tool_use', id: 'tu1', name: 'Bash', input: { command: 'curl -X POST /order' } }] } });
  first.opts.onRow({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'tu1', content: 'ok' }] } });
  first.opts.onRow({ type: 'result', is_error: true, result: "You've hit your Fable limit · resets Dec 22, 7pm (Asia/Taipei)." });
  assert.equal(t.claude.procs.length, 1, 'nothing was said again');
  assert.match(t.items().pop().text, /改用 opus.*沒有重送/);
  t.conv.submit({ text: '繼續' });
  assert.deepEqual([t.claude.procs[1].opts.model, t.claude.procs[1].sent], ['opus', ['繼續']]);
});

test('a model asked for and not used yet is kept on disk', () => {
  const t = setup();
  t.conv.submit({ text: '/model haiku' });
  assert.equal(t.saved[t.saved.length - 1].nextModel, 'haiku');
  // And the real store keeps it through a restart.
  const dir = require('fs').mkdtempSync(require('path').join(require('os').tmpdir(), 'flaude-next-'));
  try {
    const store = require('../lib/store').createStore(dir);
    store.save({ ...t.saved[t.saved.length - 1], chat: true });
    assert.equal(store.load().nextModel, 'haiku');
  } finally { require('fs').rmSync(dir, { recursive: true, force: true }); }
});

test('/model with a name while a round is going changes nothing and says to wait', () => {
  const t = setup();
  t.conv.submit({ text: '一' });
  t.conv.submit({ text: '/model sonnet' });
  assert.equal(t.claude.procs[0].closed, false);
  assert.match(t.items().pop().text, /做完再打一次/);
  assert.deepEqual(t.claude.procs[0].sent, ['一'], 'it does not go to claude');
});

test('codex / agy only see talk from the current folder or conversation era', () => {
  const t = setup();
  t.conv.submit({ text: '專案 A 的祕密' });
  t.claude.reply(t.claude.procs[0], 'A 的回答', 5000);
  t.conv.setCwd('C:\\other');
  t.conv.askOthers('專案 B 的問題');
  assert.equal(/專案 A|A 的回答/.test(t.asked[0].prompt), false);
});

test('a failing save does not stop the queue', () => {
  const t = setup({ deps: { store: { load: () => ({}), save: () => { throw new Error('disk full'); } } } });
  t.conv.submit({ text: '一' });
  t.conv.submit({ text: '二' });
  t.claude.reply(t.claude.procs[0], 'a', 100);
  assert.deepEqual(t.claude.procs[0].sent, ['一', '二']);
});

test('sentences still waiting at shutdown are saved as not sent', () => {
  const t = setup();
  t.conv.submit({ text: '一' });
  t.conv.submit({ text: '二' });
  t.conv.shutdown();
  const last = t.saved[t.saved.length - 1];
  assert.deepEqual(last.items.map((it) => [it.text, Boolean(it.unsent)]), [['一', false], ['二', true]]);
});

test('a command that needs a picker in the terminal is answered by the tile in one line; nothing goes to claude', () => {
  const t = setup();
  t.conv.submit({ text: '/permissions' });
  assert.equal(t.claude.procs.length, 0, 'no claude started for it');
  assert.deepEqual(t.items().map((it) => it.kind), ['user', 'line']);
  assert.match(t.items()[1].text, /Shift\+Tab/);
  assert.equal(t.conv.snapshot().state.mode, 'idle');
  assert.ok(t.saved.length > 0, 'kept like any sentence');
  // What works there still goes: Claude Code answers it.
  t.conv.submit({ text: '/context' });
  assert.deepEqual(t.claude.procs[0].sent, ['/context']);
});

test('a chat has no commands: a sentence that begins with / is a sentence', () => {
  const t = setup({ loaded: { chat: true }, deps: { chatDir: 'C:\\chat' } });
  assert.equal(t.conv.snapshot().state.chat, true);
  t.conv.submit({ text: '/model' });
  assert.equal(t.claude.procs.length, 1);
});

test('an Html frame goes on the line that called it, and its document is dropped when the line falls off the end', () => {
  const dropped = [];
  const t = setup({ deps: { dropRenders: (ids) => dropped.push(...ids) } });
  t.conv.submit({ text: '畫' });
  const proc = t.claude.procs[0];
  proc.opts.onRow({ type: 'assistant', message: { id: 'm1', content: [{ type: 'tool_use', id: 'toolu_h', name: 'mcp__flaude__Html', input: { html: 'x', title: 'card' } }] } });
  assert.equal(t.conv.attachHtml('toolu_none', { id: 'a'.repeat(48) }), false);
  assert.equal(t.conv.attachHtml('toolu_h', { id: 'a'.repeat(48), title: 'card' }), true);
  assert.equal(t.conv.attachHtml('toolu_h', { read: { errors: 0, line: '800×480' } }), true);
  const line = t.items().find((it) => it.toolId === 'toolu_h');
  assert.deepEqual(line.html, { id: 'a'.repeat(48), title: 'card', read: { errors: 0, line: '800×480' } });
  assert.deepEqual(t.conv.renders(), ['a'.repeat(48)]);
  for (let i = 0; i < 400; i += 1) proc.opts.onRow({ type: 'assistant', message: { id: `n${i}`, content: [{ type: 'tool_use', id: `t${i}`, name: 'Read', input: { file_path: 'a' } }] } });
  assert.deepEqual(dropped, ['a'.repeat(48)]);
  assert.deepEqual(t.conv.renders(), []);
});

test('a command whose output is a test run carries the run, read from the whole output, with the turn\'s run before it', () => {
  const t = setup();
  t.conv.submit({ text: '跑測試' });
  const proc = t.claude.procs[0];
  const call = (id, name) => proc.opts.onRow({ type: 'assistant', message: { id: `m${id}`, content: [{ type: 'tool_use', id, name, input: { command: 'npm test' } }] } });
  const answer = (id, text) => proc.opts.onRow({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content: text }] } });
  const noise = 'x'.repeat(5000);
  call('t1', 'Bash');
  answer('t1', `${noise}\nnot ok 1 - adds\nok 2 - subtracts\n# tests 2\n# pass 1\n# fail 1\n# duration_ms 40\n`);
  call('t2', 'Read');
  answer('t2', '# tests 1\n# pass 1\n# fail 0\n');
  call('t3', 'Bash');
  answer('t3', 'ok 1 - adds\nok 2 - subtracts\n# tests 2\n# pass 2\n# fail 0\n# duration_ms 38\n');
  const runOf = (id) => t.items().find((it) => it.toolId === id).run;
  assert.deepEqual([runOf('t1').failed, runOf('t1').cells, runOf('t1').before], [1, 'fp', undefined], 'the summary past the clipped part is still read');
  assert.equal(runOf('t2'), undefined, 'only what a command printed');
  assert.deepEqual(runOf('t3').before, { passed: 1, failed: 1 });
});

test('a tool\'s result says how long the tool took, from when its line was written', () => {
  const t = setup();
  t.conv.submit({ text: '跑' });
  const proc = t.claude.procs[0];
  proc.opts.onRow({ type: 'assistant', message: { id: 'm1', content: [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'ls' } }] } });
  proc.opts.onRow({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: 'a' }] } });
  const took = t.items().find((it) => it.toolId === 't1').took;
  assert.equal(typeof took, 'number');
  assert.ok(took >= 0 && took < 5000, String(took));
});

test('queue: a sentence that waited notes where its own turn begins, when the turn before went on after it was said', () => {
  const t = setup();
  t.conv.submit({ text: '一' });
  const proc = t.claude.procs[0];
  t.conv.submit({ text: '二' });
  t.claude.reply(proc, 'a', 100);
  const items = t.items();
  const second = items.find((it) => it.kind === 'user' && it.text === '二');
  const answer = items.find((it) => it.kind === 'text' && it.text === 'a');
  assert.equal(second.queued, false);
  assert.equal(second.heardAfter, answer.id, 'the first turn answered after the second sentence was said');
  assert.equal(items.find((it) => it.text === '一').heardAfter, undefined, 'nothing came between: nothing is noted');
});

test('work in a project: the sentence waits for what must come first there, and says what Flaude did meanwhile', async () => {
  let release = null;
  const t = setup({ loaded: { cwd: 'C:\\work\\shop', chat: false }, deps: { beforeRound: () => new Promise((resolve) => { release = resolve; }) } });
  t.conv.submit({ text: '再幫我看一下' });
  assert.equal(t.conv.snapshot().state.mode, 'chat', 'the round is on: a sentence after it waits in line');
  await wait(20);
  assert.deepEqual(t.claude.procs[0].sent, [], 'not handed to claude while an action is writing, or before the picture is taken');
  // The action the person ran from the line ends meanwhile: its card is put in, with what Claude is to be told.
  t.conv.card({ said: '把主色換成紅色', text: 'x' }, '<flaude-action>\nran css-color\n</flaude-action>');
  release();
  assert.ok(await until(() => t.claude.procs[0].sent.length === 1));
  assert.deepEqual(t.claude.procs[0].sent, ['<flaude-action>\nran css-color\n</flaude-action>\n\n再幫我看一下']);
  t.claude.reply(t.claude.procs[0], '好', 100);
  // A wait that fails is no reason to keep the sentence; one that is stopped meanwhile is not sent after all.
  const failing = setup({ loaded: { cwd: 'C:\\work\\shop', chat: false }, deps: { beforeRound: () => Promise.reject(new Error('no')) } });
  failing.conv.submit({ text: '嗨' });
  assert.ok(await until(() => failing.claude.procs[0].sent.length === 1));
  let hold = null;
  const stopped = setup({ loaded: { cwd: 'C:\\work\\shop', chat: false }, deps: { beforeRound: () => new Promise((resolve) => { hold = resolve; }) } });
  stopped.conv.submit({ text: '嗨' });
  await wait(10);
  assert.equal(stopped.conv.stop(), true);
  hold();
  await wait(30);
  assert.deepEqual(stopped.claude.procs[0].sent, [], 'Claude never had it');
  assert.equal(stopped.claude.procs[0].interrupted, false);
  assert.equal(stopped.conv.snapshot().state.mode, 'idle');
  assert.deepEqual(stopped.items().map((it) => [it.kind, Boolean(it.unsent)]), [['user', true], ['line', false]]);
  assert.equal(stopped.conv.lost().text, '嗨', 'Enter on an empty line says it again');
});
