/**
 * A sentence is never lost without a word: which round is whose, what is kept on disk from Enter on,
 * and what a start after a cut-off finds. The first test is the shape of a real loss (a conversation
 * taken over while at work, heavy enough to be relayed).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createConversation } = require('../lib/conversation');
const { createStore } = require('../lib/store');
const { BATON_PROMPT } = require('../lib/relay');
const { tempDir } = require('./fixtures/tmp');

/** A stand-in for a claude that says back each sentence as it takes it up, as the real one does. */
function echoingClaude() {
  const procs = [];
  const spawnClaude = (opts) => {
    const proc = { opts, replays: true, sent: [], uuids: [], closed: false,
      send: (text, images, uuid) => { proc.sent.push(text); proc.uuids.push(uuid); }, interrupt() {}, close() { proc.closed = true; } };
    procs.push(proc);
    return proc;
  };
  let n = 0;
  const hear = (proc, at = proc.uuids.length - 1) => proc.opts.onRow({ type: 'user', isReplay: true, uuid: proc.uuids[at], message: { role: 'user', content: 'x' } });
  const answer = (proc, text, tokens = 1000) => {
    n += 1;
    proc.opts.onRow({ type: 'system', subtype: 'init', session_id: 'x' });
    proc.opts.onRow({ type: 'assistant', message: { id: `msg_${n}`, content: [{ type: 'text', text }], usage: { input_tokens: tokens } } });
    proc.opts.onRow({ type: 'result', is_error: false, result: text });
  };
  return { procs, spawnClaude, hear, answer };
}

function setup({ loaded = {}, store } = {}) {
  const claude = echoingClaude();
  const saved = [];
  const conv = createConversation({
    spawnClaude: claude.spawnClaude, emit: () => {},
    store: store || { load: () => loaded, save: (state) => saved.push(state) },
    others: { ask: () => {}, snapshot: () => ({}), names: () => [], clear: () => {} },
    saveBaton: () => 'baton.md', relayAt: 250000, homeDir: os.tmpdir(),
  });
  return { claude, conv, saved, items: () => conv.snapshot().items, mode: () => conv.snapshot().state.mode };
}

const HEAVY = { cwd: os.tmpdir(), chat: false, sessionId: '5ada80cb-97ae-4de0-a464-c7856d7eb9ff', started: true, turns: 60, baggage: 270000 };

test('a round that ends before the sentence was taken up is not its answer, and no relay starts over it', () => {
  const t = setup({ loaded: HEAVY });
  t.conv.submit({ text: '繼續做下去' });
  const proc = t.claude.procs[0];
  // What the resumed session does first is its own: the round that was cut off ends, with words nobody asked for.
  proc.opts.onRow({ type: 'assistant', message: { id: 'msg_old', content: [{ type: 'text', text: 'No response requested.' }] } });
  proc.opts.onRow({ type: 'result', is_error: false, result: '' });
  assert.equal(t.mode(), 'chat', 'the sentence is still being answered');
  assert.deepEqual(proc.sent, ['繼續做下去'], 'nothing of Flaude\'s own was written into the round');
  assert.deepEqual(t.items().map((it) => it.kind), ['user']);

  t.claude.hear(proc);
  t.claude.answer(proc, '做完了', 270000);
  assert.deepEqual(t.items().map((it) => [it.kind, it.text]), [['user', '繼續做下去'], ['text', '做完了']]);
  assert.equal(t.mode(), 'relay', 'now the round is over, and the relay may begin');
  assert.deepEqual(proc.sent, ['繼續做下去', BATON_PROMPT]);
});

test('the baton is what was written after the request for it was taken up, not the end of another round', () => {
  const t = setup({ loaded: HEAVY });
  t.conv.submit({ text: '嗨' });
  const proc = t.claude.procs[0];
  t.claude.hear(proc);
  t.claude.answer(proc, '好', 270000);
  assert.equal(t.mode(), 'relay');
  // A background task reports in before the request for the baton is read.
  proc.opts.onRow({ type: 'assistant', message: { id: 'msg_bg', content: [{ type: 'text', text: '背景工作做完了，這不是接力棒，但是夠長可以被當成接力棒。' }] } });
  proc.opts.onRow({ type: 'result', is_error: false, result: '' });
  assert.equal(t.claude.procs.length, 1, 'no new conversation was started from that');
  assert.equal(t.mode(), 'relay');
});

