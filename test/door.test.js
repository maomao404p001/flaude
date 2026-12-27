/**
 * The door: the local API other programs use (docs/door.md), exercised over real HTTP through the
 * example client in examples/door-client.js, with a stand-in for claude.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { create } = require('../app');
const { createDoorClient } = require('../examples/door-client');
const { doorEvents, askOf, answerOf } = require('../lib/doorevents');
const { readToken, makeToken } = require('../lib/doortoken');
const { tempDir } = require('./fixtures/tmp');

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40, 1)]).toString('base64');
const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
const until = async (check, ms = 3000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await check()) return true; await wait(15); }
  return false;
};

async function boot({ dataDir = tempDir('flaude-door-') } = {}) {
  const procs = [];
  const spawnClaude = (opts) => {
    const proc = { opts, sent: [], images: [], answered: [], send: (text, images) => { proc.sent.push(text); proc.images.push(images || []); },
      respond: (id, response) => { proc.answered.push([id, response]); }, refuse() {}, control: () => '', interrupt() { proc.stopped = true; }, close() {} };
    procs.push(proc);
    return proc;
  };
  const projects = { list: async () => [{ cwd: dataDir, name: 'shop', at: 2, count: 3 }, { cwd: os.tmpdir(), name: 'Blog', at: 1, count: 1 }, { cwd: os.homedir(), name: 'me', at: 0, count: 0, home: true }] };
  const app = create({ dataDir, spawnClaude, checkClaude: async () => 'ok', projects, running: { list: () => [] },
    detectModels: async () => ({ names: [], ask: async () => '' }), sessions: { list: async () => [], load: async () => null }, scout: async () => '' });
  await app.ready;
  const server = http.createServer(app.handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const door = createDoorClient({ base, tokenFile: path.join(dataDir, 'door.token') });
  const reply = (proc, text) => {
    proc.opts.onRow({ type: 'system', subtype: 'init', session_id: 'x' });
    const id = `m${Math.random()}`;
    [text.slice(0, 2), text.slice(2)].filter(Boolean).forEach((piece) => proc.opts.onRow({ type: 'stream_event', api_message_id: id,
      event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: piece } } }));
    proc.opts.onRow({ type: 'assistant', message: { id, content: [{ type: 'text', text }], usage: { input_tokens: 10 } } });
    proc.opts.onRow({ type: 'result', is_error: false, result: text });
  };
  const stop = () => { app.close(); server.close(); };
  return { door, procs, reply, stop, base, dataDir };
}

test('door: nothing is answered without the token from the data folder, and the token is made once', async () => {
  const t = await boot();
  try {
    const token = fs.readFileSync(path.join(t.dataDir, 'door.token'), 'utf8').trim();
    assert.match(token, /^[0-9a-f]{64}$/);
    assert.equal(readToken(t.dataDir), token, 'read again, it is the same one');
    const bare = await fetch(`${t.base}/door/v1/inbox`);
    assert.equal(bare.status, 401);
    assert.equal((await fetch(`${t.base}/door/v1/inbox`, { headers: { Authorization: `Bearer ${'0'.repeat(64)}` } })).status, 401);
    assert.equal((await fetch(`${t.base}/door/v1/inbox`, { headers: { Authorization: `Bearer ${token}`, Origin: 'http://evil.example' } })).status, 403);
    assert.equal((await fetch(`${t.base}/door/v1/inbox?token=${token}`)).status, 401, 'never in an address');
    assert.equal((await fetch(`${t.base}/door/v1/events`)).status, 401);
    assert.equal((await fetch(`${t.base}/door/v1/nope`, { headers: { Authorization: `Bearer ${token}` } })).status, 404);
    assert.equal((await fetch(`${t.base}/door/v2/inbox`, { headers: { Authorization: `Bearer ${token}` } })).status, 404);
    const hello = await t.door.hello();
    assert.deepEqual([hello.door, hello.ready, typeof hello.flaude, hello.started > 0], [1, true, 'string', true]);
  } finally { t.stop(); }
});

test('door: a conversation is started in the background, as a chat or as work on a project by its name, and its last exchange is read', async () => {
  const t = await boot();
  try {
    const chat = await t.door.start({ text: '晚餐吃什麼' });
    assert.match(chat.conv, /^c-/);
    const work = await t.door.start({ text: '修登入', project: 'SHOP' });
    // Work in a project is handed to claude once the project's picture is taken (lib/actiontool.js ready): a moment later.
    assert.ok(await until(() => t.procs.length === 2 && t.procs[1].sent.length === 1, 10000));
    assert.deepEqual(t.procs.map((proc) => [proc.opts.lean, proc.opts.cwd === t.dataDir, proc.sent[0]]), [[true, false, '晚餐吃什麼'], [false, true, '修登入']]);
    await assert.rejects(t.door.start({ text: 'x', project: 'nosuch' }), /找不到.*nosuch/);
    await assert.rejects(t.door.start({ project: 'shop' }), /沒有內容/);
    t.reply(t.procs[0], '**吃麵。**理由是快。');
    const one = await t.door.conversation(chat.conv);
    assert.deepEqual([one.id, one.kind, one.state, one.said, one.answer, one.ask], [chat.conv, 'chat', 'unread', '晚餐吃什麼', '**吃麵。**理由是快。', null]);
    const inbox = await t.door.inbox();
    assert.deepEqual([inbox.unread, inbox.busy], [1, 1]);
    assert.deepEqual(inbox.rows.map((row) => [row.id, row.kind, row.state, row.project]).sort(), [[chat.conv, 'chat', 'unread', ''], [work.conv, 'work', 'busy', path.basename(t.dataDir)]].sort());
    assert.equal(inbox.rows.find((row) => row.id === chat.conv).lead, '吃麵。理由是快。');
    assert.equal((await t.door.read(chat.conv)).ok, true);
    assert.equal((await t.door.conversation(chat.conv)).state, 'idle');
    assert.deepEqual((await t.door.projects()).projects.map((p) => p.name), ['shop', 'Blog', 'me']);
    await assert.rejects(t.door.conversation('../x'), /代號/);
    await assert.rejects(t.door.conversation('c-nosuch'), /找不到/);
  } finally { t.stop(); }
});

test('door: a sentence is said with pictures and text files, and a turn is stopped', async () => {
  const t = await boot();
  try {
    const { conv } = await t.door.start({ text: '開始' });
    t.reply(t.procs[0], '好');
    const said = await t.door.say({ conv, text: '看這張和這份', images: [{ type: 'image/png', data: PNG }], files: [{ name: 'notes.txt', text: '第一行\n```js\nx\n```' }] });
    assert.equal(said.conv, conv);
    await wait(20);
    assert.equal(t.procs[0].sent[1], '看這張和這份\n\n（附上的檔案 notes.txt）\n````\n第一行\n```js\nx\n```\n````');
    assert.deepEqual(t.procs[0].images[1], [{ type: 'image/png', data: PNG }]);
    assert.deepEqual(await t.door.stop(conv), { stopped: true });
    assert.equal(t.procs[0].stopped, true);
    await assert.rejects(t.door.say({ conv, text: 'x', files: [{ name: '../a', text: 'x' }] }), /檔名/);
    await assert.rejects(t.door.say({ conv, text: 'x', files: [{ name: 'a.bin', text: 7 }] }), /檔案/);
    await assert.rejects(t.door.say({ conv, text: 'x', images: [{ type: 'image/png', data: 'AAAA' }] }), /圖/);
    await assert.rejects(t.door.say({ conv: 'c-nosuch', text: 'x' }), /找不到/);
    await assert.rejects(t.door.say({ conv, text: '' }), /沒有內容/);
  } finally { t.stop(); }
});

test('door: the day is read, a line is written, handed out and finished', async () => {
  const t = await boot();
  try {
    const added = await t.door.dayAdd('報名頁上線');
    await t.door.dayAdd('? 用哪個金流');
    const handed = await t.door.dayHand({ line: added.id, project: 'shop' });
    assert.equal(t.procs[0].opts.cwd, t.dataDir);
    t.reply(t.procs[0], '**結果拿到了：上線了。**\n\n網址在這');
    let day = await t.door.day();
    assert.deepEqual(day.lines.map((line) => [line.kind, line.text, line.state, line.conv, line.lead]),
      [['result', '報名頁上線', 'waiting', handed.conv, '結果拿到了：上線了。'], ['decision', '用哪個金流', 'open', '', '']]);
    assert.deepEqual([day.counts, day.time, day.today], [{ done: 0, total: 2 }, '0m', true]);
    await t.door.dayDone({ line: added.id });
    await t.door.dayDecide({ line: day.lines[1].id, text: '藍新' });
    day = await t.door.day();
    assert.deepEqual([day.counts, day.lines[1].decision], [{ done: 2, total: 2 }, '藍新']);
    await assert.rejects(t.door.dayHand({ line: 'l-nosuch' }), /找不到/);
    await assert.rejects(t.door.dayAdd(''), /寫一行/);
  } finally { t.stop(); }
});

/** A request from claude on the control channel, as lib/control.js reads it. */
const asks = (proc, id, tool, input) => proc.opts.onRow({ type: 'control_request', request_id: id, request: { subtype: 'can_use_tool', tool_name: tool, input, permission_suggestions: [] } });

