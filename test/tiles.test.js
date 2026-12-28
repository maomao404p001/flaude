const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createWorkspace } = require('../lib/workspace');
const { createStore } = require('../lib/store');
const { createOthers } = require('../lib/others');
const { createConversation } = require('../lib/conversation');
const { checkImages, createShelf } = require('../lib/images');
const { claudeArgs, userLine, BASE_ARGS } = require('../lib/claude');
const { checkLayout, checkName, checkTarget } = require('../lib/http');
const { summarize, lastExchange } = require('../lib/sessions');
const { tempDir } = require('./fixtures/tmp');

const tick = () => new Promise((resolve) => setImmediate(resolve));
const UUID = '11111111-2222-3333-4444-555555555555';
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40, 1)]).toString('base64');
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(40, 1)]).toString('base64');

function fakeClaude() {
  const procs = [];
  const spawnClaude = (opts) => {
    const proc = { opts, sent: [], images: [], closed: false,
      send: (text, images) => { proc.sent.push(text); proc.images.push(images || []); },
      interrupt() {}, close: () => { proc.closed = true; } };
    procs.push(proc);
    return proc;
  };
  let n = 0;
  const reply = (proc, text, tokens = 1000, sessionId = 'x') => {
    n += 1;
    proc.opts.onRow({ type: 'system', subtype: 'init', session_id: sessionId });
    proc.opts.onRow({ type: 'assistant', message: { id: `msg_${n}`, content: [{ type: 'text', text }], usage: { input_tokens: tokens } } });
    proc.opts.onRow({ type: 'result', is_error: false, result: text });
  };
  return { procs, spawnClaude, reply };
}

function setup(extra = {}) {
  const dataDir = extra.dataDir || tempDir('flaude-tiles-');
  const claude = extra.claude || fakeClaude();
  const events = [];
  const emit = (type, data) => events.push({ type, data });
  const others = createOthers({ emit });
  let n = extra.startAt || 0;
  let clock = 1000;
  const ws = createWorkspace({
    store: createStore(dataDir), emit, others, spawnClaude: claude.spawnClaude, relayAt: 250000,
    homeDir: 'C:\\home', chatDir: 'C:\\data\\chat', saveBaton: () => 'baton.md',
    sessions: extra.sessions || { list: async () => [], load: async () => null },
    newConvId: () => { n += 1; return `c-${n}`; }, now: () => { clock += 1000; return clock; },
    keepImage: () => 'img-1', saveDelayMs: 0,
  });
  const of = (type) => events.filter((e) => e.type === type).map((e) => e.data);
  return { ws, claude, events, of, dataDir, others };
}

test('a new Flaude has one chat tile, focused', () => {
  const t = setup();
  const snap = t.ws.snapshot();
  assert.deepEqual([snap.tiles, snap.focus], [['c-1'], 'c-1']);
  assert.equal(snap.convs['c-1'].chat, true);
  assert.equal(snap.convs['c-1'].name, '新聊天');
  assert.deepEqual(snap.items['c-1'], []);
});

test('each tile is its own conversation with its own claude process, and events say which', async () => {
  const t = setup();
  const second = t.ws.newTile({ cwd: 'C:\\proj' });
  assert.deepEqual(t.ws.snapshot().tiles, ['c-1', 'c-2']);
  assert.equal(t.ws.snapshot().focus, second);
  await t.ws.send('c-1', { text: '嗨' });
  await t.ws.send('c-2', { text: '做事' });
  assert.equal(t.claude.procs.length, 2);
  assert.deepEqual([t.claude.procs[0].opts.lean, t.claude.procs[0].opts.cwd], [true, 'C:\\data\\chat']);
  assert.deepEqual([t.claude.procs[1].opts.lean, t.claude.procs[1].opts.cwd], [false, 'C:\\proj']);
  t.claude.reply(t.claude.procs[1], '好了', 61000);
  // An item is told again whenever it changes (queued, then sent): the last telling of each is what the page shows.
  const items = Object.values(Object.fromEntries(t.of('item').map((e) => [e.item.id, e])));
  assert.deepEqual(items.filter((e) => e.conv === 'c-2').map((e) => e.item.text), ['做事', '好了']);
  assert.deepEqual(items.filter((e) => e.conv === 'c-1').map((e) => e.item.text), ['嗨']);
  const snap = t.ws.snapshot();
  assert.deepEqual([snap.convs['c-2'].turns, snap.convs['c-2'].baggage, snap.convs['c-1'].turns], [1, 61000, 0]);
  assert.deepEqual([snap.convs['c-1'].mode, snap.convs['c-2'].mode], ['chat', 'idle']);
});

