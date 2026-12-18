const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { withBlockEdit, checkBlockEdit, fileNameOf, docOf, saveAnswerFile, withEditsIn, EDITS_MAX, EDIT_MAX } = require('../lib/answerkeep');
const { tempDir } = require('./fixtures/tmp');

test('answerkeep: a block edit is kept by answer and block; null takes it back; the oldest go past the cap', () => {
  let edits = withBlockEdit({}, 'i1-3:0', 'npm test');
  assert.deepEqual(edits, { 'i1-3:0': 'npm test' });
  edits = withBlockEdit(edits, 'i1-3:2', 'quote');
  edits = withBlockEdit(edits, 'i1-3:0', null);
  assert.deepEqual(edits, { 'i1-3:2': 'quote' });
  let many = {};
  for (let n = 0; n < EDITS_MAX + 5; n += 1) many = withBlockEdit(many, `i1-${n}:0`, 'x');
  assert.equal(Object.keys(many).length, EDITS_MAX);
  assert.ok(!('i1-0:0' in many) && `i1-${EDITS_MAX + 4}:0` in many, 'the oldest went');
});

test('answerkeep: what a block edit may be', () => {
  assert.deepEqual(checkBlockEdit({ id: 'c-abc', msg: 'imabc1-12', i: 3, text: 'x' }), { ok: true, value: { id: 'c-abc', key: 'imabc1-12:3', text: 'x' } });
  assert.equal(checkBlockEdit({ id: 'c-abc', msg: 'imabc1-12', i: 3, text: null }).value.text, null);
  assert.equal(checkBlockEdit({ id: 'c-abc', msg: '../x', i: 3, text: 'x' }).ok, false);
  assert.equal(checkBlockEdit({ id: 'c-abc', msg: 'i1-1', i: -1, text: 'x' }).ok, false);
  assert.equal(checkBlockEdit({ id: 'c-abc', msg: 'i1-1', i: 1.5, text: 'x' }).ok, false);
  assert.equal(checkBlockEdit({ id: 'c-abc', msg: 'i1-1', i: 0, text: 'y'.repeat(EDIT_MAX + 1) }).ok, false);
  assert.equal(checkBlockEdit({ id: 'nope', msg: 'i1-1', i: 0, text: 'x' }).ok, false);
});

test('answerkeep: the file name is the day and the first words, made safe', () => {
  const day = new Date(2026, 11, 14, 9, 30);
  assert.equal(fileNameOf('## Cache the home page\n\nFirst put it behind the proxy.', day), '2026-12-14-cache-the-home-page.md');
  assert.equal(fileNameOf('結論：首頁要加六十秒的快取，放在反向代理那一層。', day), '2026-12-14-結論-首頁要加六十秒的快取-放在反向代理那一層.md');
  assert.equal(fileNameOf('a/b\\c:d*e?f"g<h>i|j', day), '2026-12-14-a-b-c-de-f-g-h-i-j.md', 'a * is emphasis, left out');
  assert.equal(fileNameOf('```\ncode\n```', day), '2026-12-14-code.md');
  assert.equal(fileNameOf('   ', day), '2026-12-14-answer.md');
  assert.ok(fileNameOf('word '.repeat(80), day).length <= 80);
  assert.equal(fileNameOf('CON', day), '2026-12-14-con.md');
});

test('answerkeep: the file says when, where and what was asked, then the answer as written', () => {
  const doc = docOf({ text: 'Put it behind the proxy.', question: 'Should the home page be cached?', project: 'webshop', at: new Date(2026, 11, 14, 9, 30) });
  assert.equal(doc, '---\ndate: 2026-12-14 09:30\nproject: webshop\nquestion: "Should the home page be cached?"\n---\n\nPut it behind the proxy.\n');
  const long = docOf({ text: 'a', question: 'line one\nline "two"', project: '聊天', at: new Date(2026, 11, 14, 9, 30) });
  assert.match(long, /question: "line one line \\"two\\""/);
});

test('answerkeep: a save never overwrites: the same name again is numbered', () => {
  const dir = tempDir('flaude-keep-');
  const at = new Date(2026, 11, 14, 9, 30);
  const one = saveAnswerFile(dir, { text: 'Same start', question: 'q', project: 'p', at });
  const two = saveAnswerFile(dir, { text: 'Same start', question: 'q', project: 'p', at });
  assert.equal(path.basename(one), '2026-12-14-same-start.md');
  assert.equal(path.basename(two), '2026-12-14-same-start-2.md');
  assert.equal(path.dirname(one), path.join(dir, 'docs'));
  assert.match(fs.readFileSync(two, 'utf8'), /Same start/);
});