test('door: what claude asks is read and answered: a permission with yes or no, a question by its options', async () => {
  const t = await boot();
  try {
    const { conv } = await t.door.start({ text: '改檔', project: 'shop' });
    t.procs[0].opts.onRow({ type: 'system', subtype: 'init', session_id: 'x' });
    asks(t.procs[0], 'r1', 'Bash', { command: 'npm test', description: 'run tests' });
    let one = await t.door.conversation(conv);
    assert.deepEqual([one.state, one.ask.id, one.ask.form, one.ask.tool, one.ask.detail], ['asking', 'r1', 'permit', 'Bash', 'npm test']);
    await assert.rejects(t.door.answer({ conv, ask: 'r-other', choice: 'allow' }), /./);
    assert.equal((await t.door.answer({ conv, ask: 'r1', choice: 'allow' })).ok, true);
    assert.deepEqual(t.procs[0].answered[0], ['r1', { behavior: 'allow', updatedInput: { command: 'npm test', description: 'run tests' } }]);
    asks(t.procs[0], 'r2', 'AskUserQuestion', { questions: [{ question: '哪個顏色？', header: '顏色', multiSelect: false, options: [{ label: '紅', description: '熱' }, { label: '藍', description: '冷' }] }] });
    one = await t.door.conversation(conv);
    assert.deepEqual([one.ask.form, one.ask.questions], ['question', [{ question: '哪個顏色？', header: '顏色', multi: false, options: [{ label: '紅', description: '熱' }, { label: '藍', description: '冷' }] }]]);
    await t.door.answer({ conv, ask: 'r2', choice: 'allow', answers: [['藍']] });
    assert.deepEqual(t.procs[0].answered[1][1].updatedInput.answers, { '哪個顏色？': '藍' });
    assert.equal((await t.door.conversation(conv)).ask, null);
    await assert.rejects(t.door.answer({ conv, ask: 'r2', choice: 'maybe' }), /回答/);
  } finally { t.stop(); }
});

