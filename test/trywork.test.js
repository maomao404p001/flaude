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
  assert.match(html, /1 個檔[^]*\+1[^]*收下[^]*退[^]*打開那一格/);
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

test('trywork: an idea typed while the tile is at work begins in a copy at once, and its card follows it; the tile hears nothing of it', async () => {
  const t = await setup();
  await t.ws.send(t.id, { text: '先做別的' });
  const heard = JSON.stringify(t.procs[0].sent);
  assert.match(heard, /先做別的/);
  // Pasted from an answer: the marks of markdown are not part of its name.
  const said = `# 首頁加**深色模式**\n${'細節'.repeat(3000)}`;
  const picture = { type: 'image/png', data: 'AAAA' };
  const made = await t.trywork.idea(t.id, { text: said, images: [picture] });
  assert.equal(made.ok, true, made.error);
  assert.equal(t.ws.summary(t.id).mode, 'chat', 'the tile goes on with its own round');
  assert.equal(JSON.stringify(t.procs[0].sent), heard);
  const [, copy] = t.procs;
  assert.ok(copy.opts.cwd.startsWith(t.tries.dir));
  assert.ok(JSON.stringify(copy.sent[0]).includes('細節'.repeat(3000)), 'all of what was said is in the brief');
  const card = t.ws.items(t.id).find((one) => one.id === made.item);
  assert.deepEqual([card.picks[0].text, card.sent, card.states[0].s], ['首頁加深色模式', [0], 'work']);
  assert.ok(card.picks[0].brief.length < 2100, 'the card keeps the beginning');
  assert.deepEqual(t.lines().map((line) => [line.text, line.state]), [['首頁加深色模式', 'busy']]);
  fs.writeFileSync(path.join(copy.opts.cwd, 'a.txt'), 'one\ndark\n');
  t.reply(copy, '做好了。');
  assert.ok(await until(() => t.lines()[0].tried.result));
  assert.equal((await t.trywork.keep(t.lines()[0].id)).ok, true);
  assert.equal(fs.readFileSync(path.join(t.root, 'a.txt'), 'utf8'), 'one\ndark\n');
});

test('trywork: ideas said one right after the other never make two copies at the same moment', async () => {
  const t = await setup();
  let now = 0;
  let most = 0;
  const tries = { ...t.tries, start: async (cwd) => { now += 1; most = Math.max(most, now); try { return await t.tries.start(cwd); } finally { now -= 1; } } };
  const trywork = createTrywork({ workspace: t.ws, today: t.today, tries });
  const made = await Promise.all(['甲', '乙', '丙'].map((text) => trywork.idea(t.id, { text })));
  assert.deepEqual(made.map((one) => one.ok), [true, true, true]);
  assert.equal(most, 1);
  assert.deepEqual(t.lines().map((line) => line.text), ['甲', '乙', '丙']);
});

test('trywork: an idea that cannot begin leaves no card: no copy to be had, a copy already, a chat', async () => {
  const t = await setup();
  const cards = () => t.ws.items(t.id).filter((one) => one.kind === 'act').length;
  const broken = createTrywork({ workspace: t.ws, today: t.today, tries: { ...t.tries, start: async () => ({ error: '開不了副本' }) } });
  assert.equal((await broken.idea(t.id, { text: 'x' })).error, '開不了副本');
  assert.equal(cards(), 0);
  assert.equal((await t.trywork.idea(t.id, { text: 'x' })).ok, true, 'one that failed does not hold up the next');
  assert.match((await t.trywork.idea(t.lines()[0].convs[0].id, { text: 'y' })).error, /副本/);
  const chat = t.ws.startKept({ title: '聊' }, { text: '嗨' });
  assert.match((await t.trywork.idea(chat, { text: 'y' })).error, /Alt\+G/);
  assert.equal((await t.trywork.idea('c-000000000000', { text: 'y' })).missing, true);
});

