const test = require('node:test');
const assert = require('node:assert/strict');
const Job = require('../lib/job');
const { createConversation } = require('../lib/conversation');
const { html: barHtml } = require('../public/jobbar.js');
const { inboxOf, inboxWords } = require('../public/preview.js');

const START = '**目的**：116 年的演練頁和入口頁都能用\n\n**做完是：**\n1. 四個 part 都有題目頁\n2. 入口頁點得進去\n3. 測試全綠\n\n不做：無\n\n先從 part 1 開始。';
const DONE = '全部好了。\n\n做完：\n1. ✓ 四個 part 都有題目頁（截圖 4 張）\n2. ✓ 入口頁點得進去\n3. ✗ 測試 211/212，有一個舊的壞掉';

test('what a piece of work said about itself: its aim, what done is, what it picked, what it came to', () => {
  const read = Job.readJob([START, '改好 part 1。\n我自己決定：沿用現有題庫格式（入口頁已經在讀它）\n下一步做 part 2。', DONE]);
  assert.equal(read.goal, '116 年的演練頁和入口頁都能用');
  assert.deepEqual(read.criteria, ['四個 part 都有題目頁', '入口頁點得進去', '測試全綠']);
  assert.equal(read.not, '', '「無」 is nothing left out');
  assert.deepEqual(read.decisions, ['沿用現有題庫格式（入口頁已經在讀它）']);
  assert.deepEqual(read.done.map((row) => row.ok), [true, true, false]);
  assert.equal(Job.readJob([START]).done, null, '做完是 is not 做完');
});

test('a round of the work: done, asks about what cannot be undone, asks anyway, or goes on', () => {
  assert.equal(Job.verdictOf(DONE, DONE), 'done');
  assert.equal(Job.verdictOf('都改好了。要我推上線嗎？', '都改好了。要我推上線嗎？'), 'wait');
  assert.equal(Job.verdictOf('要用表格還是卡片？', '要用表格還是卡片？'), 'choose');
  assert.equal(Job.verdictOf('part 1 好了。', 'part 1 好了。'), 'go');
});

test('after a round: Flaude goes on, picks, waits, or the work is done; the time Claude worked is counted', () => {
  const job = { ...Job.begin('i1', 0), roundAt: 1000 };
  const went = Job.afterRound(job, { texts: [START], round: START, last: START, broke: false, now: 61000 });
  assert.equal(went.say, Job.GO_ON);
  assert.equal(went.job.auto, 1);
  assert.equal(went.job.workMs, 60000);
  assert.equal(went.job.goal, '116 年的演練頁和入口頁都能用');
  assert.equal(Job.afterRound(job, { texts: [], round: '要用表格還是卡片？', last: '要用表格還是卡片？', broke: false, now: 2000 }).say, Job.CHOOSE);
  assert.equal(Job.afterRound(job, { texts: [], round: '要刪掉舊資料嗎？', last: '要刪掉舊資料嗎？', broke: false, now: 2000 }).job.state, 'wait');
  assert.equal(Job.afterRound(job, { texts: [START], round: '做到一半', last: '做到一半', broke: true, now: 2000 }).job.state, 'wait', 'stopped: it waits');
  const done = Job.afterRound(job, { texts: [START, DONE], round: DONE, last: DONE, broke: false, now: 2000 });
  assert.deepEqual([done.job.state, done.say], ['review', '']);
  const capped = Job.afterRound({ ...job, auto: Job.JOB_MAX }, { texts: [], round: '好了一頁。', last: '好了一頁。', broke: false, now: 2000 });
  assert.deepEqual([capped.job.state, capped.say], ['wait', '']);
  assert.match(capped.note, /30 次/);
  assert.equal(Job.leverage({ acts: 3, workMs: 112 * 60000 }), '你出手 3 次，它做了 1 小時 52 分');
});

test('a long piece of work whose first answers fell off the thread keeps its aim, what done is, and what it picked', () => {
  const first = Job.afterRound(Job.begin('i1', 0), { texts: [START, '我自己決定：先做 part 1（最短）'], round: START, last: '先從 part 1 開始。', broke: false, now: 1 });
  // 400 items later the sentence and START are gone: only the latest answers are left to read.
  const later = Job.afterRound(first.job, { texts: ['part 3 好了。'], round: 'part 3 好了。', last: 'part 3 好了。', broke: false, now: 2 });
  assert.equal(later.job.goal, '116 年的演練頁和入口頁都能用');
  assert.deepEqual(later.job.criteria, ['四個 part 都有題目頁', '入口頁點得進去', '測試全綠']);
  assert.deepEqual(later.job.decisions, ['先做 part 1（最短）']);
  const changed = Job.afterRound(later.job, { texts: ['目的：只做 part 3'], round: 'x', last: 'x', broke: false, now: 3 });
  assert.equal(changed.job.goal, '只做 part 3', 'a newer 目的 still wins');
});