test('door: events tell another program what happens: the answer as it comes, a turn finished, waiting on the person, all quiet', async () => {
  const t = await boot();
  const heard = [];
  const stream = t.door.events((event) => heard.push(event));
  try {
    assert.ok(await until(() => heard.some((event) => event.type === 'hello')));
    assert.deepEqual(Object.keys(heard[0].data).sort(), ['door', 'flaude', 'started']);
    const started = await t.door.start({ text: '改檔', project: 'shop' });
    const { conv } = started;
    t.procs[0].opts.onRow({ type: 'system', subtype: 'init', session_id: 'x' });
    asks(t.procs[0], 'r1', 'Bash', { command: 'rm x' });
    assert.ok(await until(() => heard.some((event) => event.type === 'waiting')));
    const waiting = heard.find((event) => event.type === 'waiting').data;
    assert.deepEqual([waiting.conv, waiting.ask.id, waiting.ask.form, waiting.ask.detail], [conv, 'r1', 'permit', 'rm x']);
    await t.door.answer({ conv, ask: 'r1', choice: 'deny', text: '不要刪' });
    t.reply(t.procs[0], '好，沒有刪。');
    assert.ok(await until(() => heard.some((event) => event.type === 'quiet')));
    const kinds = heard.map((event) => event.type);
    assert.ok(kinds.indexOf('answer') < kinds.indexOf('turn') && kinds.indexOf('turn') < kinds.indexOf('quiet'), kinds.join(','));
    assert.deepEqual(heard.find((event) => event.type === 'answer').data, { conv, text: '好，' });
    const turn = heard.find((event) => event.type === 'turn').data;
    assert.deepEqual([turn.conv, turn.answer, turn.kind, typeof turn.name], [conv, '好，沒有刪。', 'work', 'string']);
    // Which sentence a turn answered is said, so a program that said one while another was running knows its own answer.
    assert.equal(turn.sentence, started.id);
    const next = await t.door.say({ conv, text: '再一句' });
    t.reply(t.procs[0], '第二個回答');
    assert.ok(await until(() => heard.filter((event) => event.type === 'turn').length === 2));
    assert.equal(heard.filter((event) => event.type === 'turn')[1].data.sentence, next.id);
    assert.notEqual(next.id, started.id);
    assert.equal(heard.filter((event) => event.type === 'turn').length, 2, 'once for each turn');
    assert.ok(!kinds.includes('snapshot') && !kinds.includes('item'), 'the page\'s own events are not the door\'s');
  } finally { stream.close(); t.stop(); }
});

