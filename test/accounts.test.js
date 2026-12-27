/** More than one subscription: who runs next, what the accounts share, and what each keeps to itself (lib/accounts.js). */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { createAccounts, resetOf, SPENT } = require('../lib/accounts');
const { tempDir } = require('./fixtures/tmp');

const NOW = new Date(2026, 11, 24, 21, 0).getTime();
const WEEKLY = "You've hit your weekly limit · resets Dec 29, 7pm (Asia/Taipei)";

/** Two accounts' worth of a machine: the first account's folder with things in it, and a login that answers as told. */
function setup({ people = {}, ...more } = {}) {
  const root = tempDir('flaude-accounts-');
  const mainDir = path.join(root, '.claude');
  fs.mkdirSync(path.join(mainDir, 'projects', 'shop'), { recursive: true });
  fs.mkdirSync(path.join(mainDir, 'skills'));
  fs.writeFileSync(path.join(mainDir, 'projects', 'shop', 'talk.jsonl'), 'hello');
  fs.writeFileSync(path.join(mainDir, 'settings.json'), '{"a":1}');
  fs.writeFileSync(path.join(mainDir, '.credentials.json'), 'secret');
  fs.writeFileSync(path.join(root, '.claude.json'), JSON.stringify({ oauthAccount: { email: 'one' }, mcpServers: { x: { command: 'x' } } }));
  const clock = { now: NOW };
  const heard = [];
  const logins = [];
  const who = { main: 'one@x.com', ...people };
  const make = () => createAccounts({ dataDir: path.join(root, 'data'), mainDir, mainJson: path.join(root, '.claude.json'), now: () => clock.now,
    onChange: () => heard.push(1), login: (env) => { logins.push(env); return true; }, lookMs: 5,
    status: async (env) => { const id = env.CLAUDE_CONFIG_DIR ? 'next' : 'main'; return { loggedIn: Boolean(who[id]), email: who[id] || '', plan: 'max' }; }, ...more });
  return { root, mainDir, clock, heard, logins, who, make, accounts: make() };
}

async function withTwo(more) {
  const t = setup(more);
  const { id } = t.accounts.add();
  t.who.next = t.who.next || 'two@x.com';
  await t.accounts.refresh();
  // The login is done: nothing is watched for any more, so nothing is written once the test's folder is gone.
  t.accounts.close();
  return { ...t, id, dir: path.join(t.root, 'data', 'accounts', id) };
}

test('accounts: when the limit is back is read from what Claude Code says', () => {
  assert.equal(resetOf(WEEKLY, NOW), new Date(2026, 11, 29, 19, 0).getTime());
  assert.equal(resetOf("You've hit your session limit · resets 3:30am", NOW), new Date(2026, 11, 25, 3, 30).getTime());
  assert.equal(resetOf('5-hour limit reached ∙ resets 11pm', NOW), new Date(2026, 11, 24, 23, 0).getTime());
  assert.equal(resetOf('resets Jan 2, 12am', NOW), new Date(2027, 0, 2, 0, 0).getTime(), 'over the new year');
  assert.equal(resetOf('no word of it', NOW), 0);
});

test('accounts: only the whole subscription\'s limit counts, not one model\'s or another error', () => {
  [WEEKLY, "You've hit your limit · resets 3pm", "You've hit your session limit", 'Claude usage limit reached.', '5-hour limit reached ∙ resets 3pm'].forEach((text) => assert.match(text, SPENT));
  ["You've hit your Fable limit · resets Dec 22, 7pm", 'API Error: 529 overloaded', 'the prompt is too long'].forEach((text) => assert.doesNotMatch(text, SPENT));
});

test('accounts: with one account nothing is different', () => {
  const t = setup();
  assert.deepEqual(t.accounts.ready(t.accounts.current()), {});
  assert.equal(t.accounts.spend('main', WEEKLY), null);
  assert.equal(t.accounts.current(), 'main', 'there is no other to go to');
});