test('a new tile goes after the focused one, in a colour no open tile has', () => {
  const t = setup();
  t.ws.newTile({});
  t.ws.setLayout({ tiles: ['c-1', 'c-2'], focus: 'c-1', full: false, visible: true });
  t.ws.newTile({});
  const snap = t.ws.snapshot();
  assert.deepEqual(snap.tiles, ['c-1', 'c-3', 'c-2']);
  assert.equal(new Set(snap.tiles.map((id) => snap.convs[id].slot)).size, 3);
});

test('the name is the first thing said, until it is given one', async () => {
  const t = setup();
  await t.ws.send('c-1', { text: 'shop 上傳為什麼變慢\n第二行' });
  assert.equal(t.ws.snapshot().convs['c-1'].name, 'shop 上傳為什麼變慢');
  t.ws.rename('c-1', '  帕奇  ');
  assert.equal(t.ws.snapshot().convs['c-1'].name, '帕奇');
  t.ws.rename('c-1', '');
  assert.equal(t.ws.snapshot().convs['c-1'].name, 'shop 上傳為什麼變慢');
  assert.equal(t.ws.rename('c-9', 'x'), false);
});

test('closing a tile keeps the conversation: it is in the list and opens again with what was said', async () => {
  const t = setup();
  t.ws.newTile({});
  await t.ws.send('c-2', { text: '記得我' });
  t.claude.reply(t.claude.procs[0], '記得');
  assert.equal(t.ws.close('c-2'), true);
  assert.deepEqual([t.ws.snapshot().tiles, t.ws.snapshot().focus], [['c-1'], 'c-1']);
  const rows = (await t.ws.list()).rows;
  const row = rows.find((r) => r.id === 'c-2');
  assert.deepEqual([row.open, row.said, row.reply], [false, '記得我', '記得']);
  const opened = await t.ws.open('c-2');
  assert.equal(opened.id, 'c-2');
  assert.deepEqual(t.ws.snapshot().items['c-2'].map((it) => it.text), ['記得我', '記得']);
  assert.deepEqual(t.of('items').pop().conv, 'c-2');
});

test('closing the last tile leaves a fresh chat; a tile nothing was said in is forgotten', async () => {
  const t = setup();
  t.ws.close('c-1');
  assert.deepEqual(t.ws.snapshot().tiles, ['c-2']);
  assert.equal((await t.ws.list()).rows.some((r) => r.id === 'c-1'), false);
});

test('unread: a turn that ends where nobody is looking is unread; the one in the focused tile was seen to end', async () => {
  const t = setup();
  t.ws.newTile({});
  t.ws.setLayout({ tiles: ['c-1', 'c-2'], focus: 'c-2', full: false, visible: true });
  await t.ws.send('c-1', { text: '背景的' });
  await t.ws.send('c-2', { text: '眼前的' });
  t.claude.reply(t.claude.procs[0], 'a');
  t.claude.reply(t.claude.procs[1], 'b');
  const snap = t.ws.snapshot();
  assert.ok(snap.convs['c-1'].unreadAt > 0);
  assert.equal(snap.convs['c-2'].unreadAt, 0);
  t.ws.setLayout({ tiles: ['c-1', 'c-2'], focus: 'c-1', full: false, visible: true });
  assert.ok(t.ws.snapshot().convs['c-1'].unreadAt > 0, 'the focus reads nothing (the U panel\'s rule)');
});

test('unread: a hidden page reads nothing; marking and saying the next thing both read', async () => {
  const t = setup();
  t.ws.setLayout({ tiles: ['c-1'], focus: 'c-1', full: false, visible: false });
  await t.ws.send('c-1', { text: '一' });
  t.claude.reply(t.claude.procs[0], 'a');
  assert.ok(t.ws.snapshot().convs['c-1'].unreadAt > 0);
  t.ws.markRead('c-1');
  assert.equal(t.ws.snapshot().convs['c-1'].unreadAt, 0);
  await t.ws.send('c-1', { text: '二' });
  t.claude.reply(t.claude.procs[0], 'b');
  assert.ok(t.ws.snapshot().convs['c-1'].unreadAt > 0);
  await t.ws.send('c-1', { text: '三' });
  assert.equal(t.ws.snapshot().convs['c-1'].unreadAt, 0);
});

