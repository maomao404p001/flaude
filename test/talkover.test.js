/**
 * 帶去聊, the other direction of the handoff: a work conversation writes where it stands, a lean chat
 * opens beside it with only that, and what the chat comes to goes back into the same work conversation.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const Job = require('../lib/job');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createWorkspace } = require('../lib/workspace');
const { createStore } = require('../lib/store');
const { createOthers } = require('../lib/others');
const { HANDOFF_PROMPT, TALK_PROMPT, BACK_PROMPT, talkSentence, backSentence } = require('../lib/handoff');
const { carryRows } = require('../public/projects.js');
const { tempDir } = require('./fixtures/tmp');

const UUID = '11111111-2222-3333-4444-555555555555';

function setup(dataDir = tempDir('flaude-talk-'), outside = { list: [] }) {
  let n = 0;
  let clock = 1000;
  const procs = [];
  const spawnClaude = (opts) => { const proc = { opts, sent: [], send(text) { proc.sent.push(text); }, interrupt() {}, close() {} }; procs.push(proc); return proc; };
  const make = () => createWorkspace({ store: createStore(dataDir), emit: () => {}, others: createOthers({ emit: () => {} }), spawnClaude, relayAt: 250000,
    homeDir: 'C:\\home', chatDir: 'C:\\data\\chat', saveBaton: () => 'b.md', sessions: { list: async () => [], load: async () => null },
    running: { list: () => outside.list }, newId: () => UUID,
    newConvId: () => { n += 1; return `c-t${n}`; }, now: () => { clock += 1000; return clock; }, keepImage: () => 'i', saveDelayMs: 0, handoffTimeoutMs: 40 });
  const reply = (proc, text, usage = { input_tokens: 10 }) => {
    proc.opts.onRow({ type: 'system', subtype: 'init', session_id: 'x' });
    proc.opts.onRow({ type: 'assistant', message: { id: `m${clock += 1}`, content: [{ type: 'text', text }], usage } });
    proc.opts.onRow({ type: 'result', is_error: false, result: text });
  };
  return { ws: make(), make, procs, reply, outside };
}

/** Two processes on the session in a terminal: more than Flaude's own could account for. */
const inTerminal = () => [4242, 4243].map((pid) => ({ pid, id: UUID, cwd: 'C:\\code\\shop', name: '', status: 'idle', at: 5, started: 5 }));

const WHERE = '在做：把首頁的快取從六十秒改成可以設定。做到：router.js 改好了，測試還沒寫。想問：設定放環境變數還是設定檔。';
const CAME_TO = '結論：放設定檔，預設六十秒。理由是環境變數在這個專案已經太多。下一步：加 cache.json 的讀取和一個測試。';

/** A work tile with one round behind it, and the chat that was opened from it. */
async function talking(t) {
  const work = t.ws.newTile({ cwd: 'C:\\code\\shop' });
  await t.ws.send(work, { text: '把快取改成可以設定' });
  t.reply(t.procs[0], '改好 router.js 了。', { input_tokens: 180000 });
  const going = t.ws.handoff(work);
  assert.equal(t.ws.snapshot().convs[work].mode, 'pack');
  assert.equal(t.procs[0].sent[1], TALK_PROMPT);
  t.reply(t.procs[0], WHERE);
  const made = await going;
  return { work, chat: made.id };
}

test('talk over: a work conversation writes where it stands, and a lean chat opens beside it with only that', async () => {
  const t = setup();
  const { work, chat } = await talking(t);
  const snap = t.ws.snapshot();
  assert.deepEqual([snap.tiles.slice(-2), snap.focus], [[work, chat], chat]);
  const name = snap.convs[work].name;
  assert.deepEqual([snap.convs[chat].chat, snap.convs[chat].fromWork, snap.convs[chat].name], [true, work, name]);
  assert.deepEqual(snap.items[chat].map((item) => item.kind), ['line', 'user']);
  assert.equal(snap.items[chat][0].text, `從做事帶來 · 做了 1 回合、行李 18 萬，只帶 ${WHERE.length} 字過來`);
  assert.equal(snap.items[chat][1].text, talkSentence(name, WHERE));
  assert.deepEqual([t.procs[1].opts.lean, t.procs[1].sent[0]], [true, talkSentence(name, WHERE)]);
  const there = snap.items[work];
  assert.deepEqual([there[there.length - 1].kind, there[there.length - 1].text], ['line', '已帶去聊 · 有結論在那一格按 Alt+G 帶回來']);
  assert.deepEqual([snap.convs[work].turns, snap.convs[work].mode], [1, 'idle'], 'the round nobody saw is not a turn of the work');
  // The chat cannot see the project: the question put to the work conversation says so.
  assert.match(TALK_PROMPT, /看不到/);
  assert.match(TALK_PROMPT, /不要用任何工具/);
});