test('the same pick written down again with its reason worded anew is one decision, in its first words', () => {
  const read = Job.readJob([
    '我自己決定：先做交卷後顯示級分和進退步（理由：五科剛上了書桌，學生最想知道自己幾級分）。',
    '我自己決定：先做交卷後顯示級分和進退步（理由：這也正好接在剛上線的書桌後面）。\n我自己決定：先做社會（最多人搜）',
  ]);
  assert.deepEqual(read.decisions, ['先做交卷後顯示級分和進退步（理由：五科剛上了書桌，學生最想知道自己幾級分）。', '先做社會（最多人搜）']);
  const job = { ...Job.begin('i1', 0), decisions: ['先做社會(最多人搜)'] };
  const later = Job.afterRound(job, { texts: ['我自己決定：先做社會（搜的人最多）'], round: 'x', last: 'x', broke: false, now: 1 });
  assert.deepEqual(later.job.decisions, ['先做社會(最多人搜)'], 'one kept from before is not written twice');
});

function conversation(deps = {}) {
  const procs = [];
  const spawnClaude = (opts) => { const proc = { opts, sent: [], send: (text) => proc.sent.push(text), interrupt: () => {}, close: () => {} }; procs.push(proc); return proc; };
  let n = 0;
  // worked: it ran a tool before its words, as a round of real work does.
  const reply = (proc, text, worked = true) => {
    n += 1;
    const tool = worked ? [{ type: 'tool_use', id: `tu${n}`, name: 'Bash', input: { command: 'ls' } }] : [];
    proc.opts.onRow({ type: 'system', subtype: 'init', session_id: 'x' });
    proc.opts.onRow({ type: 'assistant', message: { id: `m${n}`, content: tool.concat({ type: 'text', text }), usage: { input_tokens: 10 } } });
    proc.opts.onRow({ type: 'result', is_error: false, result: text });
  };
  const conv = createConversation({ spawnClaude, emit: () => {}, store: { load: () => ({ cwd: 'C:\\work' }), save: () => {} },
    others: { ask: () => {}, snapshot: () => ({}), names: () => [], clear: () => {} }, saveBaton: () => 'b.md', relayAt: 250000, homeDir: 'C:\\home', ...deps });
  return { conv, procs, reply, items: () => conv.snapshot().items, job: () => conv.snapshot().state.job };
}
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test('handed over: Claude is told how, goes on by itself past ordinary endings, and stops at 做完 for the person to take', async () => {
  const t = conversation({ onwardMs: 0 });
  t.conv.submit({ text: '好，照做', job: true });
  const proc = t.procs[0];
  assert.match(proc.sent[0], /^好，照做\n\n（Flaude 交辦/, 'the rules go to Claude');
  assert.equal(t.items()[0].text, '好，照做', 'the person sees only their own words');
  t.reply(proc, START);
  await wait(10);
  assert.equal(proc.sent[1], Job.GO_ON, 'an answer that says nothing of what comes next still goes on');
  t.reply(proc, '用表格還是卡片？');
  await wait(10);
  assert.equal(proc.sent[2], Job.CHOOSE, 'a question it can answer itself: it picks');
  t.reply(proc, DONE);
  await wait(10);
  assert.equal(proc.sent.length, 3, 'done: nothing more is said by itself');
  assert.equal(t.job().state, 'review');
  assert.equal(t.job().goal, '116 年的演練頁和入口頁都能用');
  assert.deepEqual(t.conv.jobAct('take'), { ok: true });
  assert.equal(t.job(), null);
  assert.match(t.items().pop().text, /^收下 · 你出手 2 次，它做了/);
});

test('handed over: the card shows the aim as soon as it is written, while the round still goes on', async () => {
  const t = conversation({ onwardMs: 0 });
  t.conv.submit({ text: '做', job: true });
  const proc = t.procs[0];
  proc.opts.onRow({ type: 'system', subtype: 'init', session_id: 'x' });
  proc.opts.onRow({ type: 'assistant', message: { id: 'm1', content: [{ type: 'text', text: START }], usage: { input_tokens: 10 } } });
  proc.opts.onRow({ type: 'assistant', message: { id: 'm2', content: [{ type: 'tool_use', id: 'tu1', name: 'Bash', input: { command: 'ls' } }], usage: { input_tokens: 10 } } });
  await wait(10);
  assert.deepEqual([t.job().state, t.job().goal, t.job().criteria.length], ['run', '116 年的演練頁和入口頁都能用', 3]);
  assert.equal(proc.sent.length, 1, 'nothing is said by itself before the round is over');
});