test('when a conversation last moved is kept: reading its answer, or having seen it end, does not take it back', async () => {
  const t = setup();
  const row = () => t.ws.snapshot().convs['c-1'];
  t.ws.setLayout({ tiles: ['c-1'], focus: 'c-1', full: false, visible: false });
  await t.ws.send('c-1', { text: '一' });
  t.claude.reply(t.claude.procs[0], 'a');
  const came = row().unreadAt;
  t.ws.markRead('c-1');
  assert.equal(row().unreadAt, 0);
  assert.equal(row().movedAt, came, 'read, and still where its answer put it');
  assert.ok(row().at < came, 'the order at the desk is as it was');
  t.ws.setLayout({ tiles: ['c-1'], focus: 'c-1', full: false, visible: true });
  await t.ws.send('c-1', { text: '二' });
  t.claude.reply(t.claude.procs[0], 'b');
  assert.equal(row().unreadAt, 0);
  assert.ok(row().movedAt > row().at, 'an answer seen to end moved it too');
});

test('a restart brings back the tiles, their order, the focus, the names and what is unread', async () => {
  const first = setup();
  first.ws.newTile({ cwd: os.tmpdir() });
  first.ws.newTile({});
  first.ws.setLayout({ tiles: ['c-3', 'c-1', 'c-2'], focus: 'c-1', full: true, visible: true });
  await first.ws.send('c-2', { text: '跑一下' });
  first.claude.reply(first.claude.procs[0], '跑完了');
  first.ws.rename('c-3', '第三格');
  first.ws.shutdown();
  const again = setup({ dataDir: first.dataDir, startAt: 10 });
  const snap = again.ws.snapshot();
  assert.deepEqual([snap.tiles, snap.focus, snap.full], [['c-3', 'c-1', 'c-2'], 'c-1', true]);
  assert.equal(snap.convs['c-3'].name, '第三格');
  assert.ok(snap.convs['c-2'].unreadAt > 0);
  assert.deepEqual([snap.convs['c-2'].chat, snap.convs['c-2'].cwd], [false, os.tmpdir()]);
  assert.deepEqual(snap.items['c-2'].map((it) => it.text), ['跑一下', '跑完了']);
  await again.ws.send('c-2', { text: '再來' });
  assert.equal(again.claude.procs[0].opts.resume, first.claude.procs[0].opts.sessionId);
});

test('a conversation saved by the single-conversation Flaude becomes the first tile', () => {
  const dataDir = tempDir('flaude-old-');
  fs.writeFileSync(path.join(dataDir, 'state.json'), JSON.stringify({ cwd: os.tmpdir(), chat: false, sessionId: UUID, started: true,
    turns: 4, baggage: 90000, items: [{ id: 'i1', kind: 'user', text: '舊的對話', era: 0 }] }));
  const t = setup({ dataDir });
  const snap = t.ws.snapshot();
  assert.equal(snap.tiles.length, 1);
  assert.deepEqual([snap.convs[snap.tiles[0]].turns, snap.convs[snap.tiles[0]].name], [4, '舊的對話']);
});

test('a saved workspace that names something that is not a conversation is not followed there', () => {
  const dataDir = tempDir('flaude-bad-');
  fs.writeFileSync(path.join(dataDir, 'workspace.json'), JSON.stringify({ tiles: ['..\\..\\x', 'c-ok'], focus: '..\\..\\x',
    convs: { '..\\..\\x': { name: 'x' }, 'c-ok': { name: '留著的', summary: { chat: true } }, 'c-null': null } }));
  const t = setup({ dataDir });
  assert.deepEqual([t.ws.snapshot().tiles, t.ws.snapshot().focus], [['c-ok'], 'c-ok']);
  assert.equal(t.ws.snapshot().convs['c-ok'].name, '留著的');
});

test('the layout from the page is taken only when it is the same tiles in another order', () => {
  const t = setup();
  t.ws.newTile({});
  t.ws.setLayout({ tiles: ['c-2', 'c-1'], focus: 'c-2', full: false, visible: true });
  assert.deepEqual(t.ws.snapshot().tiles, ['c-2', 'c-1']);
  t.ws.setLayout({ tiles: ['c-2', 'c-9'], focus: 'c-9', full: false, visible: true });
  assert.deepEqual([t.ws.snapshot().tiles, t.ws.snapshot().focus], [['c-2', 'c-1'], 'c-2']);
});