test('trywork: the route of an idea takes words, and pictures only as pictures', async () => {
  const got = [];
  const routes = createTryRoutes({ trywork: { idea: async (id, input) => { got.push(input); return { ok: true }; } }, setupError: async () => '' });
  const status = async (body) => (await routes.post('/api/tries/idea', body)).status;
  assert.equal(await status({ id: '../x', text: 'a' }), 400);
  assert.equal(await status({ id: 'c-1', text: '  ' }), 400);
  assert.equal(await status({ id: 'c-1', text: 5 }), 400);
  assert.equal(await status({ id: 'c-1', text: 'a'.repeat(100001) }), 400);
  assert.equal(await status({ id: 'c-1', text: 'a', images: 'no' }), 400);
  assert.deepEqual(got, []);
  assert.equal(await status({ id: 'c-1', text: ' a ' }), 200);
  assert.deepEqual(got, [{ text: 'a', images: [] }]);
  // Seen live: a long one was refused here that Enter would have sent.
  assert.equal(await status({ id: 'c-1', text: 'a'.repeat(100000) }), 200);
});

test('picks: Ctrl+Enter is an idea for a copy; Enter, Shift+Enter and the Enter that ends a word being composed are not', () => {
  const key = (more) => ({ key: 'Enter', ctrlKey: true, ...more });
  assert.equal(Picks.isIdea(key()), true);
  assert.equal(Picks.isIdea(key({ ctrlKey: false, metaKey: true })), true);
  [{ ctrlKey: false }, { shiftKey: true }, { altKey: true }, { isComposing: true }, { key: 'a' }].forEach((more) => assert.equal(Picks.isIdea(key(more)), false));
});

test('picks: what is out in copies is said in one line by the input until it is taken or dropped', () => {
  const card = (text, s, more = {}) => ({ kind: 'act', picks: [{ text, brief: '' }], sent: [0], states: { 0: { s, ...more } } });
  assert.equal(Picks.outHtml([{ kind: 'text', text: 'x' }, card('甲', 'kept'), card('乙', 'dropped')]), '');
  assert.match(Picks.outHtml([card('甲', 'work', { n: 3 })]), /1 件在做[^]*甲/);
  const both = Picks.outHtml([card('<b>甲', 'ready'), card('乙', 'work'), card('丙', 'ready')]);
  assert.match(both, /2 件做完等你收[^]*1 件在做[^]*&lt;b&gt;甲[^]*收下/);
  assert.equal(Picks.outHtml([{ kind: 'act', picks: [{ text: 'a', brief: '' }], sent: null }]), '', 'a list still to be ticked is not out');
});

test('picks: the card of one idea does not say the same sentence twice', () => {
  const card = (text, brief) => ({ kind: 'act', picks: [{ text, brief }], sent: [0], states: { 0: { s: 'ready', made: '2 個檔' } } });
  const said = '很長的一句話，'.repeat(20);
  assert.equal(Picks.html(card(`${said.slice(0, 80)}…`, said)).includes('pikd'), false);
  assert.match(Picks.html(card('加深色模式', '改 a.txt')), /pikd[^]*改 a\.txt/);
  assert.equal(Picks.html(card('甲', '')).includes('件做完等你收'), false, 'its state stands beside it already');
});

test('trywork: a card with something still out stays in the thread however much is done after it; taken, it may fall off', async () => {
  const t = await setup();
  const { item } = await t.trywork.idea(t.id, { text: '甲' });
  const here = () => t.ws.items(t.id).some((one) => one.id === item);
  const fill = () => { for (let i = 0; i < 410; i += 1) t.ws.thread.card(t.id, { label: 'x' }); };
  fill();
  assert.equal(here(), true);
  t.reply(t.procs[1], '好了');
  assert.ok(await until(() => t.lines()[0].tried.result));
  assert.equal((await t.trywork.drop(t.lines()[0].id)).ok, true);
  fill();
  assert.equal(here(), false);
});

