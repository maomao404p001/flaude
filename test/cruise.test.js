/** 巡航 (lib/cruise.js): which stopped tiles are put away, which stay, and what the list says of them (public/preview.js). */
const test = require('node:test');
const assert = require('node:assert/strict');
const { createCruise, endingOf, leftAlone, byRule, readVerdict, yesOf, marksOf } = require('../lib/cruise');
const { createWorkspace } = require('../lib/workspace');
const { createStore } = require('../lib/store');
const { createOthers } = require('../lib/others');
const { createUpdateRoutes } = require('../lib/updateroutes');
const { claudeArgs } = require('../lib/claude');
const { tidy } = require('../lib/tidy');
const { trayOf, underline, pressOf, inboxOf, lampWords, needOf } = require('../public/preview.js');
const { arrange, lay } = require('../public/inbox.js');
const { tempDir } = require('./fixtures/tmp');

const NOW = Date.now();
const OLD = NOW - 3600000;
const user = { id: 'u', kind: 'user', text: '做這個' };
const say = (text, id = 'a') => ({ id, kind: 'text', text });

/** A workspace with a tile for each answer, and an empty one in front. */
function desk(answers, { ask = async () => '{"verdict":"unsure"}', drafted = () => false, more = {} } = {}) {
  const dir = tempDir('flaude-cruise-');
  const store = createStore(dir);
  const ids = Object.keys(answers);
  const state = (items) => ({ cwd: dir, chat: false, sessionId: null, started: false, turns: 1, baggage: 0, lastMsgId: '', era: 0, blockedUntilTurn: 0, baton: '', items });
  ids.forEach((id) => store.forConv(id, {}).save(state(Array.isArray(answers[id]) ? answers[id] : [user, say(answers[id])])));
  store.saveWorkspace({ space: 1, spaces: { 1: { tiles: ids, focus: ids[0], full: false } }, workDir: dir,
    convs: Object.fromEntries(ids.map((id, slot) => [id, { name: id, title: '', slot, at: OLD, unreadAt: OLD, sessionIds: [], summary: {}, ...(more[id] || {}) }])) });
  const ws = createWorkspace({ store, emit: () => {}, others: createOthers({ emit: () => {} }), spawnClaude: () => ({ send() {}, interrupt() {}, close() {} }),
    relayAt: 250000, homeDir: dir, chatDir: dir, saveBaton: () => 'b.md', sessions: { list: async () => [], load: async () => null }, keepImage: () => 'i', saveDelayMs: 0 });
  const asked = [];
  const make = () => createCruise({ workspace: ws, dataDir: dir, drafted, now: () => NOW, ask: async (prompt, model) => { asked.push({ prompt, model }); return ask(prompt); } });
  return { ws, asked, make, cruise: make(), open: () => ws.snapshot().tiles.filter((id) => id.startsWith('c-')) };
}
const byWord = async (prompt) => JSON.stringify(/順便/.test(prompt) ? { verdict: 'done', result: '改好了', ask: '要不要順便改 B？' } : { verdict: 'waiting', ask: '照這樣做嗎？' });

test('cruise: what is over is closed and stays findable; a plan not begun and a push are left for him', async () => {
  const d = desk({ 'c-over': '改好了，測試都過。\n\n要不要順便改 B？', 'c-plan': '我打算分三步。\n\n照這樣做嗎？', 'c-push': '文章寫好了。\n\n要我現在推上線嗎？',
    'c-list': '全部好了。\n\n做完：\n1. ✓ 測試 12 個過\n2. ✓ 畫面看過' }, { ask: byWord });
  const done = await d.cruise.go();
  assert.deepEqual([done.shut, done.waits], [2, 2]);
  assert.deepEqual(d.open(), ['c-plan', 'c-push']);
  assert.deepEqual(d.asked.map((one) => one.model), ['haiku', 'haiku'], 'a checked-off list and a push are told by the rules alone');
  const view = d.cruise.view();
  assert.deepEqual(view.waits.map((one) => [one.id, one.ask]), [['c-plan', '照這樣做嗎？'], ['c-push', '要我現在推上線嗎？']]);
  assert.deepEqual(view.shut.map((one) => [one.id, one.result, one.ask]), [['c-over', '改好了', '要不要順便改 B？'], ['c-list', '全部好了。', '']]);
  assert.equal(d.ws.summary('c-over').unreadAt, 0, 'what the summary says is not unread as well');
  assert.deepEqual(d.ws.snapshot().files, {}, 'no tile of its own');
  assert.equal(d.ws.items('c-over').length, 2, 'the conversation is all there');
  d.cruise.stop(); d.ws.shutdown();
});