test('answerkeep: the workspace keeps block edits and saved answers with the conversation, says them, and saves once', () => {
  const { createWorkspace } = require('../lib/workspace');
  const { createStore } = require('../lib/store');
  const { createOthers } = require('../lib/others');
  const dataDir = tempDir('flaude-keepws-');
  const boot = () => {
    const events = [];
    const emit = (type, data) => events.push({ type, data });
    let seq = 0;
    const ws = createWorkspace({ store: createStore(dataDir), emit, others: createOthers({ emit }), spawnClaude: () => ({ send() {}, interrupt() {}, close() {} }), relayAt: 250000,
      homeDir: 'C:\\home', chatDir: 'C:\\data\\chat', saveBaton: () => 'b.md', sessions: { list: async () => [], load: async () => null },
      newConvId: () => { seq += 1; return `c-k${seq}`; }, keepImage: () => 'i', saveDelayMs: 0,
      keepAnswer: (doc) => saveAnswerFile(dataDir, doc), now: () => new Date(2026, 11, 14, 9, 30).getTime() });
    return { ws, events };
  };
  // A folder that is there: a conversation whose folder is gone starts at home.
  const shop = path.join(dataDir, 'webshop');
  fs.mkdirSync(shop);
  const first = boot();
  const id = first.ws.newTile({});
  first.ws.shutdown();
  createStore(dataDir).forConv(id).save({ cwd: shop, chat: false, items: [
    { id: 'i1-1', kind: 'user', text: 'Should the home page be cached?', era: 0 },
    { id: 'i1-2', kind: 'text', text: 'Yes.\n\n```\nnpm test\n```', era: 0 },
  ] });
  const t = boot();
  assert.equal(t.ws.setBlockEdit({ id, key: 'i1-2:1', text: 'npm run test' }), true);
  assert.deepEqual(t.ws.snapshot().convs[id].blockEdits, { 'i1-2:1': 'npm run test' });
  assert.ok(t.events.some((e) => e.type === 'conv' && e.data.blockEdits && e.data.blockEdits['i1-2:1'] === 'npm run test'), 'every page is told');
  assert.equal(t.ws.setBlockEdit({ id: 'c-none', key: 'i1-2:1', text: 'x' }), false);
  const saved = t.ws.saveAnswer({ id, msg: 'i1-2' });
  assert.equal(saved.ok, true);
  assert.equal(path.basename(saved.path), '2026-12-14-yes.md');
  assert.match(fs.readFileSync(saved.path, 'utf8'), /project: webshop\nquestion: "Should the home page be cached\?"/);
  const again = t.ws.saveAnswer({ id, msg: 'i1-2' });
  assert.deepEqual([again.ok, again.already, again.path], [true, true, saved.path], 'a second press says where it is');
  assert.equal(t.ws.saveAnswer({ id, msg: 'i1-1' }).ok, false, 'only an answer');
  assert.equal(t.ws.snapshot().convs[id].saved['i1-2'], saved.path);
  t.ws.shutdown();
  const later = boot();
  assert.deepEqual(later.ws.snapshot().convs[id].blockEdits, { 'i1-2:1': 'npm run test' }, 'after a restart');
  later.ws.close(id);
  later.ws.shutdown();
});

test('answerkeep: what is saved is the answer as he sees it: his block edits in their places, the rest as written', () => {
  const text = 'Intro.\n\n```sh\nnpm test\n```\n\n> measure first\n> then change\n\nAgain:\n\n```sh\nnpm test\n```\n';
  const edits = { 'i1-2:1': 'npm run test', 'i1-2:2': 'measure first\nonly then change', 'i1-2:4': 'npm test -- --watch', 'i9-9:1': 'other answer' };
  assert.equal(withEditsIn(text, 'i1-2', edits),
    'Intro.\n\n```sh\nnpm run test\n```\n\n> measure first\n> only then change\n\nAgain:\n\n```sh\nnpm test -- --watch\n```\n');
  assert.equal(withEditsIn(text, 'i1-2', {}), text);
});