test('trywork: a conversation forked while something is out does not follow it: only the one that sent it off is told', async () => {
  const t = await setup();
  t.reply(t.procs[0], '好');
  const { item } = await t.trywork.idea(t.id, { text: '甲' });
  const made = await t.ws.fork(t.id);
  const other = typeof made === 'string' ? made : made.id;
  const copied = t.ws.items(other).filter((one) => one.kind === 'act');
  assert.equal(copied.length, 1);
  assert.equal(Picks.outHtml(copied), '');
  assert.match(Picks.outHtml(t.ws.items(t.id)), /1 件在做/);
  assert.ok(item);
});

test('picks: what is still to be ticked shows all of its brief, also one that begins with the title', () => {
  const pick = { text: '修改登入頁', brief: '修改登入頁，只調整手機版' };
  assert.match(Picks.html({ kind: 'act', picks: [pick] }), /pikd[^]*只調整手機版/);
});

/** An idea done in a copy while the project changed in the same place, and taken: its conversation is bringing both together. */
async function behind() {
  const t = await setup();
  const { item } = await t.trywork.idea(t.id, { text: '改 a' });
  const proc = t.procs[1];
  fs.writeFileSync(path.join(proc.opts.cwd, 'a.txt'), 'theirs\n');
  t.reply(proc, '好了');
  fs.writeFileSync(path.join(t.root, 'a.txt'), 'mine\n');
  const state = () => t.ws.items(t.id).find((one) => one.id === item).states[0];
  assert.ok(await until(() => state().made));
  const went = await t.trywork.take(t.id, item, 0);
  assert.equal(went.behind, true, went.error);
  const inCopy = (...args) => execFileSync('git', args, { cwd: proc.opts.cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  const merge = () => {
    inCopy('add', '-A');
    inCopy('commit', '-q', '-m', 'theirs');
    try { inCopy('merge', /git merge ([0-9a-f]{40})/.exec(JSON.stringify(proc.sent))[1]); } catch { /* the conflict */ }
    fs.writeFileSync(path.join(proc.opts.cwd, 'a.txt'), 'mine\ntheirs\n');
    inCopy('add', '-A');
    inCopy('commit', '-q', '-m', 'both');
  };
  return { ...t, item, proc, state, merge };
}

test('trywork: taken from the tile that sent it off, by its place on the card', async () => {
  const t = await setup();
  const { item } = await t.trywork.idea(t.id, { text: '改 a' });
  fs.writeFileSync(path.join(t.procs[1].opts.cwd, 'a.txt'), 'two\n');
  t.reply(t.procs[1], '好了');
  assert.match((await t.trywork.take(t.id, item, 1)).error, /找不到/);
  const done = await t.trywork.take(t.id, item, 0);
  assert.match(done.says, /收下了/);
  assert.equal(fs.readFileSync(path.join(t.root, 'a.txt'), 'utf8'), 'two\n');
});

test('trywork: taken once is enough: brought together with the project, it goes in by itself, and the tile says so', async () => {
  const t = await behind();
  assert.equal(t.state().s, 'merge');
  t.merge();
  t.reply(t.proc, '可以收了');
  assert.ok(await until(() => t.state().s === 'kept'), JSON.stringify(t.state()));
  assert.equal(fs.readFileSync(path.join(t.root, 'a.txt'), 'utf8'), 'mine\ntheirs\n');
  assert.ok(t.ws.items(t.id).some((one) => one.kind === 'line' && /收下了/.test(one.text)));
});

test('trywork: not brought together, or with its tests red, it waits for the person and nothing goes in', async () => {
  const left = await behind();
  left.reply(left.proc, '我停在一半');
  assert.ok(await until(() => left.state().s === 'ready'));
  const red = await behind();
  red.merge();
  red.proc.opts.onRow({ type: 'assistant', message: { id: 'r', content: [{ type: 'tool_use', id: 'tr', name: 'Bash', input: { command: 'npm test' } }] } });
  red.reply(red.proc, '有一個測試沒過', [{ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'tr', content: '# tests 3\n# pass 2\n# fail 1' }] } }]);
  assert.ok(await until(() => red.state().s === 'ready'));
  await new Promise((done) => { setTimeout(done, 400); });
  [left, red].forEach((t) => {
    assert.equal(t.state().s, 'ready');
    assert.equal(fs.readFileSync(path.join(t.root, 'a.txt'), 'utf8'), 'mine\n');
    assert.equal(t.proc.sent.length, 2, 'it is not asked over and over');
  });
});