test('fork: a new conversation that begins with all of the first, started with --fork-session', async () => {
  const t = setup();
  await t.ws.send('c-1', { text: '原本的' });
  t.claude.reply(t.claude.procs[0], '原本的答案');
  const forked = await t.ws.fork('c-1');
  const snap = t.ws.snapshot();
  assert.deepEqual(snap.tiles, ['c-1', forked.id]);
  assert.equal(snap.convs[forked.id].name, '原本的 ⑂');
  const again = await t.ws.fork(forked.id);
  assert.equal(t.ws.snapshot().convs[again.id].name, '原本的 ⑂', 'a fork of a fork is marked once');
  assert.deepEqual(snap.items[forked.id].map((it) => it.text), ['原本的', '原本的答案']);
  await t.ws.send(forked.id, { text: '走另一條路' });
  const proc = t.claude.procs[1];
  assert.deepEqual([proc.opts.resume, proc.opts.fork, proc.opts.lean], [t.claude.procs[0].opts.sessionId, true, true]);
  t.claude.reply(proc, '好', 2000, UUID);
  assert.equal(t.ws.snapshot().convs[forked.id].sessionId, UUID);
  await t.ws.send(forked.id, { text: '再一句' });
  assert.equal(t.claude.procs.length, 2, 'the fork keeps its own process');
  assert.deepEqual(t.ws.snapshot().items['c-1'].map((it) => it.text), ['原本的', '原本的答案'], 'the first is left as it is');
});

test('a session Flaude has not been used with: listed, said to without opening, opened as a tile', async () => {
  const sessions = {
    list: async () => [{ id: UUID, at: 5, title: '終端機開的', cwd: os.tmpdir(), turns: 3, baggage: 70000, level: 'ok', said: '問', reply: '答' }],
    load: async (id) => (id === UUID ? { id, cwd: os.tmpdir(), turns: 3, baggage: 70000, title: '終端機開的',
      items: [{ id: 'h0', kind: 'user', text: '問', era: 0 }, { id: 'h1', kind: 'text', text: '答', era: 0 }] } : null),
  };
  const t = setup({ sessions });
  const before = (await t.ws.list()).rows.find((r) => r.id === UUID);
  assert.deepEqual([before.kind, before.name, before.reply], ['session', '終端機開的', '答']);
  assert.deepEqual((await t.ws.peek(UUID)).items.map((it) => it.text), ['問', '答']);
  const sent = await t.ws.send(UUID, { text: '接著做' });
  assert.equal(sent.ok, true);
  assert.deepEqual(t.ws.snapshot().tiles, ['c-1'], 'saying something from the list opens nothing');
  assert.equal(t.claude.procs[0].opts.resume, UUID);
  const rows = (await t.ws.list()).rows;
  assert.equal(rows.filter((r) => r.id === UUID).length, 0, 'it is one of Flaude\'s conversations now');
  const mine = rows.find((r) => r.id === sent.conv);
  assert.deepEqual([mine.kind, mine.name, mine.open], ['conv', '終端機開的', false]);
  const opened = await t.ws.open(UUID);
  assert.equal(opened.id, sent.conv);
  assert.deepEqual(t.ws.snapshot().tiles, ['c-1', sent.conv]);
  assert.equal((await t.ws.open('22222222-2222-3333-4444-555555555555')).error, '找不到這場對話');
});

test('pictures: type, size and first bytes are checked; only the four kinds get through', () => {
  assert.deepEqual(checkImages(undefined), { ok: true, value: [] });
  const ok = checkImages([{ type: 'image/png', data: PNG }, { type: 'image/jpeg', data: JPG }]);
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.value.map((img) => img.type), ['image/png', 'image/jpeg']);
  assert.equal(checkImages([{ type: 'image/svg+xml', data: PNG }]).ok, false);
  assert.equal(checkImages([{ type: 'image/png', data: JPG }]).ok, false, 'the bytes are not a png');
  assert.equal(checkImages([{ type: 'image/png', data: 'not base64 !!' }]).ok, false);
  assert.equal(checkImages([{ type: 'image/png', data: PNG }], { maxBytes: 20 }).ok, false);
  assert.equal(checkImages(Array.from({ length: 9 }, () => ({ type: 'image/png', data: PNG }))).ok, false);
  assert.equal(checkImages('x').ok, false);
});

