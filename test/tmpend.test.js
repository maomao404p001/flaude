/** A test file's scratch folders go last (test/fixtures/tmp.js): what still writes in them is ended before. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { tempDir, endFirst, endAndRemove } = require('./fixtures/tmp');

test('scratch folders: what the tests of a file share is ended first, then its folders are removed', async () => {
  const dir = tempDir('flaude-ending-');
  let there = null;
  endFirst(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
    if (there !== null) return;
    there = fs.existsSync(dir);
    // A browser's last words, written while it closes.
    fs.writeFileSync(path.join(dir, 'Local State'), '{}');
  });
  await endAndRemove();
  assert.equal(there, true, 'the folder was still there while it ended');
  assert.equal(fs.existsSync(dir), false, 'and nothing of it is left after');
});