test('talk over: what the chat comes to goes back into the same work conversation, not a new one', async () => {
  const t = setup();
  const { work, chat } = await talking(t);
  t.reply(t.procs[1], '我會放設定檔。');
  const going = t.ws.handoff(chat, '', { back: true });
  assert.equal(t.procs[1].sent[1], BACK_PROMPT);
  t.reply(t.procs[1], CAME_TO);
  const done = await going;
  assert.equal(done.id, work);
  const snap = t.ws.snapshot();
  assert.equal(snap.focus, work);
  assert.equal(Object.keys(snap.convs).length, 3, 'the first chat tile, the work and the chat: nothing new was made');
  const there = snap.items[work];
  assert.deepEqual(there.slice(-2).map((item) => [item.kind, item.text]), [['line', `從聊天帶回來 · 只帶 ${CAME_TO.length} 字`], ['user', backSentence(CAME_TO)]]);
  assert.equal(t.procs[0].sent[2], Job.sentence(backSentence(CAME_TO)), 'handed over whole (lib/job.js)');
  const here = snap.items[chat];
  assert.equal(here[here.length - 1].text, `已帶回 ${snap.convs[work].name} 那一格`);
  // Taken to another project instead, it is the first handoff as it always was.
  t.reply(t.procs[0], '好。');
  const other = t.ws.handoff(chat, 'C:\\code\\blog');
  assert.equal(t.procs[1].sent[2], HANDOFF_PROMPT);
  t.reply(t.procs[1], CAME_TO);
  const elsewhere = await other;
  assert.equal(elsewhere.error, undefined);
  assert.equal(t.ws.snapshot().convs[elsewhere.id].cwd, 'C:\\code\\blog');
});

test('talk over: only from work that has done something and is quiet; going back needs the work still there', async () => {
  const t = setup();
  const work = t.ws.newTile({ cwd: 'C:\\code\\shop' });
  assert.deepEqual(await t.ws.handoff(work), { error: '先做幾句，再帶去聊' });
  await t.ws.send(work, { text: '改' });
  assert.deepEqual(await t.ws.handoff(work), { error: '等它答完，再帶去聊' });
  t.reply(t.procs[0], '好了');
  const going = t.ws.handoff(work);
  t.reply(t.procs[0], 'ok');
  assert.match((await going).error, /沒有整理成功/);
  assert.equal(Object.keys(t.ws.snapshot().convs).length, 2, 'no chat was opened');
  const again = t.ws.handoff(work);
  t.reply(t.procs[0], WHERE);
  const chat = (await again).id;
  assert.deepEqual(await t.ws.handoff('c-t1', '', { back: true }), { error: '這場聊天不是從做事帶來的' });
  assert.equal(t.ws.snapshot().convs[chat].fromWork, work);
  assert.deepEqual(await t.ws.handoff('c-t1', ''), { error: '沒有資料夾' });
});

test('talk over: a conversation that is open in a terminal is not asked for anything from here, going or coming back', async () => {
  const t = setup();
  const work = t.ws.newTile({ cwd: 'C:\\code\\shop' });
  await t.ws.send(work, { text: '改' });
  t.reply(t.procs[0], '好了');
  t.outside.list = inTerminal();
  assert.match((await t.ws.handoff(work)).error, /終端機/);
  assert.equal(t.procs[0].sent.length, 1, 'nothing was sent to it');
  t.outside.list = [];
  const going = t.ws.handoff(work);
  t.reply(t.procs[0], WHERE);
  const chat = (await going).id;
  t.reply(t.procs[1], '放設定檔');
  // It is picked up in a terminal while the chat is still writing its conclusion.
  const back = t.ws.handoff(chat, '', { back: true });
  t.outside.list = inTerminal();
  t.reply(t.procs[1], CAME_TO);
  assert.match((await back).error, /終端機/);
  assert.equal(t.procs[0].sent.length, 2, 'the conclusion was not sent into a conversation someone else is running');
  assert.equal(t.ws.snapshot().items[work].some((item) => item.kind === 'user' && item.text.includes('帶回來的結論')), false);
});

test('talk over: where the chat came from is kept across a restart', async () => {
  const t = setup();
  const { work, chat } = await talking(t);
  t.ws.shutdown();
  assert.equal(t.make().snapshot().convs[chat].fromWork, work);
});