test('taken: the receipt is kept apart from what was said with a key, so a sentence sent again is still known', async () => {
  const t = conversation({ onwardMs: 0 });
  t.conv.submit({ text: '做', job: true, key: 'k1' });
  t.reply(t.procs[0], DONE);
  await wait(10);
  assert.deepEqual(t.conv.jobAct('take'), { ok: true });
  assert.equal(t.conv.snapshot().state.receipt.n, 3);
  t.conv.submit({ text: '再一句', key: 'k2' });
  t.conv.submit({ text: '再一句', key: 'k2' });
  assert.equal(t.items().filter((it) => it.text === '再一句').length, 1, 'the same key twice is said once');
});

test('a round claude begins by itself (its agents reporting in) is a round of the work: 做完 there is done, words there go on', async () => {
  const t = conversation({ onwardMs: 0 });
  t.conv.submit({ text: '做', job: true });
  const proc = t.procs[0];
  t.reply(proc, START, false);
  await wait(10);
  t.reply(proc, '等 agent 回來再寫報告。', false);
  await wait(10);
  assert.equal(t.job().state, 'wait', 'waiting on its agents, it only talked');
  // The agents come back: claude goes on by itself, nobody said anything.
  t.reply(proc, DONE);
  await wait(10);
  assert.equal(t.job().state, 'review', 'what it came to is there to take, the project is free');
  assert.equal(proc.sent.length, 2, 'nothing more is said by itself');

  const more = conversation({ onwardMs: 0 });
  more.conv.submit({ text: '做', job: true });
  more.reply(more.procs[0], `${START}\n要我推上線嗎？`);
  await wait(10);
  assert.equal(more.job().state, 'wait');
  more.reply(more.procs[0], '背景的審查回來了，接著改第二處。');
  await wait(10);
  assert.deepEqual([more.job().state, more.procs[0].sent.length], ['wait', 1], 'a question to the person is still theirs: nothing goes on past it');
  more.reply(more.procs[0], DONE);
  await wait(10);
  assert.equal(more.job().state, 'review');

  const counting = conversation({ onwardMs: 60000 });
  counting.conv.submit({ text: '做', job: true });
  counting.reply(counting.procs[0], START);
  assert.equal(counting.items().filter((it) => it.auto).length, 1, 'a 繼續 counts down');
  counting.reply(counting.procs[0], DONE);
  await wait(10);
  assert.equal(counting.job().state, 'review');
  assert.equal(counting.items().filter((it) => it.auto).length, 0, 'done by itself: the 繼續 is not said');
  assert.equal(counting.procs[0].sent.length, 1);
});

test('a piece of work found waiting whose last words are its 做完 is there to take; one that asks the person still waits', () => {
  const left = (last) => conversation({ store: { load: () => ({ cwd: 'C:\\work', job: { ...Job.begin('i1', 0), state: 'wait' },
    items: [{ id: 'i1', kind: 'user', text: '做' }, { id: 'i2', kind: 'text', text: last }] }), save: () => {} } });
  const done = left(DONE);
  assert.equal(done.job().state, 'review');
  assert.equal(done.job().done.length, 3);
  assert.equal(left('等 agent 回來。').job().state, 'wait');
  assert.equal(left(`${START}\n要我推上線嗎？`).job().state, 'wait');
});

test('a veto goes to Claude as the person\'s word; a question about what cannot be undone waits; a chat is never handed over', async () => {
  const t = conversation({ onwardMs: 0 });
  t.conv.submit({ text: '做', job: true });
  const proc = t.procs[0];
  t.reply(proc, `${START}\n我自己決定：用卡片（比較好掃）\n要我推上線嗎？`);
  await wait(10);
  assert.equal(t.job().state, 'wait');
  assert.equal(proc.sent.length, 1);
  assert.deepEqual(t.conv.jobAct('veto', 0), { ok: true });
  assert.match(proc.sent[1], /否決你這個決定：「用卡片（比較好掃）」/);
  assert.deepEqual([t.job().state, t.job().acts, t.job().vetoed], ['run', 2, ['用卡片（比較好掃）']]);
  assert.ok(t.conv.jobAct('veto', 7).error);

  const talk = conversation({ onwardMs: 0 });
  talk.conv.submit({ text: '做', job: true });
  talk.reply(talk.procs[0], START, false);
  await wait(10);
  talk.reply(talk.procs[0], '我覺得可以這樣做。', false);
  await wait(10);
  assert.deepEqual([talk.procs[0].sent.length, talk.job().state], [2, 'wait'], 'two rounds of words only: it is not working, Flaude stops going on');
  assert.match(talk.items().pop().text, /沒有動手/);

  const chat = conversation({ store: { load: () => ({ chat: true }), save: () => {} }, chatDir: 'C:\\chat' });
  chat.conv.submit({ text: '好', job: true });
  assert.equal(chat.job(), null);
  assert.equal(chat.procs[0].sent[0], '好');
});

