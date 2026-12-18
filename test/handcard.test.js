/**
 * 交給：a work conversation's Claude writes a job for another project as a marked block; the page shows it as a
 * card, and one press opens a tile there with the card's own words as its first sentence.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const md = require('../public/md.js');
const { faceOf } = require('../public/handcard.js');
const { createWorkspace } = require('../lib/workspace');
const { createStore } = require('../lib/store');
const { createOthers } = require('../lib/others');
const { claudeArgs } = require('../lib/claude');
const { checkHandCard, oneProject, WORK_PROMPT_FILE } = require('../lib/handcard');
const { create } = require('../app');
const { tempDir } = require('./fixtures/tmp');

const T4 = '````';
const JOB = '圖存在 URUSAI。\n先只讀不改，告訴我每天進多少張。';
const card = (name, body = JOB) => `${T4}交給：${name}\n${body}\n${T4}`;

test('handcard: a block opened with 交給：<project> is a card; its text is what is inside, code fences and all', () => {
  const [before, hand, after] = md.splitBlocks(`這邊不碰了。\n\n${card('upimg', '跑這個：\n```bash\nnpm test\n```\n回報結果。')}\n\n回到 allbox。`);
  assert.deepEqual([before.type, after.type], ['p', 'p']);
  assert.deepEqual([hand.type, hand.hand, hand.closed, hand.raw], ['code', 'upimg', true, '跑這個：\n```bash\nnpm test\n```\n回報結果。']);
  assert.equal(md.splitBlocks('```交給: `up-img`\n做\n```')[0].hand, 'up-img', 'three marks, either colon, a name in backticks');
  assert.equal(md.splitBlocks(card(''))[0].hand, '', 'no project: a card all the same');
  ['../x', '..', 'a b', 'C:\\a:b\\x', '<b>'].forEach((bad) => assert.equal(md.splitBlocks(card(bad))[0].hand, '', bad));
  const whole = md.splitBlocks(card('C:\\my code\\upimg'))[0];
  assert.deepEqual([whole.hand, whole.path], ['upimg', 'C:\\my code\\upimg'], 'a whole path: shown by its folder');
  assert.equal(md.splitBlocks(card('/home/a/upimg/'))[0].hand, 'upimg');
  assert.equal('hand' in md.splitBlocks('```js\nlet a;\n```')[0], false, 'plain code is plain code');
  assert.equal('hand' in md.splitBlocks('```\n交給：upimg\n```')[0], false, 'inside a block it is code');
});

test('handcard: drawn with where it goes and a button; while it is still being written there is no button', () => {
  const html = md.render(card('upimg')).html;
  assert.match(html, /class="blk b-code b-hand"/);
  assert.match(html, /交給 <b>upimg<\/b>/);
  assert.match(html, /<button type="button" class="hgo" data-i="0" data-name="upimg" data-path="" disabled>在 upimg 開工<\/button>/);
  assert.match(html, /data-act="edit"/, 'edited as any block is');
  assert.doesNotMatch(md.render(`${T4}交給：upimg\n圖存在`).html, /hgo/);
  assert.doesNotMatch(md.render(card('')).html, /交給 <b>/);
});

test('handcard: the button says where, the picker for a name not known here, and afterwards how it is going', () => {
  assert.deepEqual(faceOf('upimg', ['upimg'], null), { words: '在 upimg 開工', kind: 'go' });
  assert.deepEqual(faceOf('UpImg', null, null), { words: '在 UpImg 開工', kind: 'go' }, 'before the list is there the name is believed; the server looks it up');
  assert.deepEqual(faceOf('nowhere', ['upimg'], null), { words: '選專案開工', kind: 'pick' });
  assert.equal(faceOf('twin', ['upimg'], null, 'D:\\twin').kind, 'go', 'a whole path is looked up by the server');
  assert.deepEqual(faceOf('', ['upimg'], null), { words: '選專案開工', kind: 'pick' });
  const words = (state) => faceOf('upimg', [], { id: 'c-1', project: 'upimg', state });
  assert.deepEqual(words('work'), { words: 'upimg · 在做', kind: 'work' });
  assert.deepEqual(words('ask'), { words: 'upimg · 等你回答', kind: 'ask' });
  assert.deepEqual(words('done'), { words: 'upimg · 做完了', kind: 'done' });
  assert.deepEqual(words('stuck'), { words: 'upimg · 停住了', kind: 'stuck' });
});

test('handcard: a work conversation is told how to write one; a chat keeps its own prompt', () => {
  const id = '11111111-2222-3333-4444-555555555555';
  const work = claudeArgs({ sessionId: id, promptFile: 'w.md' });
  assert.equal(work[work.indexOf('--append-system-prompt-file') + 1], 'w.md');
  assert.equal(claudeArgs({ sessionId: id }).includes('--append-system-prompt-file'), false);
  const said = fs.readFileSync(WORK_PROMPT_FILE, 'utf8');
  assert.match(said, /````交給：/);
  assert.ok(said.length < 1500, 'carried by every work conversation: short');
});

function setup(dataDir = tempDir('flaude-hand-'), saveDelayMs = 0) {
  let n = 0;
  let clock = 1000;
  const procs = [];
  const events = [];
  const spawnClaude = (opts) => { const proc = { opts, sent: [], send(text) { proc.sent.push(text); }, interrupt() {}, close() {} }; procs.push(proc); return proc; };
  const make = () => createWorkspace({ store: createStore(dataDir), emit: (type, data) => events.push({ type, data }), others: createOthers({ emit: () => {} }), spawnClaude, relayAt: 250000,
    homeDir: 'C:\\home', chatDir: 'C:\\data\\chat', saveBaton: () => 'b.md', sessions: { list: async () => [], load: async () => null },
    newConvId: () => { n += 1; return `c-h${n}`; }, now: () => { clock += 1000; return clock; }, keepImage: () => 'i', saveDelayMs });
  const reply = (proc, text, isError = false) => {
    proc.opts.onRow({ type: 'system', subtype: 'init', session_id: 'x' });
    if (!isError) proc.opts.onRow({ type: 'assistant', message: { id: `m${clock += 1}`, content: [{ type: 'text', text }], usage: { input_tokens: 10 } } });
    proc.opts.onRow({ type: 'result', is_error: isError, result: text });
  };
  return { ws: make(), make, procs, events, reply, saved: () => createStore(dataDir).loadWorkspace() };
}

/** A work tile whose Claude wrote a card. */
async function written() {
  const t = setup();
  const from = t.ws.newTile({ cwd: 'C:\\code\\allbox' });
  await t.ws.send(from, { text: '圖鴨怎麼了' });
  t.reply(t.procs[0], card('upimg'));
  const msg = t.ws.snapshot().items[from].find((item) => item.kind === 'text').id;
  return { ...t, from, key: `${msg}:0` };
}