test('picks: the line takes what it names; what is being brought together needs no one', () => {
  const card = (id, text, s) => ({ id, kind: 'act', picks: [{ text, brief: '' }], sent: [0], states: { 0: { s } } });
  assert.match(Picks.outHtml([card('i1-1', '甲', 'ready')]), /data-take[^]*收下[^]*Ctrl\+Enter/);
  assert.equal(Picks.outHtml([card('i1-1', '甲', 'work')]).includes('data-take'), false);
  const merging = Picks.outHtml([card('i1-1', '甲', 'merge')]);
  assert.match(merging, /合併/);
  assert.equal(merging.includes('data-take'), false);
  assert.deepEqual(Picks.firstReady([card('i1-1', '甲', 'work'), card('i1-2', '乙', 'ready')]), { item: 'i1-2', i: 0, text: '乙' });
  assert.equal(Picks.firstReady([card('i1-1', '甲', 'work')]), null);
});

test('trywork: brought together but red before a last command, or stopped before its answer: it waits for the person', async () => {
  const run = (id, command) => ({ type: 'assistant', message: { id, content: [{ type: 'tool_use', id: `t${id}`, name: 'Bash', input: { command } }] } });
  const out = (id, content) => ({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: `t${id}`, content }] } });
  const red = await behind();
  red.merge();
  red.reply(red.proc, '差不多了', [run('a', 'npm test'), out('a', '# tests 3\n# pass 2\n# fail 1'), run('b', 'git status'), out('b', 'clean')]);
  const cut = await behind();
  cut.merge();
  cut.ws.stop(cut.lines()[0].convs[0].id);
  cut.proc.opts.onRow({ type: 'result', is_error: true, result: '' });
  for (const t of [red, cut]) {
    assert.ok(await until(() => t.state().s === 'ready'), JSON.stringify(t.state()));
    assert.equal(fs.readFileSync(path.join(t.root, 'a.txt'), 'utf8'), 'mine\n');
  }
  // The person may still take it: said by hand, it goes in.
  assert.match((await cut.trywork.take(cut.id, cut.item, 0)).says, /收下了/);
});

test('trywork: the asking to bring both together did not get through: said so, and it can be taken again', async () => {
  const t = await setup();
  const { item } = await t.trywork.idea(t.id, { text: '改 a' });
  fs.writeFileSync(path.join(t.procs[1].opts.cwd, 'a.txt'), 'theirs\n');
  t.reply(t.procs[1], '好了');
  fs.writeFileSync(path.join(t.root, 'a.txt'), 'mine\n');
  const trywork = createTrywork({ workspace: { ...t.ws, send: async () => ({ error: '它正開在別的地方' }) }, today: t.today, tries: t.tries });
  assert.match((await trywork.take(t.id, item, 0)).error, /開在別的地方/);
  assert.equal(t.ws.items(t.id).find((one) => one.id === item).states[0].s, 'ready');
});

test('picks: Ctrl+Enter held down sends an idea once, and takes nothing after it', () => {
  const key = { key: 'Enter', ctrlKey: true };
  assert.equal(Picks.ideaKey(key), 'go');
  assert.equal(Picks.ideaKey({ ...key, repeat: true }), 'held');
  assert.equal(Picks.ideaKey({ ...key, ctrlKey: false }), '');
});

/** An idea done and taken in a project that is also kept elsewhere (a bare repository stands for GitHub). */
async function takenWithRemote(answer) {
  const t = await setup();
  const far = path.join(t.top, 'far.git');
  execFileSync('git', ['init', '-q', '--bare', far]);
  t.git('remote', 'add', 'origin', far);
  t.git('push', '-q', '-u', 'origin', 'HEAD');
  const { item } = await t.trywork.idea(t.id, { text: '我跟你講 那個 a 改一下啦' });
  fs.writeFileSync(path.join(t.procs[1].opts.cwd, 'a.txt'), 'two\n');
  t.reply(t.procs[1], answer);
  await t.trywork.take(t.id, item, 0);
  // Its folder goes by itself a moment later: the test does not end before that.
  assert.ok(await until(() => !fs.existsSync(t.procs[1].opts.cwd)));
  const state = () => t.ws.items(t.id).find((one) => one.id === item).states[0];
  return { ...t, item, state };
}

