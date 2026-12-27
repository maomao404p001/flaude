const test = require('node:test');
const assert = require('node:assert/strict');
const { trayOf, nameOf, underline, titleOf } = require('../public/preview.js');
const { arrange, resettle, lay } = require('../public/inbox.js');

const job = (state, more = {}) => ({ state, goal: '學測英文依題型練習', workMs: 6 * 60000, auto: 2, done: null, ...more });
const NOW = Date.now();

test('board: work handed over stands first, by what it needs of the person, and is called by what it is for', () => {
  const rows = [
    { kind: 'conv', id: 'plain', name: '聊天', unreadAt: 5, at: 5, mode: 'idle', open: true },
    { kind: 'conv', id: 'run', name: '現在是怎樣（做事：allbox）· 交辦', mode: 'chat', open: true, at: 4, job: job('run') },
    { kind: 'conv', id: 'review', name: 'x', mode: 'idle', open: true, at: 3, job: job('review', { goal: '五科加 PTT 說法', done: [{ text: 'a', ok: true }, { text: 'b', ok: false }] }) },
    { kind: 'conv', id: 'wait', name: 'y', mode: 'idle', open: true, at: 2, reply: '好了', asked: '要推上線嗎？', job: job('wait', { goal: '' }) },
  ];
  const settled = arrange(rows, 'unread');
  const laid = lay(settled, rows, {});
  assert.deepEqual(laid.map((tray) => [tray.title, tray.rows.map((row) => row.id)]),
    [['等你', ['wait', 'review']], ['交辦在跑', ['run']], ['沒讀的', ['plain']]]);
  assert.equal(nameOf(rows[1]), '學測英文依題型練習');
  assert.equal(nameOf(rows[3]), 'y', 'no aim written yet: its own name');
  assert.equal(underline(rows[3]), '問：要推上線嗎？', 'waiting: the question it ended on');
  assert.equal(underline(rows[2]), '做完了 1/2 ✓ · 1 ✗ · 做了 6 分');
  assert.equal(underline(rows[1]), '做了 6 分 · 自己接了 2 次');
  assert.deepEqual(arrange(rows, 'busy').order.slice(0, 3), ['wait', 'review', 'run'], 'first, whichever order the rest is in');
});

test('board: a piece of work moves at once when what it needs changes; taken today it stands under 今天收下的, closed', () => {
  const running = { kind: 'conv', id: 'a', name: 'a', mode: 'chat', open: true, at: 1, job: job('run') };
  const settled = arrange([running], 'unread');
  assert.equal(resettle(settled, [running]), settled, 'running and still running: nothing moves');
  const waiting = { ...running, mode: 'idle', job: job('wait') };
  assert.equal(resettle(settled, [waiting]).tray.a, 'wait');
  const taken = { ...running, mode: 'idle', open: false, job: null, receipt: { goal: '學測英文依題型練習', ok: 4, n: 4, workMs: 52 * 60000, at: NOW } };
  assert.equal(trayOf(taken), 'taken');
  assert.equal(nameOf(taken), '學測英文依題型練習');
  assert.equal(underline(taken), '收下 · 4/4 ✓ · 做了 52 分');
  assert.deepEqual(lay(arrange([taken], 'unread'), [taken], {}).map((tray) => tray.title), ['今天收下的'], 'shown, not hidden with the closed ones');
  assert.equal(trayOf({ ...taken, receipt: { ...taken.receipt, at: NOW - 2 * 86400000 } }), 'closed', 'taken another day: closed like any other');
  assert.equal(trayOf({ ...taken, open: true }), 'read', 'opened again: a conversation like any other');
});

test('board: a waiting piece of work shows the question at the end of a long answer; spoken to again, a taken one leaves 今天收下的', () => {
  const { previewOf } = require('../public/preview.js');
  const long = `${'前面做了很多事。'.repeat(80)}\n\n**要推上線嗎？**`;
  assert.equal(previewOf([{ kind: 'user', text: '做' }, { kind: 'text', text: long }]).asked, '要推上線嗎？');
  const taken = { kind: 'conv', id: 'a', name: 'a', mode: 'idle', open: false, job: null, receipt: { goal: 'g', ok: 1, n: 1, workMs: 0, at: NOW } };
  assert.equal(trayOf({ ...taken, unreadAt: NOW }), 'unread');
  assert.equal(trayOf({ ...taken, mode: 'chat' }), 'busy');
});