test('cruise: opened again, one is not put away twice on the same answer, also after a restart; asked for by hand it may be', async () => {
  const d = desk({ 'c-over': '好了。\n\n要不要順便改 B？', 'c-plan': '照這樣做嗎？' }, { ask: byWord });
  await d.cruise.go();
  await d.ws.open('c-over');
  d.ws.goSpace(2);
  assert.deepEqual(d.cruise.view().shut, [], 'open again: no longer listed as put away');
  await d.cruise.go();
  d.cruise.stop();
  const again = d.make();
  await again.go();
  assert.ok(d.open().includes('c-over') || d.ws.summary('c-over').open);
  await again.go({ all: true });
  assert.equal(d.ws.summary('c-over').open, false);
  again.stop(); d.ws.shutdown();
});

test('cruise: a tile looked at, typed in, just stopped, asking, at work, out of quota, or a 健檢 is never touched', async () => {
  const row = { open: true, mode: 'idle', at: OLD, movedAt: OLD };
  const how = { watched: false, drafted: false, stillMs: 600000, now: NOW };
  assert.equal(leftAlone(row, how), '');
  const kept = [[{ mode: 'chat' }], [{ queued: 1 }], [{ asking: 1 }], [{ tasks: 1 }], [{ shell: true }], [{ outside: 7 }], [{ spent: true }], [{ lost: 'x' }], [{ check: { kind: 'fix' } }],
    [{ audit: { of: 'c' } }], [{ empty: true }], [{ open: false }], [{ movedAt: NOW - 60000 }], [{}, { watched: true }], [{}, { drafted: true }]];
  kept.forEach(([change, now]) => assert.notEqual(leftAlone({ ...row, ...change }, { ...how, ...now }), '', JSON.stringify([change, now])));
  assert.equal(endingOf([user, say('做到一半'), { kind: 'error', text: "You've hit your 5-hour limit" }]), null);
  assert.equal(endingOf([user, say('做到一半'), { kind: 'line', text: '已停下' }]), null);
  assert.equal(endingOf([user]), null);

  const d = desk({ 'c-seen': '好了，要不要順便改 B？', 'c-typed': '好了，要不要順便改 B？' }, { ask: byWord, drafted: (id) => id === 'c-typed' });
  d.ws.setLayout({ space: 1, tiles: ['c-seen', 'c-typed'], focus: 'c-seen', full: false, visible: true });
  await d.cruise.go({ all: true });
  assert.deepEqual(d.open(), ['c-seen', 'c-typed'], 'the one he looks at stays');
  assert.equal(d.asked.length, 0);
  d.ws.goSpace(2);
  d.ws.setChosen('c-seen');
  await d.cruise.go({ all: true });
  assert.deepEqual(d.ws.summary('c-seen').open, false, 'only chosen in the list the button was pressed in: looked at like the rest');
  d.cruise.stop(); d.ws.shutdown();
});