test('accounts: the first is spent, the second takes over, and the first is back when its limit is', async () => {
  const t = await withTwo();
  assert.equal(t.accounts.current(), 'main');
  const swap = t.accounts.spend('main', WEEKLY);
  assert.equal(swap.to, t.id);
  assert.match(swap.says, /帳號 1（one）的額度用完了（12\/29 19:00 恢復），改用帳號 2（two）/);
  assert.equal(t.accounts.current(), t.id);
  assert.equal(t.make().current(), t.id, 'also after a restart');
  t.clock.now = new Date(2026, 11, 29, 19, 1).getTime();
  assert.equal(t.accounts.current(), 'main');
  const before = t.heard.length;
  t.accounts.tick();
  assert.equal(t.heard.length, before + 1, 'the page is told');
});

test('accounts: all spent says when the first is back, and stays', async () => {
  const t = await withTwo();
  t.accounts.spend('main', WEEKLY);
  const none = t.accounts.spend(t.id, "You've hit your session limit · resets 11pm");
  assert.equal(none.to, undefined);
  assert.match(none.stuck, /最早 12\/24 23:00 恢復/);
});

test('accounts: switched off, it stays where it is and says how to change', async () => {
  const t = await withTwo();
  t.accounts.setAuto(false);
  assert.match(t.accounts.spend('main', WEEKLY).stuck, /自動換帳號關著/);
  assert.equal(t.accounts.current(), 'main');
  assert.deepEqual(t.accounts.use(t.id), { ok: true });
  assert.equal(t.accounts.current(), t.id);
});

test('accounts: one not logged in, or the same account twice, is never gone to', async () => {
  const t = setup();
  const { id } = t.accounts.add();
  assert.equal(t.accounts.spend('main', WEEKLY).to, undefined);
  assert.match(t.accounts.use(id).error, /還沒登入/);
  t.who.next = 'one@x.com';
  await t.accounts.refresh();
  assert.equal(t.accounts.list().accounts[1].twin, 1);
  assert.equal(t.accounts.current(), 'main');
  assert.match(t.accounts.use(id).error, /同一個帳號/);
  t.accounts.close();
});

test('accounts: the conversations and settings are shared; the login is not', async () => {
  const t = await withTwo();
  assert.deepEqual(t.accounts.ready(t.id), { CLAUDE_CONFIG_DIR: t.dir });
  assert.equal(fs.readFileSync(path.join(t.dir, 'projects', 'shop', 'talk.jsonl'), 'utf8'), 'hello');
  fs.writeFileSync(path.join(t.dir, 'projects', 'shop', 'new.jsonl'), 'from two');
  assert.equal(fs.readFileSync(path.join(t.mainDir, 'projects', 'shop', 'new.jsonl'), 'utf8'), 'from two', 'one conversation, whichever account it is on');
  assert.equal(fs.existsSync(path.join(t.dir, '.credentials.json')), false);
  const own = JSON.parse(fs.readFileSync(path.join(t.dir, '.claude.json'), 'utf8'));
  assert.deepEqual([own.mcpServers, own.oauthAccount], [{ x: { command: 'x' } }, undefined]);
  const settings = path.join(t.mainDir, 'settings.json');
  fs.writeFileSync(settings, '{"a":2}');
  // Changed a moment later: two writes within one tick of the disk's clock have the same time (Linux).
  const later = new Date(Date.now() + 5000);
  fs.utimesSync(settings, later, later);
  t.accounts.ready(t.id);
  assert.equal(fs.readFileSync(path.join(t.dir, 'settings.json'), 'utf8'), '{"a":2}', 'settings changed since are taken over');
});

test('accounts: taking one away takes its folder and nothing it was linked to', async () => {
  const t = await withTwo();
  t.accounts.use(t.id);
  assert.match(t.accounts.remove(t.id, () => true).error, /正在用/);
  assert.deepEqual(t.accounts.remove(t.id), { ok: true });
  assert.equal(fs.existsSync(t.dir), false);
  assert.equal(fs.readFileSync(path.join(t.mainDir, 'projects', 'shop', 'talk.jsonl'), 'utf8'), 'hello');
  assert.equal(t.accounts.current(), 'main');
  assert.match(t.accounts.remove('main').error, /不能移除/);
});

test('accounts: a login done in the window is noticed, and one never done is taken up again', async () => {
  const t = setup();
  const one = t.accounts.add();
  assert.equal(t.accounts.add().id, one.id, 'no second empty one');
  assert.equal(t.logins.length, 2);
  t.who.next = 'two@x.com';
  for (const end = Date.now() + 3000; Date.now() < end && !t.accounts.list().accounts[1].loggedIn;) await new Promise((r) => setTimeout(r, 5));
  assert.equal(t.accounts.list().accounts[1].email, 'two@x.com');
  t.accounts.close();
});

