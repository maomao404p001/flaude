const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createProjects } = require('../lib/projects');
const { rowsFor, looksLikePath, keepAt } = require('../public/projects.js');
const welcome = require('../public/welcome.js');
const { actionOf, KEYS, KEY_GROUPS, HINTS, hintsFor } = require('../public/keys.js');
const { createWorkspace } = require('../lib/workspace');
const Job = require('../lib/job');
const { createStore } = require('../lib/store');
const { createOthers } = require('../lib/others');
const { checkCarry } = require('../lib/http');
const { HANDOFF_PROMPT } = require('../lib/handoff');
const { tempDir } = require('./fixtures/tmp');

const key = (code, mods = {}) => ({ code, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, ...mods });
const UUIDS = ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222', '33333333-3333-4333-8333-333333333333',
  '44444444-4444-4444-8444-444444444444'];

/** A Claude config `projects/` folder with transcripts whose rows say which folder they ran in. */
function claudeDir(projects) {
  const dir = tempDir('flaude-projects-');
  projects.forEach(({ slug, cwd, files }) => {
    fs.mkdirSync(path.join(dir, slug));
    files.forEach(({ id, at }) => {
      const file = path.join(dir, slug, `${id}.jsonl`);
      fs.writeFileSync(file, `${JSON.stringify({ type: 'summary' })}\n${JSON.stringify({ type: 'user', cwd, message: { content: '嗨' } })}\n`);
      fs.utimesSync(file, at / 1000, at / 1000);
    });
  });
  return dir;
}

test('projects: the folders this machine has worked in, most recent first, with how many conversations each has', async () => {
  const dir = claudeDir([
    { slug: 'C--code-shop', cwd: 'C:\\code\\shop', files: [{ id: UUIDS[0], at: 5000000 }, { id: UUIDS[1], at: 9000000 }] },
    { slug: 'C--code-blog', cwd: 'C:\\code\\blog', files: [{ id: UUIDS[2], at: 7000000 }] },
    { slug: 'C--data-chat', cwd: 'C:\\data\\chat', files: [{ id: UUIDS[3], at: 9900000 }] },
  ]);
  fs.writeFileSync(path.join(dir, 'C--code-shop', 'notes.txt'), 'not a conversation');
  const projects = createProjects({ dir, exclude: ['C:\\data\\chat\\'], exists: () => true });
  assert.deepEqual((await projects.list()).filter((project) => !project.home), [
    { cwd: 'C:\\code\\shop', name: 'shop', at: 9000000, count: 2 },
    { cwd: 'C:\\code\\blog', name: 'blog', at: 7000000, count: 1 },
  ]);
});

test('projects: a folder that is gone is not offered, and a folder with nothing readable is skipped', async () => {
  const dir = claudeDir([
    { slug: 'C--code-gone', cwd: 'C:\\code\\gone', files: [{ id: UUIDS[0], at: 9000000 }] },
    { slug: 'C--code-here', cwd: 'C:\\code\\here', files: [{ id: UUIDS[1], at: 5000000 }] },
  ]);
  fs.mkdirSync(path.join(dir, 'empty'));
  fs.mkdirSync(path.join(dir, 'odd'));
  fs.writeFileSync(path.join(dir, 'odd', `${UUIDS[2]}.jsonl`), 'not json\n');
  const projects = createProjects({ dir, exists: (cwd) => cwd.endsWith('here') });
  assert.deepEqual((await projects.list()).filter((project) => !project.home).map((project) => project.name), ['here']);
  assert.deepEqual((await createProjects({ dir: path.join(dir, 'nowhere') }).list()).filter((project) => !project.home), []);
});

test('projects: the chat folder of any Flaude on this machine is not a project', async () => {
  const data = tempDir('flaude-otherdata-');
  fs.mkdirSync(path.join(data, 'chat'));
  fs.writeFileSync(path.join(data, 'workspace.json'), '{}');
  const plain = tempDir('flaude-plain-');
  fs.mkdirSync(path.join(plain, 'chat'));
  const dir = claudeDir([
    { slug: 'a', cwd: path.join(data, 'chat'), files: [{ id: UUIDS[0], at: 9000000 }] },
    { slug: 'b', cwd: path.join(plain, 'chat'), files: [{ id: UUIDS[1], at: 5000000 }] },
  ]);
  assert.deepEqual((await createProjects({ dir, home: 'Z:\\h', tmp: 'Z:\\t' }).list()).filter((project) => !project.home).map((project) => project.cwd), [path.join(plain, 'chat')]);
});