test('cruise: one spoken to while it was being read stays; a model that cannot be asked puts nothing away', async () => {
  let ws = null;
  const d = desk({ 'c-over': '好了，要不要順便改 B？' }, { ask: async (prompt) => { await ws.send('c-over', { text: '好', images: [] }); return byWord(prompt); } });
  ws = d.ws;
  assert.equal((await d.cruise.go()).shut, 0);
  assert.deepEqual(d.open(), ['c-over']);
  d.cruise.stop(); d.ws.shutdown();
  const e = desk({ 'c-one': '好了，要不要順便改 B？', 'c-two': '好了，要不要順便改 B？' }, { ask: async () => { throw new Error('limit'); } });
  assert.deepEqual(await e.cruise.go(), { ok: true, shut: 0, waits: 0, failed: true });
  assert.equal(e.asked.length, 1, 'the rest could not be asked either');
  e.cruise.stop(); e.ws.shutdown();
});

test('cruise: a model that says over of something that cannot be undone is not believed; nonsense is unsure', async () => {
  const d = desk({ 'c-dep': '都改好了。部署的事等你說。' }, { ask: async () => '{"verdict":"done","result":"改好了","ask":"要現在部署嗎？"}' });
  await d.cruise.go();
  assert.deepEqual(d.open(), ['c-dep']);
  assert.equal(d.cruise.view().waits.length, 1);
  d.cruise.stop(); d.ws.shutdown();
  assert.equal(readVerdict('I think it is done').verdict, 'unsure');
  assert.equal(readVerdict('{"verdict":"close it"}').verdict, 'unsure');
  assert.equal(byRule({}, '做完：\n1. ✓ a\n2. ✗ b').verdict, 'waiting');
  assert.equal(byRule({ job: { state: 'wait' } }, '選 A 還是 B，你決定').verdict, 'waiting');
});

test('cruise: the switch is kept across a restart, and the summary tile of before is taken away', () => {
  const d = desk({ 'c-one': '好' });
  assert.equal(d.cruise.view().on, false, 'off until he turns it on');
  d.cruise.set(true);
  d.cruise.stop();
  const again = d.make();
  assert.equal(again.view().on, true);
  again.stop();
  d.ws.shutdown();
  const id = 'f-0123456789ab';
  const saved = { space: 1, spaces: { 1: { tiles: ['c-0123456789ab', id], focus: id } }, files: { [id]: { path: '', cruise: true, at: 1 } }, convs: { 'c-0123456789ab': { name: 'n' } } };
  const kept = tidy(saved, 'C:\\home');
  assert.deepEqual([kept.files, kept.spaces[1].tiles], [{}, ['c-0123456789ab']], 'the summary tile there used to be is gone, the others stay');
});

test('cruise: which lines hold unsent words is known by page; before any page has said, every one may', () => {
  const routes = createUpdateRoutes({ update: null, dataDir: '', emit: () => {}, busy: () => ({ convs: [], resting: false }) });
  assert.equal(routes.drafted('c-0123456789ab'), true);
  routes.post('/api/typing', { page: 'abc123', typing: true, convs: ['c-0123456789ab', '../x'] });
  assert.deepEqual([routes.drafted('c-0123456789ab'), routes.drafted('c-ba9876543210')], [true, false]);
  routes.pageGone('abc123');
  assert.deepEqual([routes.drafted('c-0123456789ab'), routes.drafted('c-ba9876543210')], [true, false], 'the page is gone, its words are not');
  routes.post('/api/typing', { page: 'def456', typing: false, convs: [] });
  assert.equal(routes.drafted('c-0123456789ab'), false);
});

test('cruise: a question asked of haiku leaves no session', () => {
  const args = claudeArgs({ sessionId: '11111111-1111-4111-8111-111111111111', lean: true, model: 'haiku', unkept: true });
  assert.ok(args.includes('--no-session-persistence'));
  assert.ok(!claudeArgs({ sessionId: '11111111-1111-4111-8111-111111111111' }).includes('--no-session-persistence'));
});