test('accounts: a file that is not what it should be leaves the first account', () => {
  const t = setup();
  fs.mkdirSync(path.join(t.root, 'data'), { recursive: true });
  fs.writeFileSync(path.join(t.root, 'data', 'accounts.json'), JSON.stringify({ prefer: '../x', list: [{ id: '../../x', loggedIn: true }, null] }));
  assert.deepEqual(t.make().list().accounts.map((one) => one.id), ['main']);
});

/* ---- in a conversation, over HTTP, and on the page ---- */
const { createConversation } = require('../lib/conversation');
const { createLimitsByAccount } = require('../lib/limits');
const { createAccountRoutes } = require('../lib/accountroutes');
const Page = require('../public/accounts.js');

function talk(accounts) {
  const procs = [];
  const conv = createConversation({
    spawnClaude: (opts) => { const proc = { opts, sent: [], closed: false, send: (text) => proc.sent.push(text), interrupt() {}, close: () => { proc.closed = true; } }; procs.push(proc); return proc; },
    emit: () => {}, store: { load: () => ({}), save: () => {} }, others: { ask() {}, snapshot: () => ({}), names: () => [], clear() {} },
    saveBaton: () => 'b.md', relayAt: 250000, homeDir: 'C:\\home', onwardMs: 0, accounts });
  const init = (proc) => proc.opts.onRow({ type: 'system', subtype: 'init', session_id: 'x', model: 'claude-opus-5-5' });
  const spent = (proc) => proc.opts.onRow({ type: 'result', is_error: true, result: WEEKLY });
  return { procs, conv, init, spent, kinds: (kind) => conv.snapshot().items.filter((it) => it.kind === kind) };
}

test('accounts: a sentence that meets the limit goes again on the next account, in the same session, before what was queued', async () => {
  const two = await withTwo();
  const t = talk(two.accounts);
  t.conv.submit({ text: '一' });
  const [first] = t.procs;
  assert.equal(first.opts.account, 'main');
  t.init(first);
  t.conv.submit({ text: '二' });
  t.spent(first);
  const next = t.procs[1];
  assert.equal(first.closed, true);
  assert.deepEqual([next.opts.account, next.opts.resume, next.sent], [two.id, first.opts.sessionId, ['一']]);
  assert.match(t.kinds('line')[0].text, /改用帳號 2（two），同一句再送一次/);
  assert.equal(t.kinds('error').length, 0);
  // Both spent: the error stands, once, and it says when the first is back.
  t.init(next);
  t.spent(next);
  assert.equal(t.kinds('error').length, 1);
  assert.match(t.kinds('line').pop().text, /最早 12\/29 19:00 恢復/);
});

test('accounts: a round cut off after a tool ran goes on from there, and its sentence is not said twice', async () => {
  const two = await withTwo();
  const t = talk(two.accounts);
  t.conv.submit({ text: '下單' });
  const [first] = t.procs;
  t.init(first);
  first.opts.onRow({ type: 'assistant', message: { id: 'm1', content: [{ type: 'tool_use', id: 'tu1', name: 'Bash', input: { command: 'order' } }] } });
  first.opts.onRow({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'tu1', content: 'ok' }] } });
  t.spent(first);
  for (const end = Date.now() + 3000; Date.now() < end && t.procs.length < 2;) await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual([t.procs[1].opts.account, t.procs[1].sent], [two.id, ['繼續']]);
  assert.match(t.kinds('line')[0].text, /從停下的地方接著做/);
});

test('accounts: chosen by hand, a waiting conversation goes on with its next sentence on the other', async () => {
  const two = await withTwo();
  const t = talk(two.accounts);
  t.conv.submit({ text: '一' });
  t.init(t.procs[0]);
  t.procs[0].opts.onRow({ type: 'result', is_error: false, result: '好' });
  two.accounts.use(two.id);
  t.conv.submit({ text: '二' });
  assert.deepEqual([t.procs[0].closed, t.procs[1].opts.account, t.procs[1].opts.resume, t.procs[1].sent], [true, two.id, t.procs[0].opts.sessionId, ['二']]);
});