test('door: a sentence said while claude waits for a yes does not hide the question, and an answer in several blocks is read whole', async () => {
  const t = await boot();
  try {
    const { conv } = await t.door.start({ text: '改檔', project: 'shop' });
    const proc = t.procs[0];
    proc.opts.onRow({ type: 'system', subtype: 'init', session_id: 'x' });
    proc.opts.onRow({ type: 'assistant', message: { id: 'a1', content: [{ type: 'text', text: '先看一下。' }], usage: { input_tokens: 10 } } });
    asks(proc, 'r1', 'Bash', { command: 'npm test' });
    await t.door.say({ conv, text: '順便看 lint' });
    const one = await t.door.conversation(conv);
    assert.deepEqual([one.state, one.ask && one.ask.id, one.answer], ['asking', 'r1', '先看一下。']);
    await t.door.answer({ conv, ask: 'r1', choice: 'allow' });
    proc.opts.onRow({ type: 'assistant', message: { id: 'a2', content: [{ type: 'text', text: '**測試過了。**' }], usage: { input_tokens: 10 } } });
    assert.equal((await t.door.conversation(conv)).answer, '先看一下。\n\n**測試過了。**');
    assert.match((await t.door.conversation(conv)).sentence, /^i/, 'the sentence being answered, as say and start name it');
  } finally { t.stop(); }
});

test('door events: quiet is not told while a sentence still waits its turn', () => {
  const told = [];
  const door = doorEvents({ tell: (type) => told.push(type), row: () => ({ id: 'c-1', name: 'n', chat: true, answer: 'a' }), ask: () => null });
  door.onEvent('conv', { id: 'c-1', mode: 'chat', asking: 0, queued: 1 });
  door.onEvent('conv', { id: 'c-1', mode: 'idle', asking: 0, queued: 1 });
  assert.deepEqual(told, ['turn']);
  door.onEvent('conv', { id: 'c-1', mode: 'chat', asking: 0, queued: 0 });
  door.onEvent('conv', { id: 'c-1', mode: 'idle', asking: 0, queued: 0 });
  assert.deepEqual(told, ['turn', 'turn', 'quiet']);
  assert.equal(answerOf([{ kind: 'user', text: 'a' }, { kind: 'text', text: '一' }, { kind: 'tool' }, { kind: 'text', text: '二' }, { kind: 'user', text: 'b', queued: true }]), '一\n\n二');
  assert.equal(answerOf([{ kind: 'text', text: '舊' }, { kind: 'user', text: 'a' }]), '');
});

