/** The tests' scratch folders are gone when a test file ends, also when it ends by an error. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const { tempDir } = require('./fixtures/tmp');

const FIXTURE = path.join(__dirname, 'fixtures', 'tmp.js');
// Under node --test this file is itself a child of the runner; the probe is a run of its own, not part of this one.
const withoutRunner = Object.fromEntries(Object.entries(process.env).filter(([name]) => name !== 'NODE_TEST_CONTEXT'));

/**
 * A test file of its own, run by node --test as the suite runs one: makes a folder with a file deep in it, says
 * where its folders go, then ends the way it is told. Returns that place.
 */
function runOne(ending) {
  const dir = tempDir('flaude-probefile-');
  const said = path.join(dir, 'where.txt');
  const file = path.join(dir, 'probe.test.js');
  fs.writeFileSync(file, `
const fs = require('fs'); const path = require('path'); const test = require('node:test');
const { tempDir } = require(${JSON.stringify(FIXTURE)});
const dir = tempDir('flaude-probe-');
fs.mkdirSync(path.join(dir, 'deep', 'er'), { recursive: true });
fs.writeFileSync(path.join(dir, 'deep', 'er', 'file.txt'), 'x');
fs.writeFileSync(${JSON.stringify(said)}, path.dirname(dir));
test('the probe', async () => { ${ending} });
`);
  // A name, not a whole path: node --test reads its arguments as patterns, and a Windows path is not one.
  try { execFileSync(process.execPath, ['--test', path.basename(file)], { cwd: dir, stdio: 'ignore', env: withoutRunner }); } catch { /* a probe that fails on purpose */ }
  return fs.readFileSync(said, 'utf8');
}

test('tmp fixture: a test file\'s folders are removed when its process ends', () => {
  const home = runOne('');
  assert.match(path.basename(home), /^flaude-test-[A-Za-z0-9]*-\d+-/);
  assert.equal(fs.existsSync(home), false, `left ${home}`);
});

test('tmp fixture: and when it ends with an error', () => {
  const home = runOne("setTimeout(() => { throw new Error('a test file that crashed'); }, 5); await new Promise((r) => setTimeout(r, 100));");
  assert.ok(home.length > 0);
  assert.equal(fs.existsSync(home), false, `left ${home}`);
});

test('tmp fixture: and when it calls process.exit with a failure', () => {
  const home = runOne('process.exit(3);');
  assert.ok(home.length > 0);
  assert.equal(fs.existsSync(home), false, `left ${home}`);
});