test('tile title: a tile with work in hand is called by what the work is for; otherwise, and once taken, by its name', () => {
  const summary = { name: '現在是怎樣（做事：allbox）· 交辦', mode: 'chat', job: job('run') };
  assert.equal(titleOf(summary), '學測英文依題型練習');
  assert.equal(titleOf({ ...summary, job: job('run', { goal: '' }) }), summary.name, 'no aim written yet');
  assert.equal(titleOf({ ...summary, chat: true }), summary.name, 'a chat tile is never a piece of work');
  const taken = { name: 'n', mode: 'idle', job: null, receipt: { goal: '舊的', at: NOW } };
  assert.equal(titleOf(taken), 'n', 'open again after it was taken: not the old receipt');
});

test('tile badge: beside the title, what the work needs; the bar no longer repeats what it is for', () => {
  const { badgeOf } = require('../public/preview.js');
  const { turnStep } = require('../public/inbox.js');
  const { html } = require('../public/jobbar.js');
  const base = { name: 'n', mode: 'idle' };
  assert.deepEqual(badgeOf({ ...base, job: job('wait') }), { text: '等你', cls: 'wait' });
  assert.deepEqual(badgeOf({ ...base, job: job('review', { done: [{ text: 'a', ok: true }, { text: 'b', ok: true }, { text: 'c', ok: false }] }) }), { text: '待收 2/3 ✓', cls: 'review' });
  assert.deepEqual(badgeOf({ ...base, mode: 'chat', job: job('run') }), { text: '交辦中', cls: 'run' });
  assert.deepEqual(badgeOf(base), { text: '', cls: '' });
  assert.deepEqual(badgeOf({ ...base, chat: true, job: job('wait') }), { text: '', cls: '' });
  const ended = turnStep({ a: 1 }, { id: 'a', name: 'n', open: true, space: 1, mode: 'idle', job: job('review') }, 9000, 'b').say;
  assert.equal(ended, 'Claude 做完了：學測英文依題型練習 · 工作區 1');
  const bar = html({ ...job('run'), acts: 1 }, { busy: false, now: 0 });
  assert.ok(!bar.includes('學測英文依題型練習'), 'the title says it already');
  assert.match(html({ ...job('run', { goal: '' }), acts: 1 }, { busy: false, now: 0 }), /它正在寫目的/);
});

test('terminal tray: what is open in a terminal and quiet there stands right under the board, ready to take over', () => {
  const { inTerminal } = require('../public/preview.js');
  const { prefixActionOf } = require('../public/keys.js');
  const rows = [
    { kind: 'conv', id: 'read', name: 'r', mode: 'idle', open: true, at: 9 },
    { kind: 'session', id: 'sess', name: 's', live: true, mode: 'idle', at: 3 },
    { kind: 'conv', id: 'held', name: 'h', outside: true, mode: 'idle', open: false, at: 2 },
    { kind: 'session', id: 'talking', name: 't', live: true, mode: 'chat', at: 1 },
    { kind: 'session', id: 'answered', name: 'a', live: true, mode: 'idle', unreadAt: 5, at: 1 },
    { kind: 'conv', id: 'job', name: 'j', mode: 'idle', open: true, at: 1, job: job('review') },
  ];
  const laid = lay(arrange(rows, 'unread'), rows, {});
  assert.deepEqual(laid.map((tray) => [tray.title, tray.rows.map((row) => row.id)]),
    [['等你', ['job']], ['終端機開著的', ['sess', 'held', 'answered']], ['在跑', ['talking']], ['讀過的', ['read']]]);
  assert.deepEqual(rows.filter(inTerminal).map((row) => row.id), ['sess', 'held', 'answered'], 'what Ctrl+K T takes: not one at work; one whose answer was read in the terminal is there too');
  const settled = arrange(rows, 'unread');
  const taken = rows.map((row) => (row.id === 'sess' ? { ...row, kind: 'conv', live: false, open: true } : row));
  assert.equal(resettle(settled, taken).tray.sess, 'read', 'taken over: it leaves the tray at once');
  assert.equal(prefixActionOf({ code: 'KeyT' }), 'takeall');
});