test('pictures: the shelf hands a picture back by id and forgets the oldest when it is full', () => {
  const shelf = createShelf({ maxBytes: 100 });
  const a = shelf.put({ type: 'image/png', data: PNG });
  assert.deepEqual([shelf.get(a).type, shelf.get(a).buffer.length], ['image/png', 48]);
  const b = shelf.put({ type: 'image/png', data: PNG });
  const c = shelf.put({ type: 'image/png', data: PNG });
  assert.equal(shelf.get(a), null);
  assert.ok(shelf.get(b) && shelf.get(c));
  assert.equal(shelf.get('nope'), null);
});

test('pictures: a sentence with pictures reaches claude as image blocks ahead of the text', async () => {
  const line = JSON.parse(userLine('[圖1] 這是什麼', [{ type: 'image/png', data: PNG }]));
  assert.deepEqual(line.message.content, [
    { type: 'image', source: { type: 'base64', media_type: 'image/png', data: PNG } },
    { type: 'text', text: '[圖1] 這是什麼' },
  ]);
  assert.equal(JSON.parse(userLine('只有字')).message.content, '只有字');
  const t = setup();
  await t.ws.send('c-1', { text: '[圖1] 這是什麼', images: [{ type: 'image/png', data: PNG }] });
  assert.deepEqual(t.claude.procs[0].images[0], [{ type: 'image/png', data: PNG }]);
  const item = t.ws.snapshot().items['c-1'][0];
  assert.deepEqual(item.images, [{ id: 'img-1', type: 'image/png' }]);
  assert.equal(JSON.stringify(item).includes(PNG), false, 'the bytes are not kept with the conversation');
});

test('claude: a fork resumes the first session under a new id', () => {
  assert.deepEqual(claudeArgs({ resume: UUID, fork: true }), BASE_ARGS.concat(['--resume', UUID, '--fork-session']));
  assert.deepEqual(claudeArgs({ resume: UUID }), BASE_ARGS.concat(['--resume', UUID]));
});

test('others: each conversation has its own columns, and still only one model runs at a time', async () => {
  let live = 0;
  let most = 0;
  const run = async ({ prompt }) => { live += 1; most = Math.max(most, live); await tick(); live -= 1; return prompt.includes('甲') ? '答甲' : '答乙'; };
  const events = [];
  const others = createOthers({ emit: (type, data) => events.push(data) });
  others.setModels({ names: ['codex', 'agy'], ask: run });
  others.ask({ conv: 'a', forId: 'i1', sentence: '甲', recent: [], baton: '', cwd: '.' });
  others.ask({ conv: 'b', forId: 'i2', sentence: '乙', recent: [], baton: '', cwd: '.' });
  for (let i = 0; i < 30; i += 1) await tick();
  assert.equal(most, 1);
  assert.deepEqual([others.snapshot('a').codex.text, others.snapshot('b').codex.text, others.snapshot('b').agy.text], ['答甲', '答乙', '答乙']);
  assert.ok(events.every((e) => e.conv === 'a' || e.conv === 'b'));
  assert.deepEqual(others.snapshot('c').codex.status, 'idle');
});

test('http: the layout, a name and a target are checked at the boundary', () => {
  assert.deepEqual(checkLayout({ tiles: ['c-1', 'c-2'], focus: 'c-2', full: true, visible: false }),
    { ok: true, value: { space: 0, tiles: ['c-1', 'c-2'], focus: 'c-2', full: true, visible: false } });
  assert.equal(checkLayout({ tiles: 'c-1', focus: 'c-1' }).ok, false);
  assert.equal(checkLayout({ tiles: ['../x'], focus: '../x' }).ok, false);
  assert.equal(checkLayout({ tiles: Array.from({ length: 80 }, (_, i) => `c-${i}`), focus: 'c-1' }).ok, false);
  assert.deepEqual(checkName({ id: 'c-1', name: ' 帕奇 ' }), { ok: true, value: { id: 'c-1', name: '帕奇' } });
  assert.equal(checkName({ id: 'c-1', name: 5 }).ok, false);
  assert.equal(checkName({ id: 'c-1', name: 'x'.repeat(200) }).ok, false);
  assert.equal(checkTarget({ id: 'c-1a2b' }).ok, true);
  assert.equal(checkTarget({ id: UUID }).ok, true);
  assert.equal(checkTarget({ id: '..\\..\\x' }).ok, false);
  assert.equal(checkTarget({}).ok, false);
});