test('a sentence is on disk from the moment it is taken, and marked until claude has it', () => {
  const t = setup();
  const id = t.conv.submit({ text: '第一句' });
  const kept = () => t.saved[t.saved.length - 1].items.find((it) => it.id === id);
  assert.ok(t.saved.length > 0, 'saved at once, not at the end of the round');
  assert.equal(kept().unheard, true);
  const second = t.conv.submit({ text: '第二句' });
  assert.equal(t.saved[t.saved.length - 1].items.find((it) => it.id === second).queued, true, 'one that waits its turn is on disk too');
  t.claude.hear(t.claude.procs[0]);
  assert.equal(kept().unheard, false);
  assert.equal(t.saved[t.saved.length - 1].working, id, 'and the round it began is known to be going');
  t.claude.answer(t.claude.procs[0], '好');
  assert.equal(t.saved.some((state) => state.working === '' && state.items.some((it) => it.kind === 'text')), true);
});

test('after a cut-off, what never reached claude is offered again, and a round that was going is said to be cut', () => {
  const dataDir = tempDir('flaude-sentence-');
  const store = createStore(dataDir).forConv('c-cut', { cwd: os.tmpdir(), chat: false });
  const first = setup({ store });
  const heard = first.conv.submit({ text: '做到一半的事' });
  first.claude.hear(first.claude.procs[0]);
  const queued = first.conv.submit({ text: '排隊的那句' });
  // The server is stopped hard here: nothing more is written.

  const next = setup({ store });
  const items = next.items();
  const cut = items.find((it) => it.id === heard);
  const lost = items.find((it) => it.id === queued);
  assert.deepEqual([cut.cut, cut.unsent, lost.unsent, lost.queued], [true, false, true, false]);
  assert.deepEqual(next.conv.lost(), { id: queued, text: '排隊的那句', cut: false });
  assert.equal(next.mode(), 'idle');

  assert.equal(next.conv.resend(queued), true);
  assert.equal(next.conv.resend(queued), false, 'only once');
  assert.deepEqual(next.claude.procs[0].sent, ['排隊的那句']);
  assert.equal(next.items().filter((it) => it.kind === 'user').length, 2, 'the same bubble, not a second one');
  assert.equal(next.conv.lost(), null);
});

test('a sentence its claude ended on before answering is marked cut and may be said again; an answered one is not', () => {
  const t = setup();
  const id = t.conv.submit({ text: '資安健檢：做' });
  const proc = t.claude.procs[0];
  t.claude.hear(proc);
  proc.opts.onExit(1, 'claude.exe 找不到');
  assert.equal(t.mode(), 'idle');
  assert.equal(t.conv.lost(), null, 'nothing says it was lost');
  assert.equal(t.conv.cutStalled(), true);
  assert.deepEqual(t.conv.lost(), { id, text: '資安健檢：做', cut: true });
  assert.equal(t.conv.resend(id), true);

  const fine = setup();
  fine.conv.submit({ text: '嗨' });
  fine.claude.hear(fine.claude.procs[0]);
  fine.claude.answer(fine.claude.procs[0], '好');
  assert.equal(fine.conv.cutStalled(), false);
  assert.equal(fine.conv.lost(), null);
});

test('a round claude begins by itself counts as work, and what it says is kept', () => {
  const t = setup();
  t.conv.submit({ text: '嗨' });
  const proc = t.claude.procs[0];
  t.claude.hear(proc);
  t.claude.answer(proc, '好');
  assert.equal(t.mode(), 'idle');
  const before = t.saved.length;
  proc.opts.onRow({ type: 'assistant', message: { id: 'msg_bg', content: [{ type: 'text', text: '背景工作做完了' }] } });
  assert.equal(t.mode(), 'chat');
  proc.opts.onRow({ type: 'result', is_error: false, result: '背景工作做完了' });
  assert.equal(t.mode(), 'idle');
  assert.ok(t.saved.length > before);
  assert.equal(t.saved[t.saved.length - 1].items.some((it) => it.text === '背景工作做完了'), true);
});

