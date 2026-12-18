/**
 * Workspaces can be named: a given name is kept in the workspace file and shown beside the number; without
 * one, a workspace whose work tiles are all in one project shows that project's name, quietly.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const spaces = require('../public/spaces.js');
const { actionOf, KEYS } = require('../public/keys.js');
const { createWorkspace } = require('../lib/workspace');
const { createStore } = require('../lib/store');
const { createOthers } = require('../lib/others');
const { tempDir } = require('./fixtures/tmp');

test('spacename: a name is trimmed, cut to its cap, cleared when empty, and only for workspaces 1-9', () => {
  assert.deepEqual(spaces.withName({}, 2, '  webshop  '), { 2: 'webshop' });
  assert.deepEqual(spaces.withName({ 2: 'webshop' }, 2, '   '), {});
  assert.equal(spaces.withName({}, 3, 'x'.repeat(100))[3].length, spaces.NAME_MAX);
  assert.deepEqual(spaces.withName({}, 10, 'x'), {});
  assert.deepEqual(spaces.withName({}, 1, 'a\nb\tc'), { 1: 'a b c' });
  assert.deepEqual(spaces.tidyNames({ 1: 'ok', 12: 'no', 3: 7, 4: '' }), { 1: 'ok' });
});

test('spacename: the bar names a workspace by its given name, else quietly by its one project; chats do not count', () => {
  const layout = { 1: { tiles: ['a', 'b', 'c'], focus: 'a', full: false }, 2: { tiles: ['d', 'e'], focus: 'd', full: false }, 3: { tiles: ['f'], focus: 'f', full: false } };
  const convs = {
    a: { cwd: 'C:\\code\\webshop' }, b: { cwd: 'C:\\code\\webshop\\' }, c: { chat: true, cwd: 'C:\\data\\chat' },
    d: { cwd: '/home/a/webshop' }, e: { cwd: '/home/a/notes' }, f: { chat: true, cwd: 'C:\\data\\chat' },
  };
  const named = (names) => Object.fromEntries(spaces.bar(layout, 1, convs, {}, names).map((one) => [one.n, [one.name, one.given]]));
  assert.deepEqual(named({}), { 1: ['webshop', false], 2: ['', false], 3: ['', false], 4: ['', false], 5: ['', false] });
  assert.deepEqual(named({ 1: 'shop work', 4: 'later' }), { 1: ['shop work', true], 2: ['', false], 3: ['', false], 4: ['later', true], 5: ['', false] });
  assert.deepEqual(spaces.nameOf(layout, convs, { 2: 'two' }, 2), { name: 'two', given: true });
  assert.equal(spaces.label(layout, convs, {}, 1), '工作區 1 webshop');
  assert.equal(spaces.label(layout, convs, {}, 2), '工作區 2');
});

test('spacename: Alt+Shift+R renames the workspace being looked at, and the help sheet says so', () => {
  assert.deepEqual(actionOf({ altKey: true, shiftKey: true, code: 'KeyR' }), { name: 'rename-space' });
  assert.deepEqual(actionOf({ altKey: true, code: 'KeyR' }), { name: 'update' });
  assert.ok(KEYS.some((row) => row.keys === 'Alt+Shift+R' && row.does.includes('名字')));
});

test('spacename: the server keeps a name in the workspace file and gives it to every page', () => {
  const dataDir = tempDir('flaude-spacename-');
  const make = () => createWorkspace({ store: createStore(dataDir), emit: () => {}, others: createOthers({ emit: () => {} }),
    spawnClaude: () => ({ send() {}, interrupt() {}, close() {} }), relayAt: 250000, homeDir: 'C:\\home', chatDir: 'C:\\data\\chat',
    saveBaton: () => 'b.md', sessions: { list: async () => [], load: async () => null }, keepImage: () => 'i', saveDelayMs: 0 });
  const ws = make();
  assert.equal(ws.setSpaceName({ n: 2, name: ' webshop ' }), true);
  assert.equal(ws.setSpaceName({ n: 0, name: 'x' }), false);
  assert.equal(ws.setSpaceName({ n: 2, name: 7 }), false);
  assert.deepEqual(ws.snapshot().names, { 2: 'webshop' });
  ws.shutdown();
  assert.deepEqual(make().snapshot().names, { 2: 'webshop' });
});