test('list pages: what is open in a terminal, at work there or not, has a page of its own (Alt+T)', () => {
  const { pageOf } = require('../public/preview.js');
  const { listActionOf } = require('../public/keys.js');
  assert.equal(pageOf({ kind: 'session', live: true, mode: 'chat' }), 'terminal');
  assert.equal(pageOf({ kind: 'conv', outside: true, mode: 'idle' }), 'terminal');
  assert.equal(pageOf({ kind: 'session', live: false }), 'flaude', 'no longer running anywhere: Flaude\'s to open');
  assert.equal(pageOf({ kind: 'conv', open: true, mode: 'chat' }), 'flaude');
  assert.deepEqual(listActionOf({ altKey: true, code: 'KeyT' }), { name: 'page' });
});

test('list grouped by project (Ctrl+K G): one tray a project, the one last heard from first, the unread first inside; the board stays on top', () => {
  const { groupByProject, tidyOf } = require('../public/inbox.js');
  const rows = [
    { kind: 'conv', id: 'a1', name: 'a1', cwd: 'C:\\code\\allbox', mode: 'idle', open: true, at: 5 },
    { kind: 'conv', id: 'a2', name: 'a2', cwd: 'C:\\code\\allbox', mode: 'idle', open: true, at: 1, unreadAt: 2 },
    { kind: 'conv', id: 'f1', name: 'f1', cwd: 'C:\\code\\flaude', mode: 'chat', open: true, at: 9 },
    { kind: 'conv', id: 'c1', name: 'c1', chat: true, mode: 'idle', open: true, at: 3, unreadAt: 3 },
    { kind: 'conv', id: 'j1', name: 'j1', cwd: 'C:\\code\\allbox', mode: 'idle', open: true, at: 8, job: job('review') },
    { kind: 'conv', id: 'a3', name: 'a3', cwd: 'C:\\code\\allbox', mode: 'idle', open: true, at: 4, asking: 1 },
    { kind: 'conv', id: 't1', name: 't1', cwd: 'C:\\code\\members', mode: 'idle', open: false, at: 7, receipt: { goal: 'g', ok: 1, n: 1, workMs: 0, at: NOW } },
  ];
  const laid = groupByProject(lay(arrange(rows, 'unread'), rows, {}));
  assert.deepEqual(laid.map((tray) => [tray.title, tray.rows.map((row) => row.id)]),
    [['等你', ['a3', 'j1']], ['flaude', ['f1']], ['allbox · 1 沒讀', ['a2', 'a1']], ['聊天 · 1 沒讀', ['c1']], ['今天收下的', ['t1']]]);
  assert.deepEqual(tidyOf(rows, rows[0]).map((row) => row.id), ['a1', 'a2'], 'Ctrl+K C: not the one asking, not the piece of work, not another project');
  assert.deepEqual(tidyOf(rows, rows[2]).map((row) => row.id), [], 'one at work stays');
  const more = rows.concat({ kind: 'conv', id: 'other', name: 'o', cwd: 'D:\\else\\allbox', mode: 'idle', open: true, at: 1 },
    { kind: 'conv', id: 'dev', name: 'd', cwd: 'C:\\code\\allbox', mode: 'idle', open: true, at: 1, shell: true });
  assert.deepEqual(tidyOf(more, rows[0]).map((row) => row.id), ['a1', 'a2'], 'another folder of the same name is another project; a running command keeps its tile');
  assert.equal(groupByProject(lay(arrange(more, 'unread'), more, {})).filter((tray) => tray.title.startsWith('allbox')).length, 2);
});