test('trywork: the commit is named by who did the work, not by the sentence as it was said; without a name, by that', async () => {
  const named = await takenWithRemote('改好了，測過。\n\n標題：fix: a.txt 的內容改成 two');
  assert.match(named.procs[1].sent[0], /標題：/);
  assert.equal(named.git('log', '-1', '--format=%s'), 'fix: a.txt 的內容改成 two');
  const plain = await takenWithRemote('改好了');
  assert.equal(plain.git('log', '-1', '--format=%s'), '我跟你講 那個 a 改一下啦');
});

test('trywork: taken and not yet pushed is said; 上線 hands it to the conversation, and it is done with once it is pushed', async () => {
  const t = await takenWithRemote('好了');
  assert.equal(t.state().live, 'no');
  assert.match(Picks.outHtml(t.ws.items(t.id)), /還沒上線[^]*data-ship/);
  const before = t.procs[0].sent.length;
  assert.equal((await t.trywork.ship(t.id)).ok, true);
  assert.equal(t.procs[0].sent.length, before + 1);
  assert.match(t.procs[0].sent[before], /上線[^]*push[^]*部署/);
  assert.equal(t.state().live, 'going');
  assert.equal(Picks.outHtml(t.ws.items(t.id)).includes('data-ship'), false);
  assert.match((await t.trywork.ship(t.id)).error, /沒有/, 'once is enough');
  t.reply(t.procs[0], '推不上去');
  assert.ok(await until(() => t.state().live === 'no'), 'not pushed: it can be asked again');
  await t.trywork.ship(t.id);
  t.git('push', '-q');
  t.reply(t.procs[0], '上線了');
  assert.ok(await until(() => !t.state().live));
  assert.equal(Picks.outHtml(t.ws.items(t.id)), '');
});

test('trywork: a project kept nowhere else has nothing to put online', async () => {
  const t = await setup();
  const { item } = await t.trywork.idea(t.id, { text: 'x' });
  fs.writeFileSync(path.join(t.procs[1].opts.cwd, 'a.txt'), 'two\n');
  t.reply(t.procs[1], '好了');
  await t.trywork.take(t.id, item, 0);
  assert.equal(Boolean(t.ws.items(t.id).find((one) => one.id === item).states[0].live), false);
});

test('picks: putting online has a key of its own: the one that takes, pressed twice, never does it', () => {
  const key = { key: 'Enter', ctrlKey: true, shiftKey: true };
  assert.equal(Picks.isShip(key), true);
  assert.equal(Picks.isShip({ ...key, repeat: true }), false);
  assert.equal(Picks.isShip({ ...key, shiftKey: false }), false);
  assert.equal(Picks.ideaKey(key), '');
});

test('trywork: 上線 names the commits that were taken; pushed but not deployed, it can be asked for again', async () => {
  const t = await takenWithRemote('好了');
  const before = t.procs[0].sent.length;
  await t.trywork.ship(t.id);
  assert.ok(t.procs[0].sent[before].includes(t.git('rev-parse', '--short', 'HEAD')));
  t.git('push', '-q');
  t.reply(t.procs[0], '推了，但部署失敗。\n\n上線結果：沒成功');
  assert.ok(await until(() => t.state().live === 'again'));
  assert.match(Picks.outHtml(t.ws.items(t.id)), /還沒上線[^]*data-ship/);
  // Another round that has nothing to do with it does not make it online.
  await t.ws.send(t.id, { text: '別的事' });
  t.reply(t.procs[0], '好');
  await new Promise((done) => { setTimeout(done, 300); });
  assert.equal(t.state().live, 'again');
  await t.trywork.ship(t.id);
  t.reply(t.procs[0], '好了。\n\n上線結果：成功');
  assert.ok(await until(() => !t.state().live));
});

