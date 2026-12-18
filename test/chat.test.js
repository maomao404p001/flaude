const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createConversation } = require('../lib/conversation');
const { claudeArgs, BASE_ARGS } = require('../lib/claude');
const { createScout, withContext, lookupHooks, LEAN_ARGS } = require('../lib/chat');
const { tempDir } = require('./fixtures/tmp');

const ID = '11111111-2222-3333-4444-555555555555';
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function setup(extra = {}) {
  const procs = [];
  const spawnClaude = (opts) => {
    const proc = { opts, sent: [], closed: false, send: (text) => proc.sent.push(text), interrupt() {}, close: () => { proc.closed = true; } };
    procs.push(proc);
    return proc;
  };
  const finish = (proc) => {
    proc.opts.onRow({ type: 'system', subtype: 'init', session_id: 'x' });
    proc.opts.onRow({ type: 'result', is_error: false, result: 'ok' });
  };
  const saved = [];
  const conv = createConversation({
    spawnClaude,
    emit: () => {},
    store: { load: () => extra.loaded || {}, save: (state) => saved.push(state) },
    others: { ask: () => {}, snapshot: () => ({}), clear: () => {}, names: () => [] },
    saveBaton: () => 'baton.md',
    relayAt: 250000,
    homeDir: 'C:\\home',
    chatDir: 'C:\\data\\chat',
    ...extra.deps,
  });
  return { conv, procs, finish, saved };
}

test('lean arguments are added only when asked for, and the work arguments stay as they were', () => {
  assert.deepEqual(claudeArgs({ sessionId: ID }), BASE_ARGS.concat(['--session-id', ID]));
  const lean = claudeArgs({ sessionId: ID, lean: true, promptFile: 'C:\\x\\chat-prompt.md' });
  assert.deepEqual(lean, BASE_ARGS.concat(LEAN_ARGS, ['--append-system-prompt-file', 'C:\\x\\chat-prompt.md', '--session-id', ID]));
  assert.ok(lean.includes('--strict-mcp-config') && lean.includes('--disable-slash-commands'));
  assert.equal(lean[lean.indexOf('--setting-sources') + 1], 'project');
  assert.ok(!lean.includes('--bare') && !lean.includes('--model'));
});

test('another model is named only when asked for, and only a model name is taken', () => {
  assert.deepEqual(claudeArgs({ resume: ID, model: 'opus' }), BASE_ARGS.concat(['--model', 'opus', '--resume', ID]));
  assert.deepEqual(claudeArgs({ resume: ID, model: 'claude-opus-5-5[1m]' }).slice(-4), ['--model', 'claude-opus-5-5[1m]', '--resume', ID]);
  ['opus & calc', '--bare', 'a', 'x"y'].forEach((model) => assert.throws(() => claudeArgs({ resume: ID, model }), /model/, model));
});

test('a new Flaude starts in chat: claude runs lean, in the chat folder, not in the home folder', () => {
  const t = setup();
  assert.equal(t.conv.snapshot().state.chat, true);
  t.conv.submit({ text: '嗨' });
  assert.equal(t.procs[0].opts.cwd, 'C:\\data\\chat');
  assert.equal(t.procs[0].opts.lean, true);
  assert.deepEqual(t.procs[0].sent, ['嗨']);
});

test('what the scout found goes in front of the sentence for claude, and the person still sees only their own sentence', async () => {
  const seen = [];
  const t = setup({ deps: { scout: async (job) => { seen.push(job); return '[lookup] shop 在跑'; } } });
  t.conv.submit({ text: 'shop 怎樣' });
  assert.deepEqual(t.procs[0].sent, []);
  await wait(5);
  assert.equal(t.procs[0].sent.length, 1);
  assert.equal(t.procs[0].sent[0], withContext('[lookup] shop 在跑', 'shop 怎樣'));
  assert.ok(t.procs[0].sent[0].endsWith('shop 怎樣'));
  assert.equal(seen[0].sentence, 'shop 怎樣');
  assert.match(seen[0].sessionId, /^[0-9a-f-]{36}$/);
  assert.deepEqual(t.conv.snapshot().items.map((it) => it.text), ['shop 怎樣']);
});

test('a scout that fails or finds nothing does not hold the sentence back', async () => {
  const failing = setup({ deps: { scout: async () => { throw new Error('boom'); } } });
  failing.conv.submit({ text: '一' });
  await wait(5);
  assert.deepEqual(failing.procs[0].sent, ['一']);
  const empty = setup({ deps: { scout: async () => '' } });
  empty.conv.submit({ text: '二' });
  await wait(5);
  assert.deepEqual(empty.procs[0].sent, ['二']);
});