test('handcard: pressed, a tile opens beside it with exactly the card\'s words, and he stays where he was', async () => {
  const t = await written();
  const done = t.ws.handCard({ id: t.from, key: t.key, cwd: 'C:\\code\\upimg', text: JOB });
  const snap = t.ws.snapshot();
  assert.deepEqual(snap.tiles.slice(-2), [t.from, done.id]);
  assert.equal(snap.focus, t.from, 'the focus does not move');
  assert.deepEqual([t.procs[1].opts.cwd, t.procs[1].opts.lean, t.procs[1].sent], ['C:\\code\\upimg', false, [JOB]]);
  assert.equal(t.procs[0].sent.length, 1, 'nothing more is asked of the Claude that wrote it');
  assert.match(snap.convs[done.id].name, /^upimg · 從「/);
  assert.notEqual(snap.workDir, 'C:\\code\\upimg', 'where he works next is not changed');
  assert.deepEqual(snap.convs[t.from].handed, { [t.key]: { id: done.id, project: 'upimg', state: 'work' } });
});

test('handcard: a second press opens no second one; the card says how it goes, also after a restart', async () => {
  const t = await written();
  const press = () => t.ws.handCard({ id: t.from, key: t.key, cwd: 'C:\\code\\upimg', text: JOB });
  const first = press();
  assert.deepEqual(press(), { id: first.id, already: true });
  assert.equal(t.procs.length, 2);
  t.events.length = 0;
  t.reply(t.procs[1], '每天三百張。');
  const told = t.events.filter((one) => one.type === 'conv' && one.data.id === t.from).pop();
  assert.equal(told.data.handed[t.key].state, 'done', 'the tile that wrote the card is told');
  t.ws.close(first.id);
  t.ws.shutdown();
  assert.equal(t.make().snapshot().convs[t.from].handed[t.key].state, 'done');
});

test('handcard: a round that ended in an error is not called done', async () => {
  const t = await written();
  t.ws.handCard({ id: t.from, key: t.key, cwd: 'C:\\code\\upimg', text: JOB });
  t.reply(t.procs[1], 'limit reached', true);
  assert.equal(t.ws.summary(t.from).handed[t.key].state, 'stuck');
});

test('handcard: stopped by hand is not called done either', async () => {
  const t = await written();
  const { id } = t.ws.handCard({ id: t.from, key: t.key, cwd: 'C:\\code\\upimg', text: JOB });
  t.procs[1].opts.onRow({ type: 'system', subtype: 'init', session_id: 'x' });
  t.ws.stop(id);
  t.reply(t.procs[1], 'interrupted', true);
  assert.equal(t.ws.summary(t.from).handed[t.key].state, 'stuck');
});