test('cruise: 好 on a row says what the button under the answer says, and is never there for what cannot be undone', () => {
  assert.deepEqual(yesOf('我打算分三步。\n\n照這樣做嗎？', ''), { text: '好', quote: '照這樣做嗎？' });
  assert.equal(yesOf('文章寫好了。\n\n要我現在推上線嗎？', ''), null, 'a push is opened and read');
  assert.equal(yesOf('都好了。\n\n照這樣做嗎？', '要把舊資料刪掉嗎？'), null, 'also when only the model said what it is');
  assert.equal(yesOf('要 A 單欄，還是 B 雙欄？', ''), null, 'a choice is no yes');
  assert.equal(yesOf('第一步刪除全部舊資料。\n\n第二步整理目錄。\n\n第三步產生報表。\n\n照這樣做嗎？', ''), null, 'the step that cannot be undone stands far above the question');
  assert.equal(yesOf('等你說好再改首頁。\n\n配色要 A 還是 B？', ''), null, 'the yes would answer another question than the one shown');
  assert.deepEqual(marksOf({ waits: [{ id: 'c', ask: '要動手嗎？', at: 1, yes: { text: '好', quote: '照這樣做嗎？' } }], shut: [] }).c.ask, '照這樣做嗎？', 'the row shows the words the 好 answers');
});

test('等你: one tray for all that waits, questions first; one press each; what 巡航 closed is listed apart; 健檢 are left out of both', async () => {
  const d = desk({ 'c-over': '改好了。\n\n要不要順便改 B？', 'c-plan': '我打算分三步。\n\n照這樣做嗎？', 'c-push': '文章寫好了。\n\n要我現在推上線嗎？' }, { ask: byWord });
  await d.cruise.go();
  d.ws.setCruised(marksOf(d.cruise.view()));
  const at = Date.now();
  const more = [
    { kind: 'conv', id: 'done', name: 'd', mode: 'idle', open: true, at, job: { state: 'review', goal: 'g', done: [{ text: 'a', ok: true }], workMs: 0 } },
    { kind: 'conv', id: 'may', name: 'm', mode: 'chat', open: true, at, asking: 1 },
    { kind: 'conv', id: 'check', name: 'k', mode: 'idle', open: false, at, unreadAt: at, check: { kind: 'fix' }, job: { state: 'review', goal: 'g', done: [], workMs: 0 } },
  ];
  const rows = ['c-over', 'c-plan', 'c-push'].map((id) => ({ ...d.ws.summary(id), kind: 'conv' })).concat(more);
  const by = Object.fromEntries(rows.map((row) => [row.id, row]));
  assert.deepEqual(rows.map(trayOf), ['shut', 'wait', 'wait', 'wait', 'wait', 'checks']);
  const laid = lay(arrange(rows, 'unread'), rows, {});
  assert.deepEqual(laid.map((tray) => tray.title), ['等你', '巡航收掉的']);
  assert.equal(laid[0].rows[laid[0].rows.length - 1].id, 'done', 'what is to be taken stands after the questions');
  assert.equal(laid.hidden, 1, 'the 健檢 is shown with the closed ones only');
  assert.deepEqual(['c-over', 'c-plan', 'c-push', 'done', 'may', 'check'].map((id) => (pressOf(by[id]) || {}).word), ['就做這個', '好', '打開', '收下', '打開', undefined]);
  assert.deepEqual([underline(by['c-plan']), underline(by['c-over'])], ['問：照這樣做嗎？', '它還問：要不要順便改 B？']);
  assert.deepEqual(inboxOf(rows), { waiting: 4, unread: 0, busy: 1 });
  assert.equal(lampWords(inboxOf(rows)), '等你 4');
  const running = { kind: 'conv', id: 'r', name: 'r', mode: 'chat', open: false, at, check: { kind: 'fix' } };
  assert.deepEqual([trayOf(running), inboxOf([running]).busy], ['checks', 0], 'a 健檢 at work is on its own page too');
  assert.equal(lampWords({ waiting: 0, unread: 2, busy: 1 }), '2 封新回覆');
  await d.ws.send('c-plan', { text: '好', images: [] });
  assert.equal(needOf({ ...d.ws.summary('c-plan'), kind: 'conv' }), '', 'answered: it waits no more');
  d.cruise.stop(); d.ws.shutdown();
});