/** The whole app on a port, with a stand-in for claude; `dataDir` given to start again on what another left. */
async function boot(dataDir = tempDir('flaude-sent-')) {
  const http = require('http');
  const { create } = require('../app');
  const procs = [];
  const spawnClaude = (opts) => { const proc = { opts, sent: [], send: (text) => proc.sent.push(text), interrupt() {}, close() {} }; procs.push(proc); return proc; };
  const app = create({ dataDir, spawnClaude, checkClaude: async () => 'ok', detectModels: async () => ({ names: [], ask: async () => '' }),
    sessions: { list: async () => [], load: async () => null }, scout: async () => '' });
  await app.ready;
  const server = http.createServer(app.handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const call = async (url, body) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}${url}`, body === undefined ? undefined
      : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return { status: res.status, body: await res.json() };
  };
  return { call, procs, dataDir, stop: () => { app.close(); server.close(); }, drop: () => server.close() };
}

test('a server stopped hard loses no sentence: the next one lists it as not arrived, and one call says it again', async () => {
  const first = await boot();
  const begun = await first.call('/api/start', { text: '第一句，正在跑' });
  const conv = begun.body.conv;
  const queued = await first.call('/api/send', { conv, text: '排隊的那句' });
  assert.equal(queued.status, 202);
  // Stopped hard: nothing is closed, nothing more is saved.
  first.drop();

  const next = await boot(first.dataDir);
  try {
    const row = (await next.call('/api/list')).body.rows.find((one) => one.id === conv);
    assert.ok(row, 'the conversation begun a moment before the stop is still listed');
    assert.equal(row.lost, queued.body.id);
    assert.equal(row.cut, false);
    assert.equal((await next.call('/api/resend', { conv, item: '' })).status, 400);
    assert.equal((await next.call('/api/resend', { conv: 'c-none', item: queued.body.id })).status, 404);
    const again = await next.call('/api/resend', { conv, item: queued.body.id });
    assert.deepEqual([again.status, again.body.id], [202, queued.body.id]);
    assert.deepEqual(next.procs[0].sent, ['排隊的那句']);
    const after = (await next.call('/api/list')).body.rows.find((one) => one.id === conv);
    assert.equal(after.lost, '');
    assert.equal((await next.call('/api/resend', { conv, item: queued.body.id })).status, 409);
  } finally { next.stop(); first.stop(); }
});

test('every sentence taken or turned away leaves a line: when, which conversation, what came of it, and never its words', async () => {
  const t = await boot();
  try {
    const begun = await t.call('/api/start', { text: '祕密的一句話' });
    await t.call('/api/send', { conv: begun.body.conv, text: '第二句祕密' });
    await t.call('/api/send', { conv: 'c-nosuch', text: '送不到' });
    await t.call('/api/rest', { off: true });
    const lines = fs.readFileSync(path.join(t.dataDir, 'sends.log'), 'utf8').trim().split('\n');
    assert.equal(lines.length, 3);
    assert.match(lines[0], /^\d{4}-\d\d-\d\dT[\d:.]+Z start c-[0-9a-z]+ accepted$/);
    assert.match(lines[1], new RegExp(`send ${begun.body.conv} accepted$`));
    assert.match(lines[2], /send c-nosuch refused 404 /);
    assert.equal(lines.join('\n').includes('祕密'), false);
    assert.equal(lines.join('\n').includes('送不到'), false);
  } finally { t.stop(); }
});

test('a round that is over is not called cut when the server goes away during the relay after it', () => {
  const t = setup({ loaded: HEAVY });
  const id = t.conv.submit({ text: '做完這件事' });
  t.claude.hear(t.claude.procs[0]);
  t.claude.answer(t.claude.procs[0], '做完了', 270000);
  assert.equal(t.mode(), 'relay');
  const last = t.saved[t.saved.length - 1];
  assert.equal(last.working, '', 'the answered round is not the one going any more');
  assert.equal(last.items.some((it) => it.text === '做完了'), true, 'and its answer is on disk before the relay');
  assert.equal(last.items.find((it) => it.id === id).unheard, false);
});

test('the record of sends stays small while the server runs, not only at its start', () => {
  const { createSendLog } = require('../lib/sendlog');
  const dir = tempDir('flaude-sendlog-');
  const log = createSendLog(dir, () => new Date(0), { maxBytes: 2000, checkEvery: 10 });
  for (let n = 0; n < 200; n += 1) log.note({ route: 'send', conv: 'c-a', status: 202 });
  assert.ok(fs.statSync(log.file).size <= 2600, `it grew to ${fs.statSync(log.file).size}`);
  assert.match(fs.readFileSync(log.file, 'utf8').trim().split('\n').pop(), /send c-a accepted$/);
});

test('a sentence said again goes with the pictures it was first said with', () => {
  const dataDir = tempDir('flaude-sentence-');
  const store = createStore(dataDir).forConv('c-pic', { cwd: os.tmpdir(), chat: false });
  const kept = {};
  const held = [];
  const pictures = {
    keepImage: (image) => { const id = `p${Object.keys(kept).length + 1}`; kept[id] = image; return id; },
    holdImage: (id) => held.push(id), freeImage: (id) => held.splice(held.indexOf(id), 1),
    loadImage: (id) => (held.includes(id) ? kept[id] : null),
  };
  const make = () => {
    const procs = [];
    const conv = createConversation({ spawnClaude: (opts) => { const proc = { opts, replays: true, sent: [], send: (text, images, uuid) => { proc.sent.push([text, images]); proc.uuid = uuid; }, interrupt() {}, close() {} }; procs.push(proc); return proc; },
      emit: () => {}, store, others: { ask: () => {}, snapshot: () => ({}), names: () => [], clear: () => {} }, saveBaton: () => 'b.md', relayAt: 250000, homeDir: os.tmpdir(), ...pictures });
    return { conv, procs };
  };
  const PIC = { type: 'image/png', data: 'AAAA' };
  const first = make();
  const id = first.conv.submit({ text: '看這張圖', images: [PIC, PIC] });
  assert.deepEqual(held, ['p1', 'p2'], 'held from the moment the sentence is taken');
  // The server goes away before claude took it up.
  const next = make();
  assert.equal(next.conv.lost().id, id);
  assert.equal(next.conv.resend(id), true);
  assert.deepEqual(next.procs[0].sent, [['看這張圖', [PIC, PIC]]]);
  // Answered: the pictures are not held any longer.
  next.procs[0].opts.onRow({ type: 'user', isReplay: true, uuid: next.procs[0].uuid, message: { role: 'user', content: 'x' } });
  next.procs[0].opts.onRow({ type: 'system', subtype: 'init', session_id: 'x' });
  next.procs[0].opts.onRow({ type: 'assistant', message: { id: 'm1', content: [{ type: 'text', text: '看到了' }], usage: { input_tokens: 10 } } });
  next.procs[0].opts.onRow({ type: 'result', is_error: false, result: '看到了' });
  assert.deepEqual(held, []);

  // A picture that is gone: the sentence still goes, and says what is missing.
  const second = make();
  const other = second.conv.submit({ text: '再一張', images: [PIC] });
  held.length = 0;
  const third = make();
  assert.equal(third.conv.resend(other), true);
  assert.deepEqual(third.procs[0].sent, [['再一張', []]]);
  assert.ok(third.conv.snapshot().items.some((it) => it.kind === 'line' && /圖/.test(it.text)));
});

test('a command Claude Code answers by itself ends its round, and the next sentence goes', () => {
  const t = setup();
  t.conv.submit({ text: '/context' });
  const proc = t.claude.procs[0];
  const next = t.conv.submit({ text: '下一句' });
  // As claude 2.1.347 answers such a line: no user row said back, only that the command began, a made-up answer, the result.
  proc.opts.onRow({ type: 'command_lifecycle', command_uuid: proc.uuids[0], state: 'queued' });
  proc.opts.onRow({ type: 'command_lifecycle', command_uuid: proc.uuids[0], state: 'started' });
  proc.opts.onRow({ type: 'assistant', message: { id: 'synthetic-1', model: '<synthetic>', content: [{ type: 'text', text: 'not available here' }] } });
  proc.opts.onRow({ type: 'result', is_error: false, result: 'not available here' });
  assert.deepEqual(proc.sent.slice(1), ['下一句'], 'the round ended, so the waiting sentence was said');
  assert.equal(t.saved[t.saved.length - 1].items.find((it) => it.id === next).queued, false);
});
