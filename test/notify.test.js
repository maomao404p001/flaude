const test = require('node:test');
const assert = require('node:assert');
const Notify = require('../public/notify.js');

const conv = (over) => ({ id: 'c-1', name: 'webshop', mode: 'idle', asking: 0, queued: 0, open: true, space: 2, chat: false, cwd: 'C:\\code\\webshop', ...over });

/** The steps a run of summaries makes, as the notices that would be said. */
function run(summaries) {
  return summaries.reduce((acc, summary) => {
    const out = Notify.step(acc.seen, summary);
    return { seen: out.seen, said: out.notice ? [...acc.said, out.notice] : acc.said };
  }, { seen: {}, said: [] }).said;
}

test('a turn that ends is said once, with where the tile is', () => {
  const said = run([conv(), conv({ mode: 'chat' }), conv({ mode: 'chat' }), conv()]);
  assert.strictEqual(said.length, 1);
  assert.deepStrictEqual(said[0], { id: 'c-1', kind: 'done', title: 'webshop 做完了', body: '工作區 2 · webshop' });
});

test('a tile that starts asking is said, and its turn ending after the answer is said again', () => {
  const said = run([conv({ mode: 'chat' }), conv({ mode: 'chat', asking: 1 }), conv({ mode: 'chat', asking: 1 }), conv({ mode: 'chat' }), conv()]);
  assert.deepStrictEqual(said.map((one) => [one.kind, one.title]), [['ask', 'webshop 在等你回答'], ['done', 'webshop 做完了']]);
});

test('nothing for what was already so when the page came, a tile not open, or a sentence still queued', () => {
  assert.deepStrictEqual(run([conv({ asking: 1 }), conv({ asking: 1 })]), []);
  assert.deepStrictEqual(run([conv({ open: false, mode: 'chat' }), conv({ open: false })]), []);
  assert.deepStrictEqual(run([conv({ mode: 'chat' }), conv({ queued: 1 })]), []);
});

test('a chat tile says it is a chat', () => {
  assert.strictEqual(run([conv({ chat: true, mode: 'chat' }), conv({ chat: true })])[0].body, '工作區 2 · 聊天');
});

/** A page with a stand-in for the browser's Notification, its focus and its storage. */
function page({ permission = 'default', answer = 'granted', focused = false, stored = '' } = {}) {
  const shown = [];
  const asked = [];
  const notes = [];
  const opened = [];
  const kept = { 'flaude.notify': stored };
  class Notif {
    constructor(title, options) { this.title = title; this.options = options; shown.push(this); }
    close() { this.closed = true; }
  }
  Notif.permission = permission;
  Notif.requestPermission = () => { asked.push(1); Notif.permission = answer; return Promise.resolve(answer); };
  const win = { focused: 0, focus() { this.focused += 1; } };
  const notify = Notify.create({
    Notif, win, hasFocus: () => focused,
    storage: { get: (key) => kept[key] || '', set: (key, value) => { kept[key] = value; } },
    onOpen: (id) => opened.push(id), setNotice: (words) => notes.push(words),
  });
  return { notify, shown, asked, notes, opened, kept, win };
}

const finish = (notify) => { notify.onConv(conv({ mode: 'chat' })); notify.onConv(conv()); };

test('off until the key: nothing is shown and the browser is never asked', () => {
  const p = page({ permission: 'granted' });
  finish(p.notify);
  assert.strictEqual(p.shown.length, 0);
  assert.strictEqual(p.asked.length, 0);
});

test('the key asks the browser once, turns notices on, and is kept', async () => {
  const p = page();
  await p.notify.toggle();
  assert.strictEqual(p.asked.length, 1);
  assert.strictEqual(p.kept['flaude.notify'], 'on');
  // Said once, as it is turned on: the system must allow the browser's notices too.
  assert.match(p.notes.pop(), /桌面通知：開.*設定 → 系統 → 通知/);
  // A test notice at once, window in front or not, so he sees whether one arrives.
  assert.strictEqual(p.shown.length, 1);
  assert.strictEqual(p.shown[0].title, '通知開了');
  // Clicking the test notice brings the window up and opens no tile.
  p.shown[0].onclick();
  assert.strictEqual(p.win.focused, 1);
  assert.deepStrictEqual(p.opened, []);
  finish(p.notify);
  assert.strictEqual(p.shown.length, 2);
  assert.strictEqual(p.shown[1].title, 'webshop 做完了');
  assert.strictEqual(p.shown[1].options.tag, 'flaude-c-1');
});

test('a click on a notice brings the window and that tile up', async () => {
  const p = page({ stored: 'on', permission: 'granted' });
  finish(p.notify);
  p.shown[0].onclick();
  assert.strictEqual(p.win.focused, 1);
  assert.deepStrictEqual(p.opened, ['c-1']);
  assert.ok(p.shown[0].closed);
});

test('nothing while the window is the one in use', () => {
  const p = page({ stored: 'on', permission: 'granted', focused: true });
  finish(p.notify);
  assert.strictEqual(p.shown.length, 0);
});

test('the key again turns them off; a refusal leaves them off and says where to allow it', async () => {
  const on = page({ stored: 'on', permission: 'granted' });
  await on.notify.toggle();
  assert.strictEqual(on.kept['flaude.notify'], 'off');
  assert.match(on.notes.pop(), /桌面通知：關/);
  finish(on.notify);
  assert.strictEqual(on.shown.length, 0);

  const refused = page({ answer: 'denied' });
  await refused.notify.toggle();
  assert.notStrictEqual(refused.kept['flaude.notify'], 'on');
  assert.match(refused.notes.pop(), /沒有允許/);
});

test('turned on in another browser that has since lost the permission: nothing is shown', () => {
  const p = page({ stored: 'on', permission: 'denied' });
  finish(p.notify);
  assert.strictEqual(p.shown.length, 0);
});

test('Alt+Shift+N is the key, and the help sheet names it', () => {
  const { actionOf, KEY_GROUPS } = require('../public/keys.js');
  const key = (code, extra = {}) => ({ code, altKey: true, ctrlKey: false, metaKey: false, shiftKey: false, ...extra });
  assert.deepStrictEqual(actionOf(key('KeyN', { shiftKey: true })), { name: 'notify' });
  const row = KEY_GROUPS.flatMap((group) => group.rows).find((one) => one.keys === 'Alt+Shift+N');
  assert.match(row.does, /設定 → 系統 → 通知/);
});

test('a piece of work is said by what it is for, as its tile is titled', () => {
  const job = { state: 'run', goal: '學測英文依題型練習' };
  const said = run([conv({ mode: 'chat', job }), conv({ mode: 'chat', asking: 1, job: { ...job, state: 'wait' } })]);
  assert.deepStrictEqual(said.map((one) => one.title), ['學測英文依題型練習 在等你回答']);
  assert.deepStrictEqual(run([conv({ mode: 'chat', chat: true, job }), conv({ chat: true, job })]).map((one) => one.title), ['webshop 做完了'], 'a chat is never a piece of work');
});