test('talk over: Alt+G in such a chat offers the work it came from first, then the projects', () => {
  const projects = [{ cwd: 'C:\\code\\shop', name: 'shop', at: 5, count: 2 }, { cwd: 'C:\\code\\blog', name: 'blog', at: 4, count: 1 }];
  const back = { id: 'c-t2', name: 'shop', cwd: 'C:\\code\\shop' };
  assert.deepEqual(carryRows(projects, '', back).map((row) => [row.kind || 'project', row.name]), [['back', 'shop'], ['project', 'shop'], ['project', 'blog']]);
  assert.deepEqual(carryRows(projects, 'blo', back).map((row) => row.name), ['blog'], 'typing looks for a project');
  assert.deepEqual(carryRows(projects, '', null).map((row) => row.kind || 'project'), ['project', 'project']);
});

test('好，交給它做完 in a work tile: the work goes on in a tile beside it with all that was said, and this one stays to talk in', async () => {
  const t = setup();
  const work = t.ws.newTile({ cwd: 'C:\\code\\shop' });
  await t.ws.send(work, { text: '首頁要快一點' });
  t.reply(t.procs[0], '我可以把快取改成可以設定。要我做嗎？');
  assert.equal(t.ws.setPermission(work, 'plan').ok, true);
  assert.ok((await t.ws.handOver(work, { text: '  ' })).error, 'nothing to hand over');
  const made = await t.ws.handOver(work, { text: '好' });
  assert.match((await t.ws.handOver(work, { text: '好' })).error, /已經交辦過了/, 'a second press (another tab) does not start the same work twice');
  const snap = t.ws.snapshot();
  assert.deepEqual([snap.tiles.includes(made.id), snap.focus], [true, work], 'beside it, and the focus stays where the talk is');
  assert.deepEqual([snap.convs[made.id].cwd, snap.convs[made.id].chat, snap.convs[made.id].job.state], ['C:\\code\\shop', false, 'run']);
  const goes = t.procs[t.procs.length - 1];
  assert.deepEqual([goes.opts.resume, goes.opts.fork], [UUID, true], 'it goes on from this conversation, under a new id');
  assert.ok(goes.sent[0].startsWith('好\n\n（Flaude 交辦'));
  assert.equal(snap.convs[work].job, null, 'nothing is handed over here');
  assert.deepEqual([snap.convs[made.id].permMode, snap.convs[work].permMode], ['plan', 'plan'], 'the tile\'s permission mode goes with the work');
  const card = snap.items[work].pop();
  assert.deepEqual([card.kind, card.to, card.state], ['handed', made.id, 'run'], 'a 交辦卡 stands where the talk is');
  assert.ok((await t.ws.handOver('c-none', { text: '好' })).error);
});

test('handed over beside: Claude in the first tile is told so with the next sentence, and hears what it came to once it is taken', async () => {
  const t = setup();
  const work = t.ws.newTile({ cwd: 'C:\\code\\shop' });
  await t.ws.send(work, { text: '首頁要快一點' });
  t.reply(t.procs[0], '我可以把快取改成可以設定。要我做嗎？');
  const made = await t.ws.handOver(work, { text: '好' });
  const beside = t.procs[t.procs.length - 1];
  await t.ws.send(work, { text: '那登入頁呢' });
  const said = t.procs[0].sent.pop();
  assert.match(said, /^（Flaude 自動附註[^）]*已經交給旁邊另一格/, 'told in front of the next sentence');
  assert.ok(said.endsWith('那登入頁呢'));
  t.reply(t.procs[0], '登入頁也可以。');
  t.reply(beside, '目的：首頁快取可設定\n\n做完是：\n1. 可以設定秒數\n2. 有測試\n\n進度：✓ 1');
  const going = t.ws.snapshot().items[work].find((item) => item.kind === 'handed');
  assert.deepEqual([going.goal, going.criteria, going.progress, going.state], ['首頁快取可設定', ['可以設定秒數', '有測試'], [1], 'run'], 'the card ticks as the work goes');
  t.reply(beside, '做完：\n1. ✓ 可以設定秒數（測試 3/3）\n2. ✓ 有測試\n\n給 Jeff\n改了什麼：首頁快取秒數可以設定\n感覺得到：不用\n要你做：不用');
  assert.equal(t.ws.snapshot().convs[made.id].job.state, 'review');
  const done = t.ws.snapshot().items[work].find((item) => item.kind === 'handed');
  assert.deepEqual([done.state, done.card && done.card.what], ['review', '首頁快取秒數可以設定'], 'done: what it came to, in plain words');
  assert.deepEqual(await t.ws.jobAct(made.id, 'take'), { ok: true });
  assert.equal(t.ws.snapshot().items[work].find((item) => item.kind === 'handed').state, 'taken');
  await t.ws.send(work, { text: '好了嗎' });
  assert.match(t.procs[0].sent.pop(), /已經收下。目的：首頁快取可設定\n結果：\n- ✓ 可以設定秒數（測試 3\/3）[\s\S]*好了嗎$/);
});
