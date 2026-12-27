/**
 * Saving: a file another program holds for a moment (an antivirus, an indexer; Windows) is saved all the same.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { createStore } = require('../lib/store');
const { tempDir } = require('./fixtures/tmp');

/** The next `times` renames are refused with `code`, as Windows does for a file that is held. */
function refuse(t, times, code) {
  const real = fs.renameSync;
  let tries = 0;
  t.mock.method(fs, 'renameSync', (from, to) => {
    tries += 1;
    if (tries <= times) throw Object.assign(new Error(`${code}: refused`), { code });
    return real(from, to);
  });
  return () => tries;
}

test('store: a rename refused for a moment is tried again, and what was saved is there', (t) => {
  const dir = tempDir('flaude-store-');
  const tries = refuse(t, 2, 'EPERM');
  createStore(dir).saveWorkspace({ tiles: ['one'] });
  assert.equal(tries(), 3);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'workspace.json'), 'utf8')), { tiles: ['one'] });
});

test('store: one that stays refused is said, soon; another kind of failure is not tried again', (t) => {
  const dir = tempDir('flaude-store-');
  refuse(t, Infinity, 'EPERM');
  const began = Date.now();
  assert.throws(() => createStore(dir).saveWorkspace({}), { code: 'EPERM' });
  assert.ok(Date.now() - began < 2000);
  t.mock.restoreAll();
  const tries = refuse(t, Infinity, 'ENOSPC');
  assert.throws(() => createStore(dir).saveWorkspace({}), { code: 'ENOSPC' });
  assert.equal(tries(), 1);
});