test('picker: nothing typed shows every project; typing narrows by name or folder; a path offers that folder', () => {
  const all = [{ cwd: 'C:\\code\\shop', name: 'shop', at: 2, count: 3 }, { cwd: 'D:\\work\\blog', name: 'blog', at: 1, count: 1 }];
  assert.deepEqual(rowsFor(all, '').map((row) => row.name), ['shop', 'blog']);
  assert.deepEqual(rowsFor(all, ' SHO ').map((row) => row.name), ['shop']);
  assert.deepEqual(rowsFor(all, 'work').map((row) => row.name), ['blog']);
  assert.deepEqual(rowsFor(all, 'zzz'), []);
  assert.deepEqual(rowsFor(all, 'C:\\new\\place'), [{ kind: 'path', cwd: 'C:\\new\\place', name: 'place' }]);
  assert.deepEqual(rowsFor(all, '~/x')[0].kind, 'path');
  assert.equal(looksLikePath('shop'), false);
});

test('welcome: each thing ticks off when it is done, and the list is gone for good once all are, or when dismissed', () => {
  const start = welcome.read('');
  assert.deepEqual(welcome.STEPS.map((step) => step.id), ['say', 'more', 'nod', 'work', 'list', 'others']);
  assert.equal(welcome.showing(start), true);
  const one = welcome.did(start, 'say');
  assert.deepEqual([one.done.say, start.done.say, welcome.showing(one)], [true, undefined, true]);
  assert.equal(welcome.did(one, 'say'), one, 'doing it again changes nothing');
  assert.equal(welcome.did(one, 'nope'), one);
  const all = welcome.STEPS.reduce((state, step) => welcome.did(state, step.id), start);
  assert.equal(welcome.showing(all), false);
  // Asking the other models needs them installed: the list is done without it.
  const without = welcome.STEPS.filter((step) => step.id !== 'others').reduce((state, step) => welcome.did(state, step.id), start);
  assert.equal(welcome.showing(without), false);
  assert.equal(welcome.did(start, 'others').done.others, true);
  assert.equal(welcome.showing(welcome.read(JSON.stringify(all))), false, 'remembered');
  assert.equal(welcome.showing(welcome.dismiss(one)), false);
  assert.deepEqual(welcome.read('not json'), start);
  assert.deepEqual(welcome.read('{"done":{"say":true,"x":1},"off":"yes"}'), { done: { say: true }, off: false });
  assert.ok(welcome.STEPS.every((step) => step.does && step.keys));
});

test('keys: Alt+G takes a chat to work; the sheet is grouped by what one wants to do, in plain words', () => {
  assert.deepEqual(actionOf(key('KeyG', { altKey: true })), { name: 'carry' });
  assert.deepEqual(actionOf(key('Enter', { altKey: true, shiftKey: true })), { name: 'work' });
  assert.deepEqual(KEY_GROUPS.map((group) => group.title), ['說話', '格子', '工作區', '做事', 'Claude 問你的時候', '問其他模型', '裝好的', '外觀', '今天'], 'talking and tiles first (docs/first-day.md)');
  assert.deepEqual(actionOf(key('KeyI', { altKey: true })), { name: 'others' });
  assert.deepEqual(actionOf(key('KeyC', { altKey: true })), { name: 'bring' });
  // The foot names the key that asks the other models only where there are any; the way to all keys stays last.
  assert.deepEqual(hintsFor([]), HINTS);
  const withModels = hintsFor(['codex', 'agy']);
  assert.ok(withModels.some(([keys, does]) => keys === 'Alt+I' && does === '第二意見'));
  assert.deepEqual(withModels[withModels.length - 1], HINTS[HINTS.length - 1]);
  // The foot names the few keys of every day (docs/superpowers/specs/2026-12-26-one-waiting-list-design.md).
  assert.equal(withModels.length, HINTS.length + 1);
  assert.equal(withModels.some(([keys]) => keys === 'Alt+L'), false);
  assert.deepEqual(KEYS, KEY_GROUPS.flatMap((group) => group.rows));
  assert.ok(KEY_GROUPS.find((group) => group.title === '做事').rows.some((row) => row.keys === 'Alt+G'));
  assert.ok(KEY_GROUPS.find((group) => group.title === '做事').rows.some((row) => row.keys === 'Alt+Shift+Enter' && row.does.includes('專案')));
  const words = KEYS.concat(HINTS.map(([keys, does]) => ({ keys, does }))).map((row) => row.does).join(' ');
  assert.equal(/session|token|cwd|relay|skill/i.test(words), false);
});