test('the bar says what the work is for, what was picked, and how much each side spent; the lamp counts what waits on the person', () => {
  const job = { ...Job.begin('i1', 0), ...Job.readJob([START, '我自己決定：用卡片 <b>']), acts: 2, workMs: 5 * 60000, vetoed: [] };
  const shown = barHtml(job, { busy: false, now: 0 });
  assert.match(shown, /交辦中/);
  assert.match(shown, /你出手 2 次 · 它做了 5 分/);
  assert.match(shown, /data-i="0">否決/);
  assert.match(shown, /用卡片 &lt;b&gt;/, 'Claude\'s words are text, not markup');
  assert.match(barHtml({ ...job, state: 'review', done: [{ text: 'a', ok: true }] }, { busy: false, now: 0 }), /class="jt">收下/);
  assert.equal(barHtml(null, { busy: false, now: 0 }), '');
  const counts = inboxOf([{ job: { state: 'wait' } }, { job: { state: 'review' } }, { job: { state: 'review' } }, { unreadAt: 1 }]);
  assert.equal(inboxWords(counts), '等你 3 · 1 封新回覆');
});

test('what cannot be undone is the person\'s in any words; a done list may begin with its own marks; names keep their underscores', () => {
  assert.equal(Job.verdictOf('請確認是否部署到正式環境。', '請確認是否部署到正式環境。'), 'wait');
  assert.equal(Job.verdictOf('要我把報表寄給客戶嗎？', '要我把報表寄給客戶嗎？'), 'wait');
  const read = Job.readJob(['做完：\n✓ 測試通過\n✗ 部署失敗', '我自己決定：用 user_id']);
  assert.deepEqual(read.done, [{ text: '✓ 測試通過', ok: true }, { text: '✗ 部署失敗', ok: false }]);
  assert.deepEqual(read.decisions, ['用 user_id']);
  assert.equal(Job.readJob(['做完：']).done, null, 'nothing under 做完： is not an end');
});

test('ended while it answers: nothing is said by itself after; handed over again: the same piece of work goes on', async () => {
  const t = conversation({ onwardMs: 0 });
  t.conv.submit({ text: '做', job: true });
  assert.deepEqual(t.conv.jobAct('end'), { ok: true });
  t.reply(t.procs[0], '接著處理下一頁。');
  await wait(10);
  assert.equal(t.procs[0].sent.length, 1, 'no 繼續 of any kind after the person ended it');

  const again = conversation({ onwardMs: 0 });
  again.conv.submit({ text: '做', job: true });
  again.reply(again.procs[0], `${START}\n我自己決定：用卡片`);
  await wait(10);
  again.conv.submit({ text: '（在旁邊的聊天裡討論完，帶回來的結論）\n\n改用表格', job: true });
  assert.deepEqual([again.job().goal, again.job().acts, again.job().decisions], ['116 年的演練頁和入口頁都能用', 2, ['用卡片']]);
  again.reply(again.procs[0], 'part 1 好了。');
  assert.match(again.procs[0].sent.pop(), /（Flaude 交辦/, 'the rules go with it again');
});

test('what Claude is to be told outlives a restart, and waits past a command of Claude Code\'s own', () => {
  let kept = { cwd: 'C:\\work' };
  const store = { load: () => kept, save: (state) => { kept = JSON.parse(JSON.stringify(state)); } };
  conversation({ store }).conv.tell('（附註）', '已交辦');
  const after = conversation({ store });
  after.conv.submit({ text: '/compact' });
  assert.equal(after.procs[0].sent[0], '/compact', 'a command goes as it is');
  after.reply(after.procs[0], '好了。');
  after.conv.submit({ text: '那登入頁呢' });
  assert.equal(after.procs[0].sent[1], '（附註）\n\n那登入頁呢');
});

test('a line of 做完 goes by its own mark; the words count only when it has none', () => {
  const said = '做完：\n- ✓ 測試全過：1148 過、0 失敗\n- ✓ 送失敗時圖還在\n- ✗ 沒有試\n- 部署失敗\n- 測試通過';
  assert.deepEqual(Job.readJob([said]).done.map((one) => one.ok), [true, true, false, false, true]);
});
