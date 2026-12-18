/** 打勾就去做: what is left is listed out of sight, the ticked things begin each in a copy, and come back to be taken or dropped. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { tempDir } = require('./fixtures/tmp');
const { createWorkspace } = require('../lib/workspace');
const { createStore } = require('../lib/store');
const { createOthers } = require('../lib/others');
const { createToday, tidyDay } = require('../lib/today');
const { createTries } = require('../lib/tries');
const { createTrywork, picksOf, runOf } = require('../lib/trywork');
const { createTryRoutes } = require('../lib/tryroutes');
const Picks = require('../public/picks.js');
const Face = require('../public/dayface.js');

const LISTED = '- 加深色模式\n  交代：在 `a.txt` 加一行，\n  用系統設定\n- 修 <b>標題</b>\n  交代：改 b.txt';
const until = async (check, ms = 15000) => { for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => { setTimeout(r, 10); })) if (check()) return true; return false; };

async function setup() {
  const top = fs.realpathSync.native(tempDir('flaude-trywork-'));
  const root = path.join(top, 'shop');
  fs.mkdirSync(root);
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
  git('init', '-q');
  [['user.name', 'T'], ['user.email', 't@example.com'], ['commit.gpgsign', 'false'], ['core.autocrlf', 'false'], ['core.hooksPath', path.join(top, 'none')]].forEach((pair) => git('config', ...pair));
  fs.writeFileSync(path.join(root, 'a.txt'), 'one\n');
  fs.writeFileSync(path.join(root, 'b.txt'), 'bee\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'first');
  const dataDir = path.join(top, 'data');
  const procs = [];
  let trywork = null;
  let today = null;
  const emit = (type, data) => { if (today && type !== 'day') today.onEvent(type, data); if (trywork) trywork.onEvent(type, data); };
  const spawnClaude = (opts) => { const proc = { opts, sent: [], closed: false, send(text) { proc.sent.push(text); }, interrupt() {}, close() { proc.closed = true; } }; procs.push(proc); return proc; };
  const store = createStore(dataDir);
  const others = createOthers({ emit });
  const ws = createWorkspace({ store, emit, others, spawnClaude, relayAt: 250000, homeDir: root, chatDir: path.join(top, 'chat'), saveBaton: () => 'b.md',
    sessions: { list: async () => [], load: async () => null }, keepImage: () => 'i', saveDelayMs: 0 });
  today = createToday({ store, workspace: ws, others, emit });
  const tries = createTries({ dataDir });
  trywork = createTrywork({ workspace: ws, today, tries });
  const reply = (proc, text, extra = []) => {
    proc.opts.onRow({ type: 'system', subtype: 'init', session_id: '48bcb928-9f44-47f3-86ff-1b0362261c69' });
    extra.forEach((row) => proc.opts.onRow(row));
    proc.opts.onRow({ type: 'assistant', message: { id: `m${Math.random()}`, content: [{ type: 'text', text }], usage: { input_tokens: 10 } } });
    proc.opts.onRow({ type: 'result', is_error: false, result: text });
  };
  const id = ws.startKept({ cwd: root, title: '店' }, { text: '看看還缺什麼' });
  reply(procs[0], '缺兩件。要做嗎？');
  /** The list made and the ticked ones sent off. */
  const sendOff = async (chosen) => {
    const listing = trywork.list(id);
    reply(procs[0], LISTED);
    const { item } = await listing;
    return { item, went: await trywork.go(id, item, chosen) };
  };
  return { top, root, git, ws, today, tries, trywork, procs, reply, id, sendOff, lines: () => today.view().lines };
}

test('trywork: the listing is read into things with their brief; "none" is none, and no more than six', () => {
  assert.deepEqual(picksOf(LISTED), [{ text: '加深色模式', brief: '在 `a.txt` 加一行，\n用系統設定' }, { text: '修 <b>標題</b>', brief: '改 b.txt' }]);
  assert.deepEqual(picksOf('沒有'), []);
  assert.equal(picksOf(Array.from({ length: 9 }, (_, i) => `${i + 1}. 第 ${i}`).join('\n')).length, 6);
});