test('door client: the event stream comes back after the connection is cut, not only after a clean end', async () => {
  let hits = 0;
  const server = http.createServer((req, res) => {
    hits += 1;
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    res.write(`event: hello\ndata: {"n":${hits}}\n\n`);
    if (hits === 1) setTimeout(() => req.socket.destroy(), 20);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const heard = [];
  const downs = [];
  const stream = createDoorClient({ base: `http://127.0.0.1:${server.address().port}`, token: 'a'.repeat(64) }).events((event) => heard.push(event.data.n), { retryMs: 30, onDown: () => downs.push(1) });
  try {
    assert.ok(await until(() => heard.length === 2), `heard ${heard}`);
    assert.equal(downs.length, 1, 'one drop is told once');
  } finally { stream.close(); server.closeAllConnections(); server.close(); }
});

test('door token: one that another start has just written is taken, not written over', () => {
  const dir = tempDir('flaude-tok-');
  const first = readToken(dir);
  const mode = fs.statSync(path.join(dir, 'door.token')).mode;
  assert.equal(readToken(dir), first);
  fs.writeFileSync(path.join(dir, 'door.token'), 'not a token');
  const second = readToken(dir);
  assert.match(second, /^[0-9a-f]{64}$/);
  assert.notEqual(second, first, 'a broken one is replaced');
  assert.ok(mode > 0);
  assert.equal(makeToken(dir, () => first), second, 'the file was there first: its token is the one');
});

test('door events: the four-hour check is told once when it comes due, and a question is described for a program', () => {
  const told = [];
  const door = doorEvents({ tell: (type, data) => told.push([type, data]), row: () => ({ id: 'c-1', name: 'n', chat: true, answer: 'a' }), ask: () => null });
  door.onEvent('day', { ms: 1, done: 0, total: 2, due: 0 });
  door.onEvent('day', { ms: 2, done: 1, total: 2, due: 4 });
  door.onEvent('day', { ms: 3, done: 1, total: 2, due: 4 });
  door.onEvent('day', { ms: 3, done: 1, total: 2, due: 0 });
  door.onEvent('day', { ms: 9, done: 1, total: 2, due: 8 });
  assert.deepEqual(told, [['check', { hours: 4, done: 1, total: 2 }], ['check', { hours: 8, done: 1, total: 2 }]]);
  // A conversation that was idle all along and is only renamed or read is not a turn.
  door.onEvent('conv', { id: 'c-1', mode: 'idle', asking: 0 });
  door.onEvent('conv', { id: 'c-1', mode: 'chat', asking: 0 });
  door.onEvent('conv', { id: 'c-1', mode: 'chat', asking: 0 });
  door.onEvent('conv', { id: 'c-1', mode: 'idle', asking: 0 });
  door.onEvent('conv', { id: 'c-1', mode: 'idle', asking: 0 });
  assert.deepEqual(told.slice(2).map(([type]) => type), ['turn', 'quiet']);
  // The answer comes as its blocks begin and grow; a block after the first (after a tool) is a new paragraph.
  const from = told.length;
  door.onEvent('conv', { id: 'c-1', mode: 'chat', asking: 0 });
  door.onEvent('item', { conv: 'c-1', item: { kind: 'text', text: '先看' } });
  door.onEvent('delta', { conv: 'c-1', id: 'i1', text: '一下' });
  door.onEvent('item', { conv: 'c-1', item: { kind: 'tool', text: '' } });
  door.onEvent('item', { conv: 'c-1', item: { kind: 'text', text: '好了' } });
  door.onEvent('conv', { id: 'c-1', mode: 'idle', asking: 0 });
  door.onEvent('item', { conv: 'c-1', item: { kind: 'text', text: '下一輪' } });
  assert.deepEqual(told.slice(from).filter(([type]) => type === 'answer').map(([, data]) => data.text), ['先看', '一下', '\n\n好了', '下一輪']);
  assert.deepEqual(askOf([{ kind: 'ask', askId: 'a', state: 'allowed', form: 'permit', tool: 'Bash' }, { kind: 'ask', askId: 'b', state: 'open', form: 'plan', tool: 'ExitPlanMode', plan: '一、二' }]),
    { id: 'b', form: 'plan', tool: 'ExitPlanMode', summary: '', detail: '', always: '', plan: '一、二', questions: [] });
  assert.equal(askOf([]), null);
});

test('door: a piece of work handed over is told when it begins, waits and is done, and is taken or vetoed through the door', async () => {
  const t = await boot();
  const heard = [];
  const stream = t.door.events((event) => heard.push(event));
  const page = (url, body) => fetch(`${t.base}${url}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then((res) => res.json());
  try {
    assert.ok(await until(() => heard.some((event) => event.type === 'hello')));
    const { id: conv } = await page('/api/new', { cwd: t.dataDir });
    await page('/api/send', { conv, text: '報表加匯出', job: true });
    assert.ok(await until(() => t.procs.length === 1 && t.procs[0].sent.length === 1, 10000));
    const jobs = () => heard.filter((event) => event.type === 'job').map((event) => event.data);
    assert.ok(await until(() => jobs().length === 1));
    assert.deepEqual([jobs()[0].conv, jobs()[0].job.state, jobs()[0].words], [conv, 'run', '']);
    // It stops on something that cannot be undone: told once, with the question.
    t.reply(t.procs[0], '目的：報表可以匯出\n我自己決定：檔名用日期（好排序）\n要刪掉正式環境的舊報表，可以嗎？');
    assert.ok(await until(() => jobs().length === 2));
    const waits = jobs()[1];
    assert.deepEqual([waits.job.state, waits.job.goal, waits.job.decisions], ['wait', '報表可以匯出', [{ text: '檔名用日期（好排序）', vetoed: false }]]);
    assert.match(waits.words, /正式環境/);
    // A yes said through the door: the work goes on, and its end is told with what it checked.
    await t.door.say({ conv, text: '可以' });
    assert.ok(await until(() => t.procs[0].sent.length === 2, 10000));
    t.reply(t.procs[0], '做完：\n✓ 有匯出按鈕\n✗ 大檔還沒分批');
    assert.ok(await until(() => jobs().length === 3));
    assert.deepEqual([jobs()[2].job.state, jobs()[2].job.done], ['review', [{ text: '✓ 有匯出按鈕', ok: true }, { text: '✗ 大檔還沒分批', ok: false }]]);
    assert.equal((await t.door.conversation(conv)).job.state, 'review');
    await assert.rejects(t.door.job(conv, 'veto', 9), /找不到那個決定/);
    await assert.rejects(t.door.job(conv, 'nope'), /不知道/);
    await assert.rejects(t.door.job('c-nosuch', 'take'), /找不到/);
    await t.door.job(conv, 'veto', 0);
    assert.ok(await until(() => t.procs[0].sent.length === 3, 10000));
    assert.match(t.procs[0].sent[2], /否決.*檔名用日期/);
    assert.deepEqual((await t.door.conversation(conv)).job.decisions, [{ text: '檔名用日期（好排序）', vetoed: true }]);
    t.reply(t.procs[0], '做完：\n✓ 改用流水號');
    assert.ok(await until(() => jobs().length === 4));
    assert.equal((await t.door.job(conv, 'take')).ok, true);
    assert.equal((await t.door.conversation(conv)).job, null, 'taken: no longer a piece of work');
    // Taken, its tile goes; it waits on the board under 今天收下的, with what it came to.
    const row = (await fetch(`${t.base}/api/list`).then((res) => res.json())).rows.find((one) => one.id === conv);
    assert.deepEqual([row.open, row.receipt.goal, row.receipt.ok, row.receipt.n], [false, '報表可以匯出', 1, 1]);
    assert.equal(require('../public/preview.js').trayOf(row), 'taken');
  } finally { stream.close(); t.stop(); }
});

test('door events: a piece of work that waits is told with the end of a long answer, and a list it checked only while it is done', () => {
  const told = [];
  const long = `${'分析'.repeat(1200)}\n要刪掉正式環境的舊報表，可以嗎？`;
  const door = doorEvents({ tell: (type, data) => told.push([type, data]), row: () => ({ id: 'c-1', name: 'n', chat: false, answer: long }), ask: () => null });
  const job = (state, over = {}) => ({ state, goal: 'g', criteria: [], not: '', decisions: [], vetoed: [], acts: 1, auto: 0, workMs: 0, done: [{ text: '✓ a', ok: true }], ...over });
  door.onEvent('conv', { id: 'c-1', mode: 'chat', asking: 0, job: job('run') });
  door.onEvent('conv', { id: 'c-1', mode: 'idle', asking: 0, job: job('wait') });
  const waits = told.filter(([type]) => type === 'job').map(([, data]) => data);
  assert.deepEqual(waits.map((one) => one.job.state), ['run', 'wait']);
  assert.match(waits[1].words, /可以嗎？$/);
  assert.ok(waits[1].words.length <= 1500);
  assert.equal(waits[1].job.done, null, 'not done: no list');
  door.onEvent('conv', { id: 'c-1', mode: 'idle', asking: 0, job: job('review') });
  assert.deepEqual(told.filter(([type]) => type === 'job').pop()[1].job.done, [{ text: '✓ a', ok: true }]);
});
