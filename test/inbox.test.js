const test = require('node:test');
const assert = require('node:assert/strict');
const { arrange, resettle, lay, sendState, sendLine, fleetStep, worthTelling, HOLD_MS, LOST_MS, WORTH_MS } = require('../public/inbox.js');

const conv = (id, patch = {}) => ({ id, kind: 'conv', name: id, open: true, alive: true, mode: 'idle', unreadAt: 0, at: 1, ...patch });
const ids = (trays) => trays.map((tray) => `${tray.name}:${tray.rows.map((row) => row.id).join(',')}`);

test('inbox order: at work first, then unread, then read, then closed; the newest first in each', () => {
  const rows = [conv('r-old', { at: 5 }), conv('u-new', { unreadAt: 90 }), conv('gone', { open: false, alive: false, at: 50 }),
    conv('busy-old', { mode: 'chat', at: 3 }), conv('u-old', { unreadAt: 20 }), conv('r-new', { at: 70 }), conv('busy-new', { mode: 'chat', at: 60 })];
  const settled = arrange(rows);
  assert.deepEqual(settled.order, ['busy-new', 'busy-old', 'u-new', 'u-old', 'r-new', 'r-old', 'gone']);
  assert.deepEqual(ids(lay(settled, rows, { withClosed: true })), ['busy:busy-new,busy-old', 'unread:u-new,u-old', 'read:r-new,r-old', 'closed:gone']);
  assert.deepEqual(lay(settled, rows, { withClosed: true }).map((tray) => tray.title), ['在跑', '沒讀的', '讀過的', '已關閉']);
});

test('inbox order: the closed ones are left out until asked for, unless nothing else is there or something is being looked for', () => {
  const rows = [conv('a'), conv('gone', { open: false, alive: false })];
  const settled = arrange(rows, 'unread');
  assert.deepEqual(ids(lay(settled, rows, { first: 'unread' })), ['read:a']);
  assert.deepEqual(ids(lay(settled, rows, { first: 'unread', withClosed: true })), ['read:a', 'closed:gone']);
  assert.deepEqual(ids(lay(settled, [rows[1]], { first: 'unread' })), ['closed:gone'], 'nothing else is open');
  assert.deepEqual(ids(lay(settled, [rows[1]], { first: 'unread', looking: true })), ['closed:gone'], 'found by its words');
  assert.equal(lay(settled, rows, { first: 'unread' }).hidden, 1);
});

test('inbox order is held while the list is up: being read or answered changes a row\'s lamp, not its place', () => {
  const rows = [conv('u', { unreadAt: 9 }), conv('a', { at: 8 }), conv('b', { at: 3 })];
  const settled = arrange(rows, 'unread');
  const later = [conv('u', { unreadAt: 0 }), conv('a', { at: 8 }), conv('b', { at: 3, unreadAt: 50 })];
  const after = resettle(settled, later);
  assert.equal(after, settled, 'nothing went to work or stopped: the very same order');
  assert.deepEqual(ids(lay(after, later, { first: 'unread' })), ['unread:u', 'read:a,b']);
});

test('inbox order: only going to work, or stopping, moves a row; the others keep their places', () => {
  const rows = [conv('u', { unreadAt: 9 }), conv('a', { at: 8 }), conv('b', { at: 3 })];
  const settled = arrange(rows, 'unread');
  const working = [rows[0], rows[1], conv('b', { at: 3, mode: 'chat' })];
  const atWork = resettle(settled, working);
  assert.deepEqual(ids(lay(atWork, working, { first: 'unread' })), ['busy:b', 'unread:u', 'read:a']);
  const done = [rows[0], rows[1], conv('b', { at: 3, unreadAt: 77 })];
  const stopped = resettle(atWork, done);
  assert.deepEqual(ids(lay(stopped, done, { first: 'unread' })), ['unread:b,u', 'read:a'], 'it stopped with an answer: the newest, so first');
});

test('inbox order: a conversation that appears while the list is up goes to the end of its tray; one that is gone leaves', () => {
  const rows = [conv('a', { at: 8 }), conv('b', { at: 3 })];
  const settled = arrange(rows, 'unread');
  const next = [conv('new', { at: 99 }), rows[1]];
  const after = resettle(settled, next);
  assert.deepEqual(after.order, ['new', 'b']);
  assert.equal(HOLD_MS, 2500);
});

test('what was said from the list: on its way, then at work, and after 20 seconds with nothing, likely lost', () => {
  const pending = { id: 'a', text: '好', at: 1000 };
  assert.equal(sendState(null, conv('a'), 1000), '');
  assert.equal(sendState(pending, conv('a'), 1500), 'sending');
  assert.equal(sendState(pending, conv('a', { mode: 'chat' }), 1500), 'working');
  assert.equal(sendState(null, conv('a', { mode: 'chat' }), 1500), 'working');
  assert.equal(sendState(pending, conv('a'), 1000 + LOST_MS + 1), 'lost');
  assert.equal(sendState(pending, conv('b'), 1500), '', 'said to another conversation');
  assert.equal(LOST_MS, 20000);
  assert.deepEqual([sendLine('sending', '報表'), sendLine('working', '報表'), sendLine('lost', '報表'), sendLine('', '報表')],
    ['送出中…', '● 報表 在跑…', '好像沒送到，按 Enter 再送一次', '']);
});