test('trywork: a card of something not online yet does not fall off; stopped with Flaude while going online, it can be asked for again', async () => {
  const t = await takenWithRemote('好了');
  for (let i = 0; i < 410; i += 1) t.ws.thread.card(t.id, { label: 'x' });
  assert.equal(t.state().live, 'no');
  await t.trywork.ship(t.id);
  assert.equal(t.state().live, 'going');
  const card = () => createStore(path.join(t.top, 'data')).forConv(t.id).load().items.find((one) => one.id === t.item);
  assert.ok(await until(() => { try { return card().states[0].live === 'no'; } catch { return false; } }));
  t.ws.shutdown();
});

test('trywork: Enter sends an idea with what was said, without the tools; Ctrl+Enter sends the sentence alone', async () => {
  const t = await setup();
  await t.ws.send(t.id, { text: '先做別的' });
  const routed = await t.trywork.idea(t.id, { text: '首頁加深色模式', withTalk: true });
  assert.equal(routed.ok, true, routed.error);
  const told = JSON.stringify(t.procs[1].sent[0]);
  assert.match(told, /說過的話/);
  assert.match(told, /看看還缺什麼/);
  assert.match(told, /缺兩件。要做嗎？/);
  assert.equal(t.ws.items(t.id).find((one) => one.id === routed.item).routed, true);
  const plain = await t.trywork.idea(t.id, { text: '改標題' });
  assert.ok(!JSON.stringify(t.procs[2].sent[0]).includes('說過的話'));
  assert.equal(t.ws.items(t.id).find((one) => one.id === plain.item).routed, undefined);
});

test('trywork: a sentence waiting its turn moves to a copy, and leaves the tile; one already heard cannot', async () => {
  const t = await setup();
  await t.ws.send(t.id, { text: '先做別的' });
  await t.ws.send(t.id, { text: '首頁加深色模式' });
  const waiting = t.ws.items(t.id).find((one) => one.kind === 'user' && one.queued);
  const moved = await t.trywork.move(t.id, waiting.id);
  assert.equal(moved.ok, true, moved.error);
  assert.ok(!t.ws.items(t.id).some((one) => one.id === waiting.id), 'it is no longer in the tile');
  assert.match(JSON.stringify(t.procs[1].sent[0]), /首頁加深色模式/);
  t.reply(t.procs[0], '別的做好了');
  assert.ok(!JSON.stringify(t.procs[0].sent).includes('首頁加深色模式'), 'the tile never hears it');
  const heard = t.ws.items(t.id).find((one) => one.kind === 'user' && one.text === '先做別的');
  assert.equal((await t.trywork.move(t.id, heard.id)).missing, true);
});

test('trywork: a copy Enter sent off goes back to wait its turn in the tile; a Ctrl+Enter one does not', async () => {
  const t = await setup();
  await t.ws.send(t.id, { text: '先做別的' });
  const long = `首頁加深色模式${'細節'.repeat(1500)}`;
  const routed = await t.trywork.idea(t.id, { text: long, images: [{ type: 'image/png', data: 'AAAA' }], withTalk: true });
  // The stand-in for claude does not stop when asked: its round ends by itself first.
  t.reply(t.procs[1], '開始了');
  const back = await t.trywork.back(t.id, routed.item);
  assert.equal(back.ok, true, back.error);
  assert.equal(t.ws.items(t.id).find((one) => one.id === routed.item).states[0].s, 'dropped');
  const again = t.ws.items(t.id).find((one) => one.kind === 'user' && one.queued);
  assert.equal(again.text, long, 'the whole sentence, not the card\'s beginning');
  assert.equal((again.images || []).length, 1, 'with its picture');
  const plain = await t.trywork.idea(t.id, { text: '改標題' });
  assert.equal((await t.trywork.back(t.id, plain.item)).missing, true);
});