test('trywork: listed out of sight, ticked, each begins in a copy of its own and is a line of the day', async () => {
  const t = await setup();
  const { item, went } = await t.sendOff([0, 1]);
  assert.deepEqual(went, { ok: true, n: 2 });
  const thread = t.ws.items(t.id);
  assert.equal(thread.some((one) => one.kind === 'text' && one.text.includes('交代')), false, 'the asking is not in the thread');
  assert.deepEqual(thread.find((one) => one.id === item).sent, [0, 1]);
  assert.equal((await t.trywork.go(t.id, item, [0])).error, '這張清單已經出發了');
  const [, first, second] = t.procs;
  assert.notEqual(first.opts.cwd, second.opts.cwd);
  assert.ok(first.opts.cwd.startsWith(t.tries.dir) && fs.existsSync(path.join(first.opts.cwd, 'a.txt')));
  assert.ok(t.tries.settingsFor(first.opts.cwd));
  assert.match(first.sent[0], /加深色模式[^]*用系統設定[^]*不要 push/);
  assert.deepEqual(t.lines().map((line) => [line.text, line.state]), [['加深色模式', 'busy'], ['修 <b>標題</b>', 'busy']]);
});

test('trywork: back, its numbers are on the line; taken, the project has it and the line is done; dropped, the line goes and the project is as it was', async () => {
  const t = await setup();
  await t.sendOff([0, 1]);
  const [, first, second] = t.procs;
  fs.writeFileSync(path.join(first.opts.cwd, 'a.txt'), 'one\ndark\n');
  fs.writeFileSync(path.join(second.opts.cwd, 'b.txt'), 'BAD\n');
  const [one, two] = t.lines();
  assert.match((await t.trywork.keep(one.id)).error, /還在做/);
  t.reply(first, '做好了，測試過了。');
  t.reply(second, '改了。');
  assert.ok(await until(() => t.lines().every((line) => line.tried.result)));
  const back = t.lines()[0];
  assert.deepEqual([back.state, back.tried.result.n, back.tried.result.added, back.tried.result.removed], ['waiting', 1, 1, 0]);
  const html = Face.rowHtml(back, 0, true);
  assert.match(html, /1 個檔[^]*\+1[^]*收下[^]*退[^]*討論/);
  assert.match(t.today.done(one.id, true).error, /收下/, 'a copy is settled first');
  assert.match(t.today.remove(one.id).error, /收下/);
  const [kept, again] = await Promise.all([t.trywork.keep(one.id), t.trywork.keep(one.id)]);
  assert.equal(kept.ok, true, kept.error);
  assert.match(again.error, /處理過/);
  assert.equal(fs.readFileSync(path.join(t.root, 'a.txt'), 'utf8'), 'one\ndark\n');
  assert.equal(t.git('log', '-1', '--format=%s'), '加深色模式');
  assert.equal(t.lines()[0].state, 'done');
  const gone = await t.trywork.drop(two.id);
  assert.match(gone.says, /沒有動過/);
  assert.equal(fs.readFileSync(path.join(t.root, 'b.txt'), 'utf8'), 'bee\n');
  assert.deepEqual(t.lines().map((line) => line.text), ['加深色模式']);
  assert.ok(await until(() => !fs.existsSync(first.opts.cwd) && !fs.existsSync(second.opts.cwd)));
  assert.equal(first.closed && second.closed, true);
});

test('trywork: the project moved on in the same place: its conversation is asked to bring both together, nothing is taken yet', async () => {
  const t = await setup();
  await t.sendOff([0]);
  const proc = t.procs[1];
  fs.writeFileSync(path.join(proc.opts.cwd, 'a.txt'), 'theirs\n');
  t.reply(proc, '好了');
  fs.writeFileSync(path.join(t.root, 'a.txt'), 'mine\n');
  const line = t.lines()[0];
  const done = await t.trywork.keep(line.id);
  assert.equal(done.behind, true, done.error);
  assert.match(proc.sent[1], /git merge [0-9a-f]{40}/);
  assert.equal(fs.readFileSync(path.join(t.root, 'a.txt'), 'utf8'), 'mine\n');
  assert.equal(t.lines()[0].state, 'busy');
});