test('fleet notice: two or more at work and all of them stopped while the list is away is said once', () => {
  let state = { most: 0 };
  const step = (busy, listUp) => { const out = fleetStep(state, busy, listUp); state = out.state; return out.say; };
  assert.equal(step(1, false), '');
  assert.equal(step(0, false), '', 'one alone is not a fleet');
  assert.equal(step(2, false), '');
  assert.equal(step(3, false), '');
  assert.equal(step(1, false), '');
  assert.equal(step(0, false), '全部跑完了：剛才同時在跑的 3 個對話都停了。Alt+U 看結果。');
  assert.equal(step(0, false), '', 'said once');
  step(2, false);
  assert.equal(step(0, true), '', 'the list is up: it is seen there');
});

test('a single conversation\'s "done" is worth saying only after a turn of 8 seconds in a tile that is not the one in use', () => {
  assert.equal(WORTH_MS, 8000);
  assert.equal(worthTelling({ worked: 8000, focused: false, open: true }), true);
  assert.equal(worthTelling({ worked: 7999, focused: false, open: true }), false);
  assert.equal(worthTelling({ worked: 60000, focused: true, open: true }), false);
  assert.equal(worthTelling({ worked: 60000, focused: false, open: false }), false);
});

test('the list\'s second page of keys: H shows or puts away the closed ones and says how many; the everyday keys are named after it', () => {
  const { prefixActionOf, PREFIX_HINT, PREFIX_EVERYDAY } = require('../public/keys.js');
  const key = (code, more = {}) => ({ code, ctrlKey: false, metaKey: false, altKey: false, ...more });
  assert.deepEqual(['KeyH', 'KeyR', 'KeyF', 'KeyX', 'KeyS', 'ArrowLeft', 'ArrowDown'].map((code) => prefixActionOf(key(code))),
    ['closed', 'rename', 'fork', 'close', null, 'left', 'middle'], 'S no longer turns the order over: there is one order');
  assert.equal(prefixActionOf(key('KeyH', { ctrlKey: true })), null);
  assert.match(PREFIX_HINT('busy', { withClosed: false, hidden: 3 }), /C 收掉這個專案停著的　H 顯示已關閉的對話（3）/);
  assert.match(PREFIX_HINT('busy', { withClosed: true, hidden: 0 }), /C 收掉這個專案停著的　H 收起已關閉的對話　/);
  assert.deepEqual(PREFIX_EVERYDAY, ['↑↓ 換對話', 'Alt+↑↓ 捲回覆', 'Alt+A 已讀', 'Shift+Tab 回剛剛那個', 'Alt+N 新對話', 'Alt+X 關掉', 'Enter 沒打字就打開']);
});

test('turn watch: a conversation\'s turn that ends says "Claude 做完了" with its name and workspace, once, and only when worth it', () => {
  const { turnStep } = require('../public/inbox.js');
  const row = (patch) => ({ id: 'a', name: '報表', open: true, space: 3, mode: 'idle', ...patch });
  let since = {};
  const step = (summary, now, focusId) => { const out = turnStep(since, summary, now, focusId); since = out.since; return out.say; };
  assert.equal(step(row({ mode: 'chat' }), 1000, 'b'), '');
  assert.equal(step(row({ mode: 'chat' }), 5000, 'b'), '', 'still at work: the start is not moved');
  assert.equal(step(row({}), 9000, 'b'), 'Claude 做完了：報表 · 工作區 3');
  assert.equal(step(row({}), 9500, 'b'), '', 'said once');
  step(row({ mode: 'chat' }), 10000, 'b');
  assert.equal(step(row({}), 12000, 'b'), '', 'a short turn');
  step(row({ mode: 'chat' }), 20000, 'a');
  assert.equal(step(row({}), 40000, 'a'), '', 'the tile in use');
});

test('what the list\'s line says before anything is typed: what Enter will do with this row, in the panel\'s words', () => {
  const { lineHint } = require('../public/inbox.js');
  assert.equal(lineHint(conv('a'), ''), '跟它說…　留空按 Enter 前往');
  assert.equal(lineHint(conv('a', { open: false, alive: false, kept: true }), ''), '跟它說…　留空按 Enter 開一格看它');
  assert.equal(lineHint(conv('a', { open: false, alive: false }), ''), '跟它說就把它接回來…　留空按 Enter 開成一格');
  assert.equal(lineHint(conv('a'), 'lost'), '剛剛那句好像沒送到，按 Enter 再送一次');
  assert.equal(lineHint(conv('a'), 'sending'), '送出中…');
  assert.equal(lineHint({ kind: 'session', id: 's', live: true }, ''), '它開在終端機裡。Enter 接過來在這裡聊（打了字就一起送）　Alt+B 分一場出來');
  assert.equal(lineHint({ kind: 'session', id: 's' }, ''), '跟它說就把它接回來…　留空按 Enter 開成一格');
  assert.equal(lineHint({ kind: 'draft', id: 'draft' }, ''), '第一句要問什麼？　留空按 Enter 改開成一格');
  assert.equal(lineHint({ kind: 'draft', id: 'draft', fork: 'a' }, ''), '接著想聊什麼？　留空按 Enter 改開成一格');
  assert.equal(lineHint({ kind: 'new', id: 'new' }, ''), '按 Enter 在這個資料夾開一格做事');
  assert.equal(lineHint(null, ''), '');
});

