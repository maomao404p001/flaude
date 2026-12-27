const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createWorkspace } = require('../lib/workspace');
const { createStore } = require('../lib/store');
const { createOthers } = require('../lib/others');
const { tidy } = require('../lib/tidy');
const { tempDir } = require('./fixtures/tmp');

function workspace(dir) {
  const said = [];
  const ws = createWorkspace({ store: createStore(dir), emit: (type, data) => said.push({ type, data }), others: createOthers({ emit: () => {} }),
    spawnClaude: () => ({ send() {}, interrupt() {}, close() {} }), relayAt: 250000, homeDir: 'C:\\home', chatDir: 'C:\\data\\chat',
    saveBaton: () => 'b.md', sessions: { list: async () => [], load: async () => null }, keepImage: () => 'i', saveDelayMs: 0 });
  return { ws, said };
}

test('filetiles: a file opens in a tile beside the focused one, and the same file again goes to that tile', () => {
  const dir = tempDir('flaude-filetiles-');
  const { ws, said } = workspace(dir);
  const first = ws.snapshot().tiles[0];
  const { id } = ws.openFile('C:\\code\\webshop\\README.md');
  assert.match(id, /^f-[0-9a-f]{12}$/);
  const now = ws.snapshot();
  assert.deepEqual(now.tiles, [first, id]);
  assert.equal(now.focus, id);
  assert.equal(now.files[id].path, 'C:\\code\\webshop\\README.md');
  assert.equal(now.convs[id], undefined, 'a file tile is not a conversation');
  // Windows names a file in any case; elsewhere another spelling is another file.
  const again = ws.openFile('c:\\CODE\\webshop\\readme.md').id;
  if (process.platform === 'win32') assert.equal(again, id, 'the same file, however it is spelled on Windows');
  else assert.notEqual(again, id, 'a name in another case is another file');
  assert.equal(ws.openFile('C:\\code\\webshop\\README.md').id, id, 'the same name again is that tile');
  assert.equal(ws.snapshot().tiles.length, process.platform === 'win32' ? 2 : 3);
  assert.ok(said.every((one) => one.type !== 'conv' || one.data), 'no empty conversation is told for a file tile');
  ws.shutdown();
});

test('filetiles: file tiles are kept across a restart, and closing one forgets it', () => {
  const dir = tempDir('flaude-filetiles-');
  const { ws } = workspace(dir);
  const { id } = ws.openFile('C:\\code\\a.md');
  ws.shutdown();
  const again = workspace(dir).ws;
  assert.ok(again.snapshot().tiles.includes(id));
  assert.equal(again.snapshot().files[id].path, 'C:\\code\\a.md');
  assert.equal(again.close(id), true);
  assert.equal(again.snapshot().files[id], undefined);
  assert.ok(!again.snapshot().tiles.includes(id));
  again.shutdown();
});

test('filetiles: the workspace file keeps only file tiles of the right shape that are open', () => {
  const saved = { space: 1, spaces: { 1: { tiles: ['f-0123456789ab', 'f-zz', 'f-aaaaaaaaaaaa'], focus: 'f-0123456789ab' } },
    files: { 'f-0123456789ab': { path: 'C:\\a.md', at: 1 }, 'f-zz': { path: 'C:\\b.md' }, 'f-bbbbbbbbbbbb': { path: 'C:\\closed.md' }, 'f-aaaaaaaaaaaa': { path: 5 } }, convs: {} };
  const got = tidy(saved, 'C:\\home');
  assert.deepEqual(Object.keys(got.files), ['f-0123456789ab']);
  assert.deepEqual(got.spaces[1].tiles, ['f-0123456789ab']);
});

test('filetiles: a site tile Claude opens goes beside its conversation, on its workspace, and takes no focus from him', () => {
  const dir = tempDir('flaude-filetiles-');
  const { ws } = workspace(dir);
  const conv = ws.snapshot().tiles[0];
  const notes = ws.openFile('C:\\code\\notes.md').id;
  ws.goSpace(2);
  const { id } = ws.openSite(conv, 'C:\\p\\tampermonkey-a\\a.user.js', 'http://127.0.0.1:30600/p/x/');
  const now = ws.snapshot();
  assert.equal(now.space, 2, 'he stays on the workspace he is on');
  assert.deepEqual(now.spaces[1].tiles, [conv, id, notes], 'right after the conversation that asked');
  assert.equal(now.spaces[1].focus, notes, 'the focus there is left where it was');
  assert.deepEqual(now.files[id], { path: 'C:\\p\\tampermonkey-a\\a.user.js', site: 'http://127.0.0.1:30600/p/x/', at: now.files[id].at });
  assert.equal(ws.openSite(conv, 'C:\\p\\tampermonkey-a\\a.user.js', 'http://127.0.0.1:30600/p/x/').id, id, 'the same site again is that tile');
  assert.equal(ws.snapshot().spaces[1].tiles.length, 3);
  ws.shutdown();
});

test('filetiles: a file remembers the conversation it was opened from, where a question asked under it goes', () => {
  const dir = tempDir('flaude-filetiles-');
  const { ws } = workspace(dir);
  const conv = ws.snapshot().tiles[0];
  const { id } = ws.openFile('C:\\code\\a.md');
  assert.equal(ws.snapshot().files[id].from, conv);
  // Opened again with the file tile itself focused: it is still that conversation's.
  assert.equal(ws.openFile('C:\\code\\a.md').id, id);
  assert.equal(ws.snapshot().files[id].from, conv);
  ws.shutdown();
  const back = workspace(dir).ws;
  assert.equal(back.snapshot().files[id].from, conv, 'kept across a restart');
  back.shutdown();
});

test('tidy: past the closed ones kept, a conversation holding a piece of work (a 健檢 done, not taken) is never dropped', () => {
  const { KEEP_CLOSED } = require('../lib/tidy');
  const convs = {};
  const id = (n) => `c-${String(n).padStart(12, '0')}`;
  for (let n = 0; n < KEEP_CLOSED + 5; n += 1) convs[id(n)] = { at: 1000 + n };
  convs[id(999)] = { at: 1, summary: { job: { state: 'review' } } };
  const out = tidy({ convs }, 'C:\\home');
  assert.ok(out.convs[id(999)], 'the oldest of all, but it holds a check report');
  assert.equal(out.dropped.includes(id(999)), false);
  assert.equal(out.dropped.length, 5, 'the oldest plain ones go, as before');
});