function setup(dataDir = tempDir('flaude-carry-')) {
  const events = [];
  const emit = (type, data) => events.push({ type, data });
  let n = 0;
  let clock = 1000;
  const procs = [];
  const spawnClaude = (opts) => { const proc = { opts, sent: [], closed: false, send(text) { proc.sent.push(text); }, interrupt() {}, close() { proc.closed = true; } }; procs.push(proc); return proc; };
  const ws = createWorkspace({ store: createStore(dataDir), emit, others: createOthers({ emit }), spawnClaude, relayAt: 250000,
    homeDir: 'C:\\home', chatDir: 'C:\\data\\chat', saveBaton: () => 'b.md', sessions: { list: async () => [], load: async () => null },
    newConvId: () => { n += 1; return `c-h${n}`; }, now: () => { clock += 1000; return clock; }, keepImage: () => 'i', saveDelayMs: 0,
    handoffTimeoutMs: 40 });
  const reply = (proc, text, usage = { input_tokens: 10 }) => {
    proc.opts.onRow({ type: 'system', subtype: 'init', session_id: 'x' });
    proc.opts.onRow({ type: 'assistant', message: { id: `m${clock += 1}`, content: [{ type: 'text', text }], usage } });
    proc.opts.onRow({ type: 'result', is_error: false, result: text });
  };
  return { ws, events, procs, reply, dataDir };
}

const HANDOFF = '要做什麼：幫首頁加上六十秒的快取。已經決定：放在反向代理那一層。步驟：改 router.js，加標頭，測一次。';

test('handoff: the chat is asked out of sight, a work tile opens in the project and is sent only the handoff', async () => {
  const t = setup();
  await t.ws.send('c-h1', { text: '首頁要不要加快取' });
  t.reply(t.procs[0], '要，放在反向代理那一層。', { input_tokens: 30000 });
  const before = t.ws.snapshot().items['c-h1'].length;
  const unreadBefore = t.ws.snapshot().convs['c-h1'].unreadAt;
  const going = t.ws.handoff('c-h1', 'C:\\code\\shop');
  assert.equal(t.ws.snapshot().convs['c-h1'].mode, 'pack');
  assert.equal(t.procs[0].sent[1], HANDOFF_PROMPT);
  t.reply(t.procs[0], HANDOFF);
  const done = await going;
  const snap = t.ws.snapshot();
  assert.deepEqual([snap.tiles, snap.focus], [['c-h1', done.id], done.id]);
  assert.deepEqual([snap.convs[done.id].chat, snap.convs[done.id].cwd, snap.convs[done.id].name], [false, 'C:\\code\\shop', '首頁要不要加快取（做事：shop）'], 'named by its project, not a second row with the chat\'s name');
  const work = snap.items[done.id];
  assert.deepEqual(work.map((item) => item.kind), ['line', 'user']);
  assert.equal(work[0].text, `從聊天帶來 · 聊了 1 回合、行李 3 萬，只帶 ${HANDOFF.length} 字過來`);
  assert.ok(work[1].text.endsWith(HANDOFF));
  assert.deepEqual([t.procs[1].opts.cwd, t.procs[1].opts.lean], ['C:\\code\\shop', false]);
  assert.ok(t.procs[1].sent[0].includes(HANDOFF) && t.procs[1].sent[0].endsWith(Job.RULES), 'handed over whole (lib/job.js)');
  const chat = snap.items['c-h1'];
  assert.equal(chat.length, before + 1, 'what the chat wrote for the handoff is not shown in the chat');
  assert.deepEqual([chat[chat.length - 1].kind, chat[chat.length - 1].text], ['line', '已帶到 shop 做事']);
  assert.deepEqual([snap.convs['c-h1'].mode, snap.convs['c-h1'].turns, snap.convs['c-h1'].unreadAt], ['idle', 1, unreadBefore],
    'the round nobody saw is not a turn of the talk and leaves nothing unread');
  assert.equal(snap.workDir, 'C:\\code\\shop');
});