test('inbox order: the chosen row is never put away with the closed ones from under the cursor', () => {
  const rows = [conv('a'), conv('gone', { open: false, alive: false })];
  const settled = arrange(rows, 'unread');
  assert.deepEqual(ids(lay(settled, rows, { first: 'unread', keep: 'gone' })), ['read:a', 'closed:gone']);
  assert.equal(lay(settled, rows, { first: 'unread', keep: 'gone' }).hidden, 0);
  // One that was open when the list came up and closed since keeps its place, as the panel has it.
  const since = [conv('a', { open: false, alive: false }), rows[1]];
  assert.deepEqual(ids(lay(resettle(settled, since), since, { first: 'unread' })), ['read:a']);
});

test('inbox order: a closed one that has an answer waiting comes out of the closed tray even when its going to work was never seen', () => {
  const rows = [conv('a'), conv('gone', { open: false, alive: false })];
  const settled = arrange(rows, 'unread');
  const answered = [rows[0], conv('gone', { open: false, alive: false, unreadAt: 40 })];
  const after = resettle(settled, answered);
  assert.deepEqual(ids(lay(after, answered, { first: 'unread' })), ['unread:gone', 'read:a']);
});

test('a sentence the server holds as not arrived is offered again in the list, in words that say which kind', () => {
  const { lineHint } = require('../public/inbox.js');
  const row = (extra) => ({ kind: 'conv', id: 'c-a', name: '報表', mode: 'idle', queued: 0, ...extra });
  assert.equal(sendState(null, row({ lost: 'i1', cut: false }), 0), 'lost');
  assert.equal(sendState(null, row({ lost: 'i1', cut: true }), 0), 'cut');
  assert.equal(sendState(null, row({ lost: 'i1', mode: 'chat' }), 0), 'working', 'said again and at work: nothing more to offer');
  assert.match(sendLine('cut', '報表'), /重新啟動.*Enter/);
  assert.match(lineHint(row({ lost: 'i1', cut: true }), 'cut'), /Enter/);
});

test('a bubble says where its sentence stands when it is not simply said', () => {
  // The drawing module is the page's own: it is given the two it leans on, as the page gives them.
  global.self = { FlaudeMd: require('../public/md.js'), FlaudeAsking: require('../public/asking.js'), FlaudeDiff: require('../public/diff.js'), FlaudeAgents: require('../public/agents.js'), FlaudeOffer: require('../public/offer.js'), FlaudeHtml: require('../public/htmlframe.js'), FlaudeTestBar: require('../public/testbar.js'), FlaudeToolOut: require('../public/toolout.js'), FlaudeLive: require('../public/live.js'), FlaudeStamp: require('../public/stamp.js') };
  require('../public/view.js');
  const { describe } = global.self.FlaudeView;
  delete global.self;
  const named = (extra) => describe({ id: 'i1', kind: 'user', text: '嗨', ...extra }).className;
  assert.deepEqual([named({ queued: true }), named({ unsent: true }), named({ cut: true }), named({})], ['msg user queued', 'msg user unsent', 'msg user cut', 'msg user']);
  const css = require('fs').readFileSync(require('path').join(__dirname, '..', 'public', 'prose.css'), 'utf8');
  ['queued', 'unsent', 'cut'].forEach((name) => assert.match(css, new RegExp(`\\.msg\\.user\\.${name}::after \\{ content: "`)));
});

test('inbox: a list brought up before the server has answered says it is reading, not that nothing matches', () => {
  const { emptyLine } = require('../public/inbox.js');
  assert.equal(emptyLine(false), '讀取對話中…');
  assert.equal(emptyLine(true), '沒有符合的對話');
  const list = require('fs').readFileSync(require('path').join(__dirname, '..', 'public', 'list.js'), 'utf8');
  assert.match(list, /: emptyLine\(read\);\s+\$\('rows'\)\.innerHTML = rows\.length \? first \+ parts\.join\(''\) \+ last : `<div class="none">\$\{escapeHtml\(none\)\}</);
  assert.match(list, /all = \(await get\('\/api\/list'\)\)\.rows;\s+read = true;/);
  // Each time it is brought up it is read again: an empty list from last time is not taken for the answer.
  assert.match(list, /chosenId = '';\s+read = false;/);
});