test('trywork: the copy of a line is still known after the day was read from disk; one that does not hold together is not', () => {
  const tried = { id: 't-0123456789ab', root: 'r', dir: 'd', cwd: 'c', base: 'b' };
  const day = (one) => tidyDay({ lines: [{ id: 'l-1', text: 'x', tried: one }] }, '2026-12-15').lines[0].tried;
  assert.deepEqual(day(tried), tried);
  assert.equal(day({ ...tried, id: '../x' }), undefined);
  assert.equal(day({ ...tried, root: '' }), undefined);
});

test('trywork: a red run is not told once something was run or changed after it, nor a green one once a file was edited', () => {
  const ran = (passed, failed) => ({ kind: 'tool', name: 'Bash', run: { passed, failed } });
  const command = { kind: 'tool', name: 'Bash' };
  const edit = { kind: 'tool', name: 'Edit', diff: {} };
  assert.deepEqual(runOf([ran(0, 1)]), { passed: 0, failed: 1 });
  // Seen live: red first, as it should be, then the green run through a filter that left no summary to read.
  assert.equal(runOf([ran(0, 1), command]), null);
  assert.deepEqual(runOf([ran(0, 1), ran(3, 0), command]), { passed: 3, failed: 0 });
  assert.equal(runOf([ran(3, 0), edit]), null);
  assert.equal(runOf([command]), null);
});

test('trywork: the routes take only what they know', async () => {
  const routes = createTryRoutes({ trywork: { go: async () => ({ ok: true }), list: async () => ({ error: 'x', missing: true }) }, setupError: async () => '' });
  const status = async (url, body) => (await routes.post(url, body)).status;
  assert.equal(await routes.post('/api/other', {}), null);
  assert.equal(await status('/api/tries/go', { id: 'c-1', item: '../x', chosen: [0] }), 400);
  assert.equal(await status('/api/tries/go', { id: 'c-1', item: 'iabc-1', chosen: [] }), 400);
  assert.equal(await status('/api/tries/go', { id: 'c-1', item: 'iabc-1', chosen: ['0'] }), 400);
  assert.equal(await status('/api/tries/keep', { line: 'nope' }), 400);
});

test('picks: offered when an answer in a project leaves something open; the card is escaped, and spent once sent', () => {
  const at = { chat: false, mode: 'idle' };
  const said = (text) => [{ id: 'i1', kind: 'text', text }];
  assert.equal(Picks.offers(said('做好了。\n\n還有兩件，要做嗎？'), at), true);
  assert.equal(Picks.offers(said('要嗎？\n\n全部做完了。'), at), false);
  assert.equal(Picks.offers(said('要做嗎？'), { ...at, chat: true }), false);
  assert.equal(Picks.offers(said('要做嗎？'), { ...at, mode: 'chat' }), false);
  const card = { id: 'i2', kind: 'act', picks: picksOf(LISTED) };
  assert.equal(Picks.standing([card]), card);
  assert.equal(Picks.standing([{ ...card, sent: [0] }]), null);
  assert.match(Picks.html(card), /&lt;b&gt;標題/);
  assert.match(Picks.html({ ...card, sent: [1] }), /aria-pressed="false" disabled[^]*aria-pressed="true" disabled[^]*1 件出發了/);
});

test('trywork: a copy has no copies of its own; a line in a copy is not handed to anyone else', async () => {
  const t = await setup();
  await t.sendOff([0]);
  t.reply(t.procs[1], '好了，要做下一件嗎？');
  const line = t.lines()[0];
  const conv = line.convs[0].id;
  assert.match((await t.trywork.list(conv)).error, /副本/);
  assert.match((await t.today.hand(line.id, {})).error, /副本/);
  assert.equal(Picks.offers([{ id: 'i', kind: 'text', text: '要做嗎？' }], { chat: false, mode: 'idle', cwd: t.procs[1].opts.cwd }), false);
});