test('handoff: only from a chat that has said something and is not in the middle of answering', async () => {
  const t = setup();
  assert.deepEqual(await t.ws.handoff('c-h1', 'C:\\code\\shop'), { error: '先聊幾句，再帶去做事' });
  await t.ws.send('c-h1', { text: '問' });
  assert.deepEqual(await t.ws.handoff('c-h1', 'C:\\code\\shop'), { error: '等它答完，再帶去做事' });
  t.reply(t.procs[0], '答');
  const work = t.ws.newTile({ cwd: 'C:\\code\\shop' });
  assert.deepEqual(await t.ws.handoff(work, 'C:\\code\\blog'), { error: '先做幾句，再帶去聊' }, 'from work the key goes the other way');
  assert.deepEqual(await t.ws.handoff('c-nope', 'C:\\code\\blog'), { error: '找不到這場對話' });
});

test('handoff: when the chat writes nothing usable or takes too long, nothing opens and the chat is as it was', async () => {
  const t = setup();
  await t.ws.send('c-h1', { text: '問' });
  t.reply(t.procs[0], '答');
  const short = t.ws.handoff('c-h1', 'C:\\code\\shop');
  t.reply(t.procs[0], '好');
  assert.deepEqual(await short, { error: '沒有整理成功，對話還在原地，可以再按一次' });
  const waiting = t.ws.handoff('c-h1', 'C:\\code\\shop');
  await new Promise((resolve) => { setTimeout(resolve, 80); });
  const slow = await waiting;
  assert.deepEqual(slow, { error: '沒有整理成功，對話還在原地，可以再按一次' });
  assert.equal(t.procs[0].closed, true, 'a round that ran out of time is not left writing into the chat');
  const snap = t.ws.snapshot();
  assert.deepEqual([snap.tiles, snap.convs['c-h1'].mode, snap.items['c-h1'].length], [['c-h1'], 'idle', 2]);
});

test('handoff: a branch of a chat can be taken to work before anything new is said in it', async () => {
  const t = setup();
  await t.ws.send('c-h1', { text: '首頁要不要加快取' });
  t.reply(t.procs[0], '要，放在反向代理那一層。');
  const branch = (await t.ws.fork('c-h1')).id;
  const going = t.ws.handoff(branch, 'C:\\code\\shop');
  assert.equal(t.procs[1].opts.fork, true, 'it continues the first conversation under an id of its own');
  t.reply(t.procs[1], HANDOFF);
  assert.ok((await going).id);
});

test('handoff: what was written in whole messages is not lost when only its beginning was streamed', async () => {
  const t = setup();
  await t.ws.send('c-h1', { text: '問' });
  t.reply(t.procs[0], '答');
  const going = t.ws.handoff('c-h1', 'C:\\code\\shop');
  const row = t.procs[0].opts.onRow;
  const first = '要做什麼：幫首頁加上六十秒的快取，放在反向代理那一層。';
  row({ type: 'stream_event', api_message_id: 'p1', event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: first } } });
  row({ type: 'assistant', message: { id: 'p1', content: [{ type: 'text', text: first }], usage: { input_tokens: 10 } } });
  row({ type: 'assistant', message: { id: 'p2', content: [{ type: 'text', text: '先不要部署，等使用者確認。' }], usage: { input_tokens: 10 } } });
  row({ type: 'result', is_error: false, result: 'x' });
  const done = await going;
  const sent = t.ws.snapshot().items[done.id][1].text;
  assert.ok(sent.includes(first) && sent.includes('先不要部署'), sent);
});