test('accounts: another error changes nothing', async () => {
  const two = await withTwo();
  const t = talk(two.accounts);
  t.conv.submit({ text: '一' });
  t.init(t.procs[0]);
  t.procs[0].opts.onRow({ type: 'result', is_error: true, result: 'API Error: 529 overloaded' });
  assert.deepEqual([t.procs.length, two.accounts.current(), t.kinds('error').length], [1, 'main', 1]);
});

test('accounts: each keeps its own limits, and the bar is told whose they are only when there are more', async () => {
  const keep = () => { let kept = null; return { put: (x) => { kept = x; return kept; }, current: () => kept }; };
  const one = setup();
  assert.equal(createLimitsByAccount({ accounts: one.accounts, main: keep(), other: keep }).current(), null);
  const two = await withTwo();
  const limits = createLimitsByAccount({ accounts: two.accounts, main: keep(), other: keep });
  limits.put({ windows: [{ name: 'seven_day', used: 100 }] });
  two.accounts.use(two.id);
  assert.deepEqual(limits.current(), { windows: [], account: 2 }, 'nothing of the first one\'s');
  assert.equal(limits.of('main').windows[0].used, 100);
});

test('accounts: the routes take only an account\'s id, and answer with the list', async () => {
  const two = await withTwo();
  const routes = createAccountRoutes({ accounts: two.accounts, limits: () => null, busy: () => false });
  assert.equal(routes.post('/api/other', {}), null);
  assert.equal(routes.post('/api/accounts/constructor', {}), null);
  assert.equal(routes.post('/api/accounts/remove', { id: '../..' }).status, 400);
  assert.equal(routes.post('/api/accounts/use', { id: 'a-00000000' }).status, 409);
  const done = routes.post('/api/accounts/use', { id: two.id });
  assert.deepEqual([done.status, done.json.accounts.map((each) => each.current)], [200, [false, true]]);
});

test('accounts: the sheet names each account and offers only what can be done with it', async () => {
  const two = await withTwo();
  two.accounts.spend('main', WEEKLY);
  const routes = createAccountRoutes({ accounts: two.accounts, limits: () => null, busy: () => false });
  const html = Page.html(routes.view(), { now: NOW });
  assert.match(html, /one@x\.com[\s\S]*用完了，週二 19:00 恢復[\s\S]*data-act="use" data-id="main"/);
  assert.match(html, /two@x\.com[\s\S]*使用中/);
  assert.doesNotMatch(html, /data-act="remove" data-id="main"/);
  assert.match(Page.html({ auto: true, accounts: [{ id: 'main', n: 1, email: '<b>', loggedIn: true, windows: [] }] }, { now: NOW }), /&lt;b&gt;/);
});

const tools = (proc) => {
  proc.opts.onRow({ type: 'assistant', message: { id: 'm1', content: [{ type: 'tool_use', id: 'tu1', name: 'Bash', input: { command: 'x' } }] } });
  proc.opts.onRow({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'tu1', content: 'ok' }] } });
};

test('accounts: cut off halfway with a sentence queued, the work goes on first and the sentence after it; none goes to the old process', async () => {
  const two = await withTwo();
  const t = talk(two.accounts);
  t.conv.submit({ text: '一' });
  const [first] = t.procs;
  t.init(first);
  tools(first);
  t.conv.submit({ text: '二' });
  t.spent(first);
  first.opts.onExit(1, '');
  assert.deepEqual([first.sent, t.procs[1].sent], [['一'], ['繼續']]);
  t.init(t.procs[1]);
  t.procs[1].opts.onRow({ type: 'result', is_error: false, result: '好' });
  assert.deepEqual(t.procs[1].sent, ['繼續', '二']);
  assert.equal(t.kinds('error').length, 0);
});

test('accounts: with every account spent, a queued sentence is not written to the process that is ending', async () => {
  const one = await withTwo();
  one.accounts.setAuto(false);
  const t = talk(one.accounts);
  t.conv.submit({ text: '一' });
  t.init(t.procs[0]);
  t.conv.submit({ text: '二' });
  t.spent(t.procs[0]);
  assert.deepEqual([t.procs[0].sent, t.procs[1].sent], [['一'], ['二']]);
});