test('trywork: steps numbered inside a brief stay in it', () => {
  const picks = picksOf('- 做甲\n  交代：這樣做\n1. 先改\n2. 再測\n- 做乙\n\n  交代：b');
  assert.deepEqual(picks.map((one) => one.text), ['做甲', '做乙']);
  assert.match(picks[0].brief, /先改[^]*再測/);
});

test('trywork: some could not begin: only those that did are shown as gone', async () => {
  const t = await setup();
  let starts = 0;
  const tries = { ...t.tries, start: (cwd) => { starts += 1; return starts === 1 ? t.tries.start(cwd) : Promise.resolve({ error: '開不了副本' }); } };
  const trywork = createTrywork({ workspace: t.ws, today: t.today, tries });
  const listing = trywork.list(t.id);
  t.reply(t.procs[0], LISTED);
  const { item } = await listing;
  assert.match((await trywork.go(t.id, item, [0, 1])).error, /前面 1 件已經出發/);
  assert.deepEqual(t.ws.items(t.id).find((one) => one.id === item).sent, [0]);
});

test('trywork: a claude that will not stop keeps its folder: nothing is dropped', async () => {
  const t = await setup();
  await t.sendOff([0]);
  const trywork = createTrywork({ workspace: { ...t.ws, stop() {} }, today: t.today, tries: t.tries, restMs: 300 });
  assert.match((await trywork.drop(t.lines()[0].id)).error, /停不下來/);
  assert.equal(fs.existsSync(t.procs[1].opts.cwd), true);
  assert.equal(t.lines().length, 1);
});

test('trywork: taken, its folder goes at the next start should Flaude stop before that', async () => {
  const t = await setup();
  await t.sendOff([0]);
  const proc = t.procs[1];
  fs.writeFileSync(path.join(proc.opts.cwd, 'a.txt'), 'two\n');
  t.reply(proc, '好了');
  const trywork = createTrywork({ workspace: t.ws, today: t.today, tries: { ...t.tries, remove: async () => undefined } });
  assert.equal((await trywork.keep(t.lines()[0].id)).ok, true);
  assert.equal(fs.existsSync(proc.opts.cwd), true);
  await t.tries.sweep();
  assert.equal(fs.existsSync(proc.opts.cwd), false);
});

test('trywork: the card a thing was ticked on says how it stands: at work, back with its files, taken', async () => {
  const t = await setup();
  const { item } = await t.sendOff([0, 1]);
  const states = () => t.ws.items(t.id).find((one) => one.id === item).states;
  assert.deepEqual([states()[0].s, states()[1].s], ['work', 'work']);
  const [, first] = t.procs;
  t.trywork.onEvent('item', { conv: t.lines()[0].convs[0].id, item: { kind: 'tool', name: 'Edit', summary: 'a.txt\nmore' } });
  t.trywork.onEvent('item', { conv: t.lines()[0].convs[0].id, item: { kind: 'tool', name: 'Bash', summary: 'npm test' } });
  assert.deepEqual(states()[0], { s: 'work', doing: 'Bash npm test', n: 2 });
  fs.writeFileSync(path.join(first.opts.cwd, 'a.txt'), 'one\ndark\n');
  t.reply(first, '做好了。');
  assert.ok(await until(() => states()[0].made));
  assert.deepEqual([states()[0], states()[1].s], [{ s: 'ready', made: '1 個檔' }, 'work']);
  assert.equal((await t.trywork.keep(t.lines()[0].id)).ok, true);
  assert.equal(states()[0].s, 'kept');
  const Picks = require('../public/picks');
  const drawn = Picks.html({ picks: [{ text: 'a', brief: '' }, { text: 'b', brief: '' }], sent: [0, 1], states: { 0: { s: 'work', doing: '<Bash>', n: 3 }, 1: { s: 'ready', made: '2 個檔' } } });
  assert.match(drawn, /piks work[^]*tlive[^]*在做 · 第 3 步 · &lt;Bash&gt;[^]*做完，等你收 · 2 個檔[^]*1 件在做 · 1 件做完等你收/);
});