test('picker: a path copied with its quotes is still a path; the row chosen stays chosen when the list changes', () => {
  assert.deepEqual(rowsFor([], '"C:\\Users\\me\\My Project"'), [{ kind: 'path', cwd: 'C:\\Users\\me\\My Project', name: 'My Project' }]);
  const rows = [{ cwd: 'C:\\b' }, { cwd: 'C:\\a' }];
  assert.equal(keepAt(rows, 'C:\\a', 0), 1);
  assert.equal(keepAt(rows, 'C:\\gone', 1), 1);
  assert.equal(keepAt([], 'C:\\a', 3), 0);
});

test('http: taking a chat to work names the chat and an existing folder', () => {
  const dir = tempDir('flaude-carry-dir-');
  assert.deepEqual(checkCarry({ id: 'c-abc', cwd: dir }), { ok: true, value: { id: 'c-abc', cwd: dir, back: false } });
  assert.equal(checkCarry({ id: 'c-abc', cwd: path.join(dir, 'missing') }).ok, false);
  assert.equal(checkCarry({ id: '../x', cwd: dir }).ok, false);
  // With no folder it is the other direction, or back to where a chat came from: the workspace decides which.
  assert.deepEqual(checkCarry({ id: 'c-abc' }).value, { id: 'c-abc', cwd: '', back: false });
  assert.deepEqual(checkCarry({ id: 'c-abc', back: true, cwd: 7 }).value, { id: 'c-abc', cwd: '', back: true });
  assert.equal(checkCarry({ id: 'c-abc', cwd: 7 }).ok, false);
});

/** Real folders for the clean-list tests, with `tmp` pointed elsewhere so they are not taken for scratch. */
function tree() {
  const base = tempDir('flaude-tree-');
  const mk = (...parts) => { const dir = path.join(base, ...parts); fs.mkdirSync(dir, { recursive: true }); return dir; };
  return { base, mk };
}

test('projects: several folders of one repository are one row, named as the repository; a worktree counts as its repository', async () => {
  const { base, mk } = tree();
  const shop = mk('code', 'shop');
  mk('code', 'shop', '.git', 'worktrees', 'try');
  const web = mk('code', 'shop', 'apps', 'web');
  const copy = mk('code', 'shop-try');
  fs.writeFileSync(path.join(copy, '.git'), `gitdir: ${path.join(shop, '.git', 'worktrees', 'try').replace(/\\/g, '/')}\n`);
  const plain = mk('code', 'notes');
  const rel = mk('code', 'shop-rel');
  fs.writeFileSync(path.join(rel, '.git'), 'gitdir: ../shop/.git/worktrees/rel\n');
  const dir = claudeDir([
    { slug: 'r', cwd: rel, files: [{ id: UUIDS[1], at: 100 }] },
    { slug: 'a', cwd: web, files: [{ id: UUIDS[0], at: 9000000 }] },
    { slug: 'b', cwd: shop, files: [{ id: UUIDS[1], at: 5000000 }, { id: UUIDS[2], at: 4000000 }] },
    { slug: 'c', cwd: copy, files: [{ id: UUIDS[3], at: 9500000 }] },
    { slug: 'd', cwd: plain, files: [{ id: UUIDS[0], at: 7000000 }] },
  ]);
  const list = await createProjects({ dir, home: path.join(base, 'home'), tmp: path.join(base, 'tmp') }).list();
  assert.deepEqual(list.filter((project) => !project.home), [
    { cwd: shop, name: 'shop', at: 9500000, count: 5 },
    { cwd: plain, name: 'notes', at: 7000000, count: 1 },
  ]);
});