test('accounts: one whose login stopped working is passed over', async () => {
  const two = await withTwo();
  two.accounts.use(two.id);
  assert.match(two.accounts.spend(two.id, 'Not logged in · Please run /login').says, /帳號 2（two）的登入失效了，改用帳號 1（one）/);
  assert.deepEqual([two.accounts.current(), two.accounts.list().accounts[1].loggedIn], ['main', false]);
  assert.equal(setup().accounts.spend('main', 'Not logged in · Please run /login'), null, 'one account: as it always was');
});

test('accounts: a shared folder that was moved is linked again, and settings of its own are kept until the first one\'s change', async () => {
  const t = await withTwo();
  const real = path.join(t.root, 'kit-a');
  fs.renameSync(path.join(t.mainDir, 'skills'), real);
  fs.symlinkSync(real, path.join(t.mainDir, 'skills'), 'junction');
  t.accounts.ready(t.id);
  fs.renameSync(real, path.join(t.root, 'kit-b'));
  fs.unlinkSync(path.join(t.mainDir, 'skills'));
  fs.symlinkSync(path.join(t.root, 'kit-b'), path.join(t.mainDir, 'skills'), 'junction');
  fs.writeFileSync(path.join(t.root, 'kit-b', 'x.md'), 'x');
  fs.writeFileSync(path.join(t.dir, 'settings.json'), '{"mine":1}');
  t.accounts.ready(t.id);
  assert.equal(fs.readFileSync(path.join(t.dir, 'skills', 'x.md'), 'utf8'), 'x');
  assert.equal(fs.readFileSync(path.join(t.dir, 'settings.json'), 'utf8'), '{"mine":1}');
});

test('accounts: another person logged in over the first account: the one before keeps its line, and its limits are not the new one\'s', async () => {
  const keep = () => { let kept = null; return { put: (x) => { kept = x; return kept; }, current: () => kept }; };
  const t = await withTwo();
  const limits = createLimitsByAccount({ accounts: t.accounts, main: keep(), other: keep });
  limits.put({ windows: [{ name: 'seven_day', used: 100, at: NOW }] });
  t.accounts.spend('main', WEEKLY);
  t.clock.now = NOW + 1000;
  // Each folder has its own login; the line kept for the one before has none yet.
  const status = async (env) => {
    const email = !env.CLAUDE_CONFIG_DIR ? 'three@x.com' : env.CLAUDE_CONFIG_DIR.endsWith(t.id) ? 'two@x.com' : '';
    return { loggedIn: Boolean(email), email, plan: 'pro' };
  };
  const again = createAccounts({ dataDir: path.join(t.root, 'data'), mainDir: t.mainDir, mainJson: path.join(t.root, '.claude.json'), now: () => t.clock.now, status, login: () => true });
  await again.refresh();
  const { accounts } = again.list();
  assert.deepEqual(accounts.map((one) => [one.email, one.loggedIn]), [['three@x.com', true], ['two@x.com', true], ['one@x.com', false]]);
  assert.deepEqual(accounts.map((one) => one.spentUntil), [0, 0, new Date(2026, 11, 29, 19, 0).getTime()]);
  const fresh = createLimitsByAccount({ accounts: again, main: { current: () => ({ windows: [{ name: 'seven_day', used: 100, at: NOW }, { name: 'five_hour', used: 5, at: NOW + 2000 }] }) }, other: keep });
  assert.deepEqual(fresh.of('main').windows.map((one) => one.name), ['five_hour']);
  assert.deepEqual(fresh.current().windows.map((one) => one.name), ['five_hour']);
  await again.refresh();
  assert.equal(again.list().accounts.length, 3, 'kept once');
  assert.match(Page.html(again.list(), { now: t.clock.now }), /one@x\.com[\s\S]*按「登入」接回來[\s\S]*data-act="login"/);
  again.close();
});

test('accounts: one that has a line of its own already is not kept a second time', async () => {
  const t = await withTwo({ people: { next: 'one@x.com' } });
  t.who.next = 'two@x.com';
  const again = t.make();
  await again.refresh();
  assert.deepEqual(again.list().accounts.map((one) => one.email), ['one@x.com', 'two@x.com']);
  again.close();
});
