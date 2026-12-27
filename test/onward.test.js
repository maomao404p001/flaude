const test = require('node:test');
const assert = require('node:assert/strict');
const { onwardOf } = require('../lib/onward');
const { createConversation } = require('../lib/conversation');

test('an answer that ends by saying what it does next goes on; one that asks or waits does not', () => {
  for (const said of ['做好了。\n\n現在繼續做 `toeic/score`。', '- 更新日誌已寫上。\n\n下一頁是第 7 頁 `school/zhuyin-chart`。', '接著處理登入頁。'])
    assert.equal(onwardOf(said), '繼續', said);
  for (const said of ['要我直接改嗎？', '下一頁要做哪個？', '等你說好再一起改。', '接下來你決定要不要上線。', '都好了，網站回應正常。', '現在所有測試都通過了。', '現在沒有其他工作了。', ''])
    assert.equal(onwardOf(said), '', said);
});

test('"我先開始 X，這樣可以嗎？" asks for nothing but a nod: Flaude says 好', () => {
  assert.equal(onwardOf('測主線的一部分，有空可以一起處理。\n\n我先開始 116 年的演練和入口頁，你那邊去體驗，這樣可以嗎？'), '好');
  assert.equal(onwardOf('我來改登入頁，好嗎？'), '好');
  assert.equal(onwardOf('要我推上線嗎？'), '', 'a real question: the person answers');
  assert.equal(onwardOf('這個做法可以嗎？'), '', 'no plan of its own said');
  assert.notEqual(onwardOf('下一頁是第 8 頁。\n我改過登入頁了。現在要刪除正式資料庫，可以嗎？'), '好', 'a question about something else is never nodded through (the work may go on, the question waits)');
  assert.equal(onwardOf('我先把舊的資料表刪掉，這樣可以嗎？'), '', 'what cannot be taken back is never nodded through');
});

test('it says what comes next, then asks one thing on the side: the work goes on, the side question waits', () => {
  const said = '有一件事要你知道：workerd 卡住了。\n\n下一頁是第 8 頁，國字讀音的版型。\n\n要我關掉那 7 個殘留的 **workerd.exe** 嗎？';
  assert.match(onwardOf(said), /^繼續做下一步。你最後問的那件先不要動/);
  assert.equal(onwardOf('下一頁是第 8 頁。\n\n要我開始做嗎？'), '', 'a question about the next step itself is the person\'s');
  assert.equal(onwardOf('都改好了。\n\n要我推上去嗎？'), '', 'nothing said about what comes next');
});

function conversation(deps = {}) {
  const procs = [];
  const spawnClaude = (opts) => { const proc = { opts, sent: [], send: (text) => proc.sent.push(text), interrupt: () => {}, close: () => {} }; procs.push(proc); return proc; };
  let n = 0;
  const reply = (proc, text) => {
    n += 1;
    proc.opts.onRow({ type: 'system', subtype: 'init', session_id: 'x' });
    proc.opts.onRow({ type: 'assistant', message: { id: `m${n}`, content: [{ type: 'text', text }], usage: { input_tokens: 10 } } });
    proc.opts.onRow({ type: 'result', is_error: false, result: text });
  };
  const conv = createConversation({ spawnClaude, emit: () => {}, store: { load: () => ({}), save: () => {} },
    others: { ask: () => {}, snapshot: () => ({}), names: () => [], clear: () => {} }, saveBaton: () => 'b.md', relayAt: 250000, homeDir: 'C:\\home', ...deps });
  return { conv, procs, reply, items: () => conv.snapshot().items };
}
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test('Claude said what it does next and stopped: Flaude says 繼續 by itself after a moment', async () => {
  const t = conversation({ onwardMs: 30 });
  t.conv.submit({ text: '把每一頁做完' });
  t.reply(t.procs[0], '第 6 頁好了。\n\n下一頁是第 7 頁。');
  const own = t.items().find((it) => it.auto);
  assert.ok(own && own.queued, 'the 繼續 waits above the line');
  assert.deepEqual(t.procs[0].sent, ['把每一頁做完'], 'not at once: there is a moment to take it back');
  await wait(80);
  assert.deepEqual(t.procs[0].sent, ['把每一頁做完', '繼續']);
});

test('the person speaking, Esc, or an answer that asks: no 繼續 of Flaude\'s own', async () => {
  const t = conversation({ onwardMs: 30 });
  t.conv.submit({ text: '做' });
  t.reply(t.procs[0], '現在繼續做 score。');
  t.conv.submit({ text: '先停，改做別的' });
  assert.equal(t.items().filter((it) => it.auto).length, 0, 'what the person says takes its place');
  t.reply(t.procs[0], '現在繼續做 score。');
  assert.equal(t.conv.stop(), true);
  assert.equal(t.items().filter((it) => it.auto).length, 0, 'Esc takes it back');
  t.conv.submit({ text: '好' });
  t.reply(t.procs[0], '要我接著做 score 嗎？');
  await wait(80);
  assert.deepEqual(t.procs[0].sent, ['做', '先停，改做別的', '好']);
});

test('after ten in a row Flaude stops saying 繼續 and waits for the person', async () => {
  const t = conversation({ onwardMs: 0 });
  t.conv.submit({ text: '做完全部' });
  for (let i = 0; i < 11; i += 1) { t.reply(t.procs[0], `第 ${i} 頁好了。\n\n下一頁是第 ${i + 1} 頁。`); await wait(5); }
  assert.equal(t.procs[0].sent.filter((s) => s === '繼續').length, 10);
  assert.match(t.items().pop().text, /10 次/);
});

test('words of what comes next followed by a tool run: it already went on, no 繼續', async () => {
  const t = conversation({ onwardMs: 0 });
  t.conv.submit({ text: '部署' });
  const proc = t.procs[0];
  proc.opts.onRow({ type: 'system', subtype: 'init', session_id: 'x' });
  proc.opts.onRow({ type: 'assistant', message: { id: 'a1', content: [{ type: 'text', text: '接著處理部署。' }, { type: 'tool_use', id: 'tu1', name: 'Bash', input: { command: 'npm run deploy' } }], usage: { input_tokens: 10 } } });
  proc.opts.onRow({ type: 'result', is_error: false, result: '' });
  await wait(20);
  assert.deepEqual(proc.sent, ['部署']);
});