test('handcard: however many cards a conversation has sent, the first one still opens no second; it is on disk at once', async () => {
  const t = setup(undefined, 100000);
  const from = t.ws.newTile({ cwd: 'C:\\code\\allbox' });
  const press = (i) => t.ws.handCard({ id: from, key: `i1-2:${i}`, cwd: 'C:\\code\\upimg', text: JOB });
  const first = press(0);
  assert.equal(((t.saved().convs[from].handed || {})['i1-2:0'] || {}).id, first.id);
  for (let i = 1; i <= 110; i += 1) press(i);
  assert.deepEqual(press(0), { id: first.id, already: true });
});

test('handcard: a project is found by its path, or by a name only one folder has', () => {
  const rows = [['C:\\code\\upimg', 'upimg'], ['C:\\hub\\upimg', 'upimg'], ['C:\\code\\blog', 'blog']].map(([cwd, name]) => ({ cwd, name })).concat({ cwd: 'C:\\me', name: 'me', home: true });
  assert.equal(oneProject(rows, 'c:/hub/upimg/'), 'C:\\hub\\upimg');
  assert.equal(oneProject(rows, 'Blog'), 'C:\\code\\blog');
  ['upimg', 'me', 'C:\\me', 'C:\\windows', '', '/'].forEach((no) => assert.equal(oneProject(rows, no), '', no));
});

test('handcard: the words go as they stand, the spaces in front of them too', () => {
  const text = '  縮排的第一行\n做';
  assert.equal(checkHandCard({ msg: 'i1-2', i: 0, text }).value.text, text);
});

test('handcard: a conversation that is not there opens nothing', async () => {
  const t = await written();
  assert.ok(t.ws.handCard({ id: 'c-nope', key: t.key, cwd: 'C:\\code\\upimg', text: JOB }).error);
  assert.equal(t.procs.length, 1);
});

test('handcard: the route wants a press, words, and a project on this machine\'s list; a work claude is started with the prompt', async () => {
  const dataDir = tempDir('flaude-handroute-');
  const upimg = path.join(dataDir, 'code', 'upimg');
  fs.mkdirSync(upimg, { recursive: true });
  const procs = [];
  const spawnClaude = (opts) => { const proc = { pid: 1, opts, sent: [], send: (text) => proc.sent.push(text), interrupt() {}, close() {}, control: () => 'c', respond() {}, refuse() {} }; procs.push(proc); return proc; };
  const app = create({ dataDir, spawnClaude, checkClaude: async () => 'ok', detectModels: async () => ({ names: [], ask: async () => '' }),
    sessions: { list: async () => [], load: async () => null }, scout: async () => '',
    projects: { list: async () => [{ cwd: upimg, name: 'upimg', at: 1, count: 1 }, ...['a', 'b'].map((at) => ({ cwd: path.join(dataDir, at, 'twin'), name: 'twin', at: 1, count: 1 }))] } });
  await app.ready;
  const server = http.createServer(app.handler);
  await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = async (url, body) => { const res = await fetch(base + url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); return { status: res.status, json: await res.json() }; };
  try {
    const { id } = (await post('/api/new', { cwd: upimg })).json;
    const good = { id, msg: 'i1-2', i: 0, text: JOB, project: 'UPIMG', typed: true };
    assert.equal((await post('/api/handcard', { ...good, typed: undefined })).status, 403);
    assert.equal((await post('/api/handcard', { ...good, text: '  ' })).status, 400);
    assert.equal((await post('/api/handcard', { ...good, msg: 'x' })).status, 400);
    const unknown = await post('/api/handcard', { ...good, project: 'nowhere' });
    assert.deepEqual([unknown.status, unknown.json.unknown], [409, true]);
    const twins = await post('/api/handcard', { ...good, project: 'twin' });
    assert.deepEqual([twins.status, twins.json.unknown], [409, true], 'two folders of that name: he says which');
    assert.equal((await post('/api/handcard', { ...good, project: undefined, cwd: path.join(dataDir, 'nowhere'), back: true })).status, 400);
    assert.equal(procs.length, 0);
    const made = await post('/api/handcard', good);
    assert.equal(made.status, 200);
    // What the folder is like is noted before the sentence goes (app.js beforeRound).
    for (let n = 0; n < 100 && !procs[0].sent.length; n += 1) await new Promise((resolve) => { setTimeout(resolve, 50); });
    assert.deepEqual([procs[0].opts.cwd, procs[0].sent, procs[0].opts.promptFile], [upimg, [JOB], WORK_PROMPT_FILE]);
  } finally { app.close(); await new Promise((resolve) => { server.close(resolve); }); }
});