test('projects: scratch folders and Flaude data are not projects; the home folder is one quiet last row', async () => {
  const { base, mk } = tree();
  const home = mk('home');
  const real = mk('home', 'code', 'shop');
  const dir = claudeDir([
    { slug: 'a', cwd: home, files: [{ id: UUIDS[0], at: 9900000 }, { id: UUIDS[1], at: 100 }] },
    { slug: 'b', cwd: mk('tmp', 'claude', 's', 'scratchpad'), files: [{ id: UUIDS[1], at: 9800000 }] },
    { slug: 'c', cwd: mk('home', 'code', 'flaude', 'data-dev', 'scratch'), files: [{ id: UUIDS[2], at: 9700000 }] },
    { slug: 'd', cwd: real, files: [{ id: UUIDS[3], at: 5000000 }] },
    { slug: 'e', cwd: mk('home', 'AppData', 'Roaming', 'Claude', 'scratch-workspaces', 'x'), files: [{ id: UUIDS[0], at: 9600000 }] },
    { slug: 'f', cwd: mk('home', '.claude', 'skills'), files: [{ id: UUIDS[1], at: 9500000 }] },
  ]);
  const opts = { dir, home, tmp: path.join(base, 'tmp') };
  assert.deepEqual(await createProjects(opts).list(), [
    { cwd: real, name: 'shop', at: 5000000, count: 1 },
    { cwd: home, name: 'home', at: 9900000, count: 2, home: true },
  ]);
  // A repository at the home folder itself (dotfiles) does not swallow the projects under it.
  mk('home', '.git');
  assert.deepEqual((await createProjects(opts).list()).map((project) => project.cwd), [real, home]);
  // Never worked in: still reachable.
  const fresh = await createProjects({ dir: path.join(base, 'none'), home, tmp: opts.tmp }).list();
  assert.deepEqual(fresh, [{ cwd: home, name: 'home', at: 0, count: 0, home: true }]);
});

test('picker: the home row says what it is, is found by those words, and is chosen first only when it is alone', () => {
  const all = [{ cwd: 'C:\\code\\shop', name: 'shop', at: 2, count: 1 }, { cwd: 'C:\\Users\\me', name: 'me', at: 9, count: 3, home: true }];
  assert.deepEqual(rowsFor(all, '').map((row) => row.name), ['shop', '家目錄，不在任何專案裡']);
  assert.deepEqual(rowsFor(all, '家目錄').map((row) => row.cwd), ['C:\\Users\\me']);
  assert.deepEqual(rowsFor(all, 'sho').map((row) => row.cwd), ['C:\\code\\shop']);
});

test('projects: a folder that is not a full path is listed as it is, never looked for from where Flaude runs', async () => {
  const dir = claudeDir([{ slug: 'a', cwd: path.join('some', 'folder'), files: [{ id: UUIDS[0], at: 9000000 }] }]);
  const list = await createProjects({ dir, exists: () => true, home: 'Z:\\h', tmp: 'Z:\\t' }).list();
  assert.deepEqual(list.filter((project) => !project.home).map((project) => project.cwd), [path.join('some', 'folder')]);
});

test('projects: with nearby, a folder beside a used project can be picked though Claude never ran in it', async () => {
  const fsx = require('fs'); const osx = require('os'); const pathx = require('path');
  const base = tempDir('flaude-near-');
  const kept = pathx.join(base, 'code'); const dir = pathx.join(base, 'transcripts');
  ['used', 'never', '.hidden', 'node_modules'].forEach((name) => fsx.mkdirSync(pathx.join(kept, name), { recursive: true }));
  fsx.mkdirSync(pathx.join(dir, 'slug'), { recursive: true });
  fsx.writeFileSync(pathx.join(dir, 'slug', '11111111-1111-4111-8111-111111111111.jsonl'), `${JSON.stringify({ cwd: pathx.join(kept, 'used') })}\n`);
  const { createProjects: make } = require('../lib/projects');
  const opts = { dir, home: pathx.join(base, 'home'), tmp: pathx.join(base, 'tmp') };
  const names = async (extra) => (await make({ ...opts, ...extra }).list()).map((row) => row.name);
  assert.deepEqual((await names({ nearby: true })).slice(0, 2), ['used', 'never']);
  assert.ok(!(await names({ nearby: true })).includes('.hidden') && !(await names({ nearby: true })).includes('node_modules'));
  assert.ok(!(await names({})).includes('never'));
});