test('picking a folder leaves chat for a full conversation there, and going back to chat is a new lean one', () => {
  const t = setup();
  t.conv.submit({ text: '嗨' });
  t.finish(t.procs[0]);
  assert.equal(t.conv.setCwd('C:\\proj'), true);
  assert.equal(t.procs[0].closed, true);
  assert.equal(t.conv.snapshot().state.chat, false);
  t.conv.submit({ text: '做事' });
  assert.equal(t.procs[1].opts.cwd, 'C:\\proj');
  assert.equal(Boolean(t.procs[1].opts.lean), false);
  assert.equal(t.procs[1].opts.resume, undefined);
  t.finish(t.procs[1]);
  assert.equal(t.conv.setChat(), true);
  assert.equal(t.conv.snapshot().state.chat, true);
  t.conv.submit({ text: '聊' });
  assert.equal(t.procs[2].opts.cwd, 'C:\\data\\chat');
  assert.equal(t.procs[2].opts.lean, true);
  assert.equal(t.procs[2].opts.resume, undefined);
  assert.equal(t.saved.at(-1).chat, true);
});

test('the scout is not asked in a work conversation', async () => {
  let asked = 0;
  const t = setup({ deps: { scout: async () => { asked += 1; return 'x'; } } });
  t.conv.setCwd('C:\\proj');
  t.conv.submit({ text: '做事' });
  await wait(5);
  assert.equal(asked, 0);
  assert.deepEqual(t.procs[0].sent, ['做事']);
});

test('switching to chat is refused while claude is answering', () => {
  const t = setup();
  t.conv.setCwd('C:\\proj');
  t.conv.submit({ text: '做事' });
  assert.equal(t.conv.setChat(), false);
  assert.equal(t.conv.snapshot().state.chat, false);
});

test('a conversation saved before chat existed stays a work conversation in its folder', () => {
  const t = setup({ loaded: { cwd: 'C:\\old', sessionId: ID, started: true, items: [] } });
  assert.equal(t.conv.snapshot().state.chat, false);
  t.conv.submit({ text: '接著' });
  assert.equal(t.procs[0].opts.cwd, 'C:\\old');
  assert.equal(t.procs[0].opts.resume, ID);
  assert.equal(Boolean(t.procs[0].opts.lean), false);
});

test('without a chat folder there is no chat mode at all', () => {
  const t = setup({ deps: { chatDir: undefined } });
  assert.equal(t.conv.snapshot().state.chat, false);
  assert.equal(t.conv.setChat(), false);
});

test('the scout runs each hook with the sentence on stdin, joins what they print, and skips missing or slow ones', async () => {
  const dir = tempDir('flaude-scout-');
  const echo = path.join(dir, 'echo.cjs');
  const slow = path.join(dir, 'slow.cjs');
  const broken = path.join(dir, 'broken.cjs');
  fs.writeFileSync(echo, "const i = JSON.parse(require('fs').readFileSync(0, 'utf8')); process.stdout.write(`got ${i.prompt} in ${i.cwd} for ${i.session_id}\\n`);");
  fs.writeFileSync(slow, "setTimeout(() => process.stdout.write('late'), 30000);");
  fs.writeFileSync(broken, "process.stdout.write('half'); process.exit(3);");
  // Room for node to start on a busy machine (a full run starts many at once); the slow hook is far past it.
  const scout = createScout({ hooks: [echo, path.join(dir, 'missing.cjs'), slow, broken], home: 'C:\\home', timeoutMs: 5000 });
  const started = Date.now();
  const found = await scout({ sentence: '嗨', sessionId: ID });
  assert.equal(found, `got 嗨 in C:\\home for ${ID}`);
  assert.ok(Date.now() - started < 15000, 'the slow one is not waited for');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('withContext leaves a sentence alone when there is nothing to add', () => {
  assert.equal(withContext('', '嗨'), '嗨');
  assert.equal(withContext('  \n', '嗨'), '嗨');
});

test('a reopened chat shows what was typed, not the lookup that was put in front of it', () => {
  const { typedText, summarize } = require('../lib/sessions');
  const { stripContext } = require('../lib/chat');
  const sent = withContext('[lookup] shop 在跑\n<b>x</b>', 'shop 怎樣');
  assert.equal(stripContext(sent), 'shop 怎樣');
  assert.equal(stripContext('嗨'), '嗨');
  const row = { type: 'user', cwd: 'C:\\data\\chat', message: { role: 'user', content: sent } };
  assert.equal(typedText(row), 'shop 怎樣');
  assert.equal(summarize([row]).title, 'shop 怎樣');
});

test('lookup hooks are the person\'s own: named in a setting or in a file in the data folder, none when neither is there', () => {
  const dir = tempDir('flaude-hooks-');
  assert.deepEqual(lookupHooks({ dataDir: dir }), []);
  assert.deepEqual(lookupHooks({ dataDir: dir, setting: ['a.js', ' b.cjs ', ''].join(path.delimiter) }), ['a.js', 'b.cjs']);
  fs.writeFileSync(path.join(dir, 'lookup-hooks.json'), JSON.stringify(['c.js', 7, 'a.js']));
  assert.deepEqual(lookupHooks({ dataDir: dir, setting: 'a.js' }), ['a.js', 'c.js']);
  fs.writeFileSync(path.join(dir, 'lookup-hooks.json'), 'not json');
  assert.deepEqual(lookupHooks({ dataDir: dir }), []);
});