test('sessions: the list carries what was last said and how the answer begins', () => {
  const user = (content) => ({ type: 'user', cwd: 'C:\\proj', message: { role: 'user', content } });
  const say = (id, text) => ({ type: 'assistant', cwd: 'C:\\proj', message: { id, content: [{ type: 'text', text }], usage: { input_tokens: 5 } } });
  const rows = [user('第一句'), say('m1', '第一個答案'), user('第二句'), say('m2', '**結論**在這。\n\n細節'), say('m3', '後面的')];
  assert.equal(summarize(rows).title, '第一句');
  assert.deepEqual(lastExchange(rows), { said: '第二句', reply: '結論在這。' });
});

test('a conversation tells when it has gone quiet, once per round', () => {
  const claude = fakeClaude();
  let quiet = 0;
  const conv = createConversation({ spawnClaude: claude.spawnClaude, emit: () => {}, store: { load: () => ({}), save: () => {} },
    others: { ask: () => {}, snapshot: () => ({}), names: () => [], clear: () => {} }, saveBaton: () => 'b', relayAt: 0,
    homeDir: 'C:\\home', onQuiet: () => { quiet += 1; } });
  conv.submit({ text: '一' });
  conv.submit({ text: '二' });
  claude.reply(claude.procs[0], 'a');
  assert.equal(quiet, 0, 'another sentence is still waiting');
  claude.reply(claude.procs[0], 'b');
  assert.equal(quiet, 1);
});

test('pictures: those of a sentence not yet answered are held in the data folder, and only until it is', () => {
  const dir = path.join(tempDir('flaude-shelf-'), 'images');
  const shelf = createShelf({ dir });
  const a = shelf.put({ type: 'image/png', data: PNG });
  const b = shelf.put({ type: 'image/png', data: PNG });
  assert.equal(fs.existsSync(dir), false, 'a picture is not written down for being pasted');
  shelf.hold(a);
  assert.deepEqual(fs.readdirSync(dir), [`${a}.png`]);
  // Another server, after a restart: the held one is still there, the other is not.
  const next = createShelf({ dir });
  assert.deepEqual([next.get(a).type, next.get(a).buffer.toString('base64')], ['image/png', PNG]);
  assert.equal(next.get(b), null);
  assert.equal(next.get('../../x'), null);
  next.free(a);
  assert.deepEqual(fs.readdirSync(dir), []);
  assert.equal(createShelf({ dir }).get(a), null);
  // One held and never answered does not lie there for ever.
  shelf.hold(b);
  const old = Date.now() / 1000 - 9 * 24 * 3600;
  fs.utimesSync(path.join(dir, `${b}.png`), old, old);
  // Only what the shelf wrote itself goes: a file of the person's own in that folder is not the shelf's to remove.
  fs.writeFileSync(path.join(dir, 'backup.zip'), 'theirs');
  fs.utimesSync(path.join(dir, 'backup.zip'), old, old);
  createShelf({ dir });
  assert.deepEqual(fs.readdirSync(dir), ['backup.zip']);
  fs.rmSync(path.join(dir, 'backup.zip'));
  // A picture that cannot be removed (locked, say) must not bring the server down when its answer ends.
  shelf.hold(b);
  const rm = fs.rmSync;
  fs.rmSync = () => { throw Object.assign(new Error('locked'), { code: 'EPERM' }); };
  try { assert.doesNotThrow(() => shelf.free(b)); } finally { fs.rmSync = rm; }
  shelf.free(b);
  assert.deepEqual(fs.readdirSync(dir), []);
  // Without a folder (tests, the demo) nothing is ever written.
  const plain = createShelf();
  plain.hold(plain.put({ type: 'image/png', data: PNG }));
  plain.free('x');
});

test('a terminal session read with rounds: the last few exchanges, and cut when there were more before them', async () => {
  const said = [['一', '甲'], ['二', '乙'], ['三', '丙']].flatMap(([q, a], i) => [{ id: `h${i * 2}`, kind: 'user', text: q, era: 0 }, { id: `h${i * 2 + 1}`, kind: 'text', text: a, era: 0 }]);
  const sessions = { list: async () => [], load: async (id) => (id === UUID ? { id, cwd: os.tmpdir(), turns: 3, baggage: 0, title: '一', items: said } : null) };
  const t = setup({ sessions });
  assert.deepEqual((await t.ws.peek(UUID)).items.map((it) => it.text), ['三', '丙'], 'one round alone, as the desk peeks');
  const two = await t.ws.peek(UUID, { rounds: 2 });
  assert.deepEqual([two.items.map((it) => it.text), two.cut], [['二', '乙', '三', '丙'], true]);
  const all = await t.ws.peek(UUID, { rounds: 10 });
  assert.deepEqual([all.items.length, all.cut], [6, false]);
});
