/**
 * The day's board on the server: lines written, handed out, answered, finished; the record of it; time
 * at work from the page's signs and from turns; the day's file and what a new day starts with.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createWorkspace } = require('../lib/workspace');
const { createStore } = require('../lib/store');
const { createOthers } = require('../lib/others');
const { createToday, handSentence } = require('../lib/today');
const { createDayRoutes } = require('../lib/dayroutes');
const { tempDir } = require('./fixtures/tmp');

const MIN = 60000;
const at = (date, h, m = 0) => new Date(`${date}T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00`).getTime();
const D = '2026-12-13';

function setup({ dataDir = tempDir('flaude-day-'), start = at(D, 9) } = {}) {
  const clock = { now: start };
  const events = [];
  const procs = [];
  const asked = [];
  let n = 0;
  let l = 0;
  let today = null;
  const emit = (type, data) => { events.push({ type, data }); if (today) today.onEvent(type, data); };
  const spawnClaude = (opts) => { const proc = { opts, sent: [], send(text) { proc.sent.push(text); }, interrupt() {}, close() {} }; procs.push(proc); return proc; };
  const store = createStore(dataDir);
  const others = createOthers({ emit, now: () => clock.now });
  const answers = {};
  others.setModels({ names: ['codex', 'agy'], ask: (job) => { asked.push(job); return new Promise((resolve) => { answers[job.name] = resolve; }); } });
  const ws = createWorkspace({ store, emit, others, spawnClaude, relayAt: 250000, homeDir: 'C:\\home', chatDir: 'C:\\data\\chat', saveBaton: () => 'b.md',
    sessions: { list: async () => [], load: async () => null }, newConvId: () => { n += 1; return `c-d${n}`; }, now: () => clock.now, keepImage: () => 'i', saveDelayMs: 0 });
  today = createToday({ store, workspace: ws, others, emit, now: () => clock.now, newId: () => { l += 1; return `l-${l}`; } });
  const reply = (proc, text) => {
    proc.opts.onRow({ type: 'system', subtype: 'init', session_id: 'x' });
    proc.opts.onRow({ type: 'assistant', message: { id: `m${Math.random()}`, content: [{ type: 'text', text }], usage: { input_tokens: 10 } } });
    proc.opts.onRow({ type: 'result', is_error: false, result: text });
  };
  const tick = () => new Promise((resolve) => { setImmediate(resolve); });
  return { today, ws, clock, events, procs, asked, answers, reply, tick, dataDir, store };
}

test('today: lines are written one each, as a result, a project or a decision, and the day is kept in its own file', () => {
  const t = setup();
  assert.deepEqual(t.today.add('拍吧首頁改版上線'), { ok: true, id: 'l-1' });
  t.today.add('? 要不要換金流');
  t.today.add('+ 翻譯測驗站');
  assert.deepEqual(t.today.add('   '), { error: '寫一行今天要拿到的結果' });
  const view = t.today.view();
  assert.deepEqual([view.date, view.today, view.title], [D, true, '12/13 週日']);
  assert.deepEqual(view.lines.map((line) => [line.kind, line.text, line.state]), [['result', '拍吧首頁改版上線', 'new'], ['decision', '要不要換金流', 'open'], ['project', '翻譯測驗站', 'new']]);
  assert.deepEqual(view.counts, { done: 0, total: 3 });
  const saved = JSON.parse(fs.readFileSync(path.join(t.dataDir, 'days', `${D}.json`), 'utf8'));
  assert.deepEqual(saved.lines.map((line) => line.id), ['l-1', 'l-2', 'l-3']);
  assert.deepEqual(saved.events.map((event) => [event.type, event.line, event.at]), [['written', 'l-1', at(D, 9)], ['written', 'l-2', at(D, 9)], ['written', 'l-3', at(D, 9)]]);
  assert.deepEqual(t.events.filter((e) => e.type === 'day').pop().data, { ms: 0, done: 0, total: 3, due: 0 });
});

test('today: handing a line out starts a conversation in the background that owns the result; several run side by side', async () => {
  const t = setup();
  t.today.add('拍吧首頁改版上線');
  t.today.add('回完三封客戶信');
  assert.deepEqual(await t.today.hand('l-1', { cwd: 'C:\\code\\webshop' }), { ok: true, conv: 'c-d2' });
  assert.deepEqual(await t.today.hand('l-2', {}), { ok: true, conv: 'c-d3' });
  assert.deepEqual(t.procs.map((proc) => [proc.opts.cwd, proc.opts.lean]), [['C:\\code\\webshop', false], ['C:\\data\\chat', true]]);
  assert.equal(t.procs[0].sent[0], handSentence({ kind: 'result', text: '拍吧首頁改版上線' }, ''));
  assert.match(t.procs[0].sent[0], /負責.*到/);
  assert.match(t.procs[0].sent[0], /第一段/);
  assert.equal(t.ws.snapshot().tiles.length, 1, 'no tile was opened');
  await t.tick();
  assert.equal(t.asked.length, 0, 'a conversation with no tile has no columns beside it: the side models are not asked');
  let view = t.today.view();
  assert.deepEqual(view.lines.map((line) => [line.state, line.rows.map((row) => [row.id, row.who, row.where])]),
    [['busy', [['c-d2', 'Claude', 'webshop']]], ['busy', [['c-d3', 'Claude', '聊天']]]]);
  assert.equal((await t.ws.list()).rows.find((row) => row.id === 'c-d2').name, '拍吧首頁改版上線', 'the list names it by the result, not by the framing');
  t.clock.now = at(D, 9, 4);
  t.reply(t.procs[0], '首頁改好了，還沒上線。\n\n細節：改了三個檔。\n\n要我現在部署嗎？');
  view = t.today.view();
  assert.deepEqual([view.lines[0].state, view.lines[0].rows[0].lead, view.lines[1].state], ['waiting', '首頁改好了，還沒上線。', 'busy']);
  assert.equal(view.lines[0].rows[0].whole, '首頁改好了，還沒上線。\n\n細節：改了三個檔。\n\n要我現在部署嗎？', 'the whole answer comes with the line, for the chosen row');
  assert.deepEqual(view.events.map((event) => event.type), ['written', 'written', 'handed', 'handed', 'answered']);
  // Claude asking for a permission in the other one is the line waiting on the person, and is in the record once.
  const ask = { type: 'control_request', request_id: 'r1', request: { subtype: 'can_use_tool', tool_name: 'Bash', input: { command: 'ls' }, tool_use_id: 't1' } };
  t.procs[1].opts.onRow({ type: 'system', subtype: 'init', session_id: 'y' });
  t.procs[1].opts.onRow(ask);
  assert.equal(t.today.view().lines[1].state, 'waiting');
  assert.deepEqual(t.today.view().events.filter((event) => event.type === 'waiting').map((event) => event.line), ['l-2']);
  assert.equal(view.events[4].at, at(D, 9, 4));
  // The same line handed to a second conversation: the row holds both, and a few words go along.
  await t.today.hand('l-1', { extra: '只看文案' });
  assert.match(t.procs[2].sent[0], /只看文案/);
  assert.deepEqual(t.today.view().lines[0].rows.map((row) => row.id), ['c-d2', 'c-d4']);
  assert.equal((await t.today.hand('l-9', {})).error, '找不到這一條');
  await t.ws.send('c-d1', { text: '在格子裡說一句' });
  await t.tick();
  assert.equal(t.asked.length, 0, 'a sentence asks Claude only');
  assert.deepEqual(t.ws.askOthers('c-d1', '這樣說對嗎'), { ok: true });
  await t.tick();
  assert.equal(t.asked.length, 1, 'one that is open as a tile gets its second opinions when they are asked for');
  assert.equal(t.ws.askOthers('c-d2', 'x').error, '這場對話沒有開著');
});

test('today: a look-up handed to a side model is asked of that one alone, and its answer is kept with the line', async () => {
  const t = setup();
  t.today.add('查藍新的退款 API 要帶哪些欄位');
  assert.deepEqual(await t.today.hand('l-1', { who: 'codex' }), { ok: true });
  await t.tick();
  assert.deepEqual(t.asked.map((job) => job.name), ['codex']);
  assert.equal(t.events.filter((e) => e.type === 'other' && e.data.name === 'agy').length, 0, 'the other model is not asked');
  assert.match(t.asked[0].prompt, /查藍新的退款 API/);
  assert.deepEqual([t.today.view().lines[0].state, t.today.view().lines[0].looks[0].who], ['busy', 'codex']);
  t.clock.now = at(D, 9, 2);
  t.answers.codex('要帶 MerchantID 和 Amt。\n\n其他是選填。');
  await t.tick();
  await t.tick();
  const line = t.today.view().lines[0];
  assert.deepEqual([line.state, line.looks[0].status, line.looks[0].lead], ['answered', 'done', '要帶 MerchantID 和 Amt。']);
  assert.equal(JSON.parse(fs.readFileSync(path.join(t.dataDir, 'days', `${D}.json`), 'utf8')).lines[0].looks[0].text, '要帶 MerchantID 和 Amt。\n\n其他是選填。');
  assert.deepEqual(await t.today.hand('l-1', { who: 'gemini' }), { error: '這台電腦沒有 gemini' });
});

test('today: done is the person\'s word; a decision is finished by writing it down', async () => {
  const t = setup();
  t.today.add('結果一');
  t.today.add('? 要不要換金流');
  t.clock.now = at(D, 10);
  assert.deepEqual(t.today.done('l-1', true), { ok: true });
  assert.match(t.today.done('l-2', true).error, /寫下/);
  assert.deepEqual(t.today.decide('l-2', '  換，下週一開始  '), { ok: true });
  assert.match(t.today.decide('l-1', '不是決定').error, /不是/);
  let view = t.today.view();
  assert.deepEqual(view.lines.map((line) => [line.state, line.done, line.decision]), [['done', at(D, 10), ''], ['done', at(D, 10), '換，下週一開始']]);
  assert.deepEqual(view.counts, { done: 2, total: 2 });
  t.today.done('l-1', false);
  view = t.today.view();
  assert.deepEqual([view.lines[0].state, view.counts.done], ['new', 1]);
  assert.deepEqual(view.events.slice(2).map((event) => event.type), ['done', 'decided', 'undone']);
  assert.equal(view.events[3].text, '換，下週一開始');
  // A line taken off is gone from the list and stays in the record.
  t.today.remove('l-1');
  assert.deepEqual(t.today.view().lines.map((line) => line.id), ['l-2']);
  assert.deepEqual(t.today.view().events.pop().type, 'removed');
  t.today.add('甲');
  t.today.add('乙');
  t.today.move('l-4', -1);
  assert.deepEqual(t.today.view().lines.map((line) => line.id), ['l-2', 'l-4', 'l-3']);
});

test('today: time at work is the page\'s signs joined across short gaps, and turns from sentence to answer', async () => {
  const t = setup();
  t.today.seen();
  t.clock.now = at(D, 9, 3);
  t.today.seen();
  t.clock.now = at(D, 9, 20);
  t.today.seen();
  assert.equal(t.today.view().ms, 3 * MIN, 'seventeen minutes away is a break');
  t.today.add('結果');
  await t.today.hand('l-1', {});
  t.clock.now = at(D, 9, 50);
  t.reply(t.procs[0], '好了');
  assert.equal(t.today.view().ms, 33 * MIN, 'the turn counts from its sentence to its answer');
  assert.deepEqual(t.events.filter((e) => e.type === 'day').pop().data.ms, 33 * MIN);
  assert.equal(t.today.view().blocks[0].cells, '▒█··' + '··');
});

test('today: a turn over midnight is two hours at most in all, each part on its own day', async () => {
  const t = setup({ start: at(D, 23) });
  t.today.add('跑很久的');
  await t.today.hand('l-1', {});
  t.clock.now = at('2026-12-14', 2);
  t.reply(t.procs[0], '好了');
  assert.equal(t.today.view(D).ms, 60 * MIN);
  assert.equal(t.today.view().ms, 60 * MIN, 'the cap is the turn\'s, not each day\'s');
});

test('today: a line too long to keep whole is refused, not cut short without a word', () => {
  const t = setup();
  assert.match(t.today.add('字'.repeat(250)).error, /200/);
  assert.equal(t.today.view().lines.length, 0);
  assert.equal(t.today.add(`? ${'字'.repeat(200)}`).ok, true);
});

test('today: the four-hour check comes due once, lays the day out, and is settled by a line or a dismissal', async () => {
  const t = setup({ start: at(D, 8) });
  t.today.add('做完的');
  t.today.add('沒動的');
  t.today.add('? 沒決定的');
  t.today.done('l-1', true);
  for (let minute = 0; minute <= 240; minute += 4) { t.clock.now = at(D, 8) + minute * MIN; t.today.seen(); }
  const view = t.today.view();
  assert.equal(view.ms, 240 * MIN);
  assert.deepEqual([view.check.hours, view.check.done, view.check.still, view.check.open], [4, ['做完的'], ['沒動的'], ['沒決定的']]);
  assert.equal(t.events.filter((e) => e.type === 'day').pop().data.due, 4);
  assert.deepEqual(t.today.check({ answer: '方向對，先做沒動的那條' }), { ok: true });
  assert.equal(t.today.view().check, null);
  assert.deepEqual(t.today.view().checks, [{ hours: 4, at: at(D, 12), answer: '方向對，先做沒動的那條' }]);
  assert.deepEqual(t.today.check({ answer: 'x' }), { error: '現在沒有要看的' });
  for (let minute = 244; minute <= 480; minute += 4) { t.clock.now = at(D, 8) + minute * MIN; t.today.seen(); }
  assert.equal(t.today.view().check.hours, 8);
  t.today.check({ dismiss: true });
  assert.deepEqual(t.today.view().checks[1], { hours: 8, at: at(D, 16), answer: '' });
  assert.equal(t.today.view().events.filter((event) => event.type === 'check').length, 2);
});

test('today: a new day starts with what was left, says so, and the day before is a read-only look back', async () => {
  const t = setup();
  t.today.add('做完的');
  t.today.add('沒做完的');
  await t.today.hand('l-2', {});
  t.today.done('l-1', true);
  t.today.seen();
  t.clock.now = at('2026-12-14', 9);
  const view = t.today.view();
  assert.deepEqual([view.date, view.prev, view.lines.map((line) => [line.text, line.from, line.rows.length])], ['2026-12-14', D, [['沒做完的', D, 1]]]);
  assert.equal(view.lines[0].fromWords, '昨天留下的');
  assert.deepEqual(view.events.map((event) => [event.type, event.n]), [['carried', 1]]);
  const back = t.today.view(D);
  assert.deepEqual([back.today, back.lines.length, back.counts, back.next], [false, 2, { done: 1, total: 2 }, '2026-12-14']);
  assert.equal(t.today.view('2026-12-01').error, '那一天沒有紀錄');
  // Finishing the carried line is today's; yesterday's file is as it was.
  t.today.done('l-2', true);
  assert.equal(t.today.view(D).counts.done, 1);
  assert.deepEqual(t.today.view().recent, [{ date: D, done: 1, ms: 0 }]);
  // A restart reads the same day back.
  const again = createToday({ store: t.store, workspace: t.ws, others: createOthers({ emit: () => {} }), emit: () => {}, now: () => t.clock.now, newId: () => 'l-x' });
  assert.deepEqual(again.view().lines.map((line) => [line.text, line.state]), [['沒做完的', 'done']]);
});

test('today: a day file that does not hold together is read as far as it does', () => {
  const t = setup();
  fs.mkdirSync(path.join(t.dataDir, 'days'), { recursive: true });
  fs.writeFileSync(path.join(t.dataDir, 'days', `${D}.json`), JSON.stringify({ date: D, lines: [{ id: 'l-ok', kind: 'result', text: '好的', looks: [{ who: 'codex', status: 'running', text: '' }] }, { id: '../x', text: 'bad' }, 7, { id: 'l-k', kind: 'weird', text: 'y' }],
    spans: [[1, 2], ['a', 3], [5]], events: 'no', checks: [{ hours: 4, at: 1, answer: 5 }] }));
  const view = t.today.view();
  assert.deepEqual(view.lines.map((line) => [line.id, line.kind, line.convs, line.done]), [['l-ok', 'result', [], 0], ['l-k', 'result', [], 0]]);
  assert.deepEqual([view.events, view.checks], [[], [{ hours: 4, at: 1, answer: '' }]]);
  assert.deepEqual([view.lines[0].looks[0].status, view.lines[0].state], ['none', 'answered'], 'a look-up that was running when Flaude stopped never came back');
});

test('day routes: what comes in is checked at the door', async () => {
  const t = setup();
  const routes = createDayRoutes({ today: t.today, setupError: async () => '', checkFolder: (cwd) => (cwd === 'C:\\code\\shop' ? { ok: true, value: cwd } : { ok: false, error: '找不到這個資料夾' }) });
  const post = (pathname, body) => routes.handle('POST', pathname, body);
  assert.deepEqual(await post('/api/day/add', { text: '結果' }), { status: 200, json: { ok: true, id: 'l-1' } });
  assert.equal((await post('/api/day/add', { text: 7 })).status, 400);
  assert.equal((await post('/api/day/add', { text: 'x'.repeat(2000) })).status, 400);
  assert.equal((await post('/api/day/hand', { line: '../x' })).status, 400);
  assert.equal((await post('/api/day/hand', { line: 'l-1', cwd: 'C:\\nowhere' })).status, 400);
  assert.equal((await post('/api/day/hand', { line: 'l-1', who: 'rm -rf' })).status, 400);
  assert.equal((await post('/api/day/hand', { line: 'l-1', cwd: 'C:\\code\\shop' })).status, 200);
  assert.equal((await post('/api/day/hand', { line: 'l-7' })).status, 404);
  assert.equal((await post('/api/day/done', { line: 'l-1', done: 'yes' })).status, 400);
  assert.equal((await post('/api/day/done', { line: 'l-1', done: true })).status, 200);
  assert.equal((await post('/api/day/move', { line: 'l-1', dir: 5 })).status, 400);
  assert.equal((await post('/api/day/decide', { line: 'l-1', text: '' })).status, 400);
  assert.equal((await post('/api/day/check', { answer: 'x'.repeat(900) })).status, 400);
  assert.deepEqual(await post('/api/day/seen', {}), { status: 200, json: { ok: true } });
  assert.equal(await post('/api/other', {}), null, 'not a day route');
  const got = await routes.handle('GET', '/api/day', new URLSearchParams(''));
  assert.deepEqual([got.status, got.json.date, got.json.lines.length], [200, D, 1]);
  assert.equal((await routes.handle('GET', '/api/day', new URLSearchParams('date=../../x'))).status, 400);
  assert.equal((await routes.handle('GET', '/api/day', new URLSearchParams('date=2026-01-01'))).status, 404);
  // Claude Code not ready: nothing is handed out.
  const off = createDayRoutes({ today: t.today, setupError: async () => '還沒登入', checkFolder: () => ({ ok: true, value: '' }) });
  assert.deepEqual(await off.handle('POST', '/api/day/hand', { line: 'l-1' }), { status: 409, json: { error: '還沒登入' } });
});

test('today: with the machine\'s time record, the day\'s hours are that record\'s: one notion of time for the bar, the board and the card', () => {
  const store = createStore(tempDir('flaude-day-'));
  const clock = { now: at(D, 12) };
  const others = createOthers({ emit: () => {} });
  const ws = { row: () => null, startKept: () => 'c-1' };
  const spans = { [D]: [[at(D, 9), at(D, 10)], [at(D, 23, 30), at(D, 23, 30) + 60 * 60000]] };
  const today = createToday({ store, workspace: ws, others, emit: () => {}, now: () => clock.now, timeOf: (date) => spans[date] || null });
  // What the page saw (a key at noon) no longer counts by itself: the record does.
  today.seen();
  assert.equal(today.bar().ms, 2 * 60 * 60000, 'a turn that runs past midnight is the day it began, whole');
  const view = today.view();
  assert.equal(view.ms, 2 * 60 * 60000);
  assert.deepEqual(view.blocks.map((block) => [block.from, block.ms]), [[9, 60 * 60000]]);
  // A day the record knows nothing of keeps what the page saw.
  const plain = createToday({ store: createStore(tempDir('flaude-day-')), workspace: ws, others, emit: () => {}, now: () => clock.now, timeOf: () => null });
  plain.seen();
  clock.now += 2 * 60000;
  plain.seen();
  assert.equal(plain.bar().ms, 2 * 60000);
});

test('today: a big line is split by asking Claude for smaller results, taken one at a time by the person', async () => {
  const t = setup();
  t.today.add('會員系統改版上線');
  t.today.add('回完三封客戶信');
  const asked = t.today.split('l-1');
  assert.equal(asked.ok, true);
  assert.match(t.procs[0].sent[0], /會員系統改版上線/);
  assert.match(t.procs[0].sent[0], /一行一個/);
  assert.deepEqual(t.today.split('l-1'), { error: '已經在拆了，等它回來' });
  assert.equal(t.today.view().lines[0].splitting, true);
  assert.deepEqual(t.today.view().lines[0].rows, [], 'the one that splits it does not own the result');
  await t.tick();
  t.clock.now += 20000;
  t.reply(t.procs[0], '可以拆成這幾個：\n\n- 登入頁改成不用密碼\n- 會員資料頁搬到新版面\n* 舊帳號轉移腳本跑一次\n\n要我再拆細嗎？');
  await t.tick();
  const line = t.today.view().lines[0];
  assert.deepEqual([line.splitting, line.parts], [false, ['登入頁改成不用密碼', '會員資料頁搬到新版面', '舊帳號轉移腳本跑一次']]);
  // Taken: it becomes a line of its own, right under the one it came from. Not wanted: it goes.
  assert.equal(t.today.part('l-1', true).ok, true);
  assert.deepEqual(t.today.view().lines.map((one) => one.text), ['會員系統改版上線', '登入頁改成不用密碼', '回完三封客戶信']);
  assert.equal(t.today.part('l-1', false).ok, true);
  assert.equal(t.today.part('l-1', true).ok, true);
  assert.deepEqual(t.today.view().lines.map((one) => one.text), ['會員系統改版上線', '舊帳號轉移腳本跑一次', '登入頁改成不用密碼', '回完三封客戶信']);
  assert.deepEqual(t.today.view().lines[0].parts, []);
  assert.deepEqual(t.today.part('l-1', true), { error: '這一條沒有拆出來的東西' });
  assert.equal(t.today.view().counts.total, 4);
  // Kept with the day: a start in between loses neither the parts nor the lines.
  const saved = JSON.parse(fs.readFileSync(path.join(t.dataDir, 'days', `${D}.json`), 'utf8'));
  assert.deepEqual(saved.lines[0].parts, []);
  assert.deepEqual(t.today.split('nope'), { error: '找不到這一條', missing: true });
  t.today.done('l-2', true);
  assert.deepEqual(t.today.split('l-2'), { error: '這一條已經完成了' });
});

test('today: an answer with nothing to take says so, and the line can be split again', async () => {
  const t = setup();
  t.today.add('回完三封客戶信');
  t.today.split('l-1');
  await t.tick();
  t.clock.now += 5000;
  t.reply(t.procs[0], '這一條已經夠小了，不用再拆。');
  await t.tick();
  const line = t.today.view().lines[0];
  assert.deepEqual([line.splitting, line.parts], [false, []]);
  assert.ok(t.today.view().events.some((event) => event.type === 'unsplit'));
  assert.equal(t.today.split('l-1').ok, true);
});

test('today: a part that cannot be a line does not block the ones after it', async () => {
  const t = setup();
  t.today.add('會員系統改版上線');
  t.today.split('l-1');
  await t.tick();
  t.clock.now += 20000;
  t.reply(t.procs[0], '- ?\n- 完成登入測試');
  await t.tick();
  assert.deepEqual(t.today.view().lines[0].parts, ['完成登入測試']);
  assert.equal(t.today.part('l-1', true).ok, true);
  assert.deepEqual(t.today.view().lines.map((one) => one.text), ['會員系統改版上線', '完成登入測試']);
});
