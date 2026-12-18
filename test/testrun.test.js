const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { readRun, MAX_CELLS } = require('../lib/testrun');

// node-*.txt and pytest*.txt are real output (node 22, pytest 9) with the paths changed; jest, vitest, go and
// cargo are written by hand in their documented shapes, as none of them is installed here.
const out = (name) => fs.readFileSync(path.join(__dirname, 'fixtures', 'testruns', `${name}.txt`), 'utf8');
const short = (run) => run && { runner: run.runner, passed: run.passed, failed: run.failed, skipped: run.skipped, total: run.total, ms: run.ms, cells: run.cells };

test('testrun: node:test, as TAP and as spec, counts what its summary says, a cell per line in order', () => {
  const tap = readRun(out('node-tap'));
  assert.deepEqual(short(tap), { runner: 'node:test', passed: 6, failed: 2, skipped: 1, total: 9, ms: 71, cells: 'ppfsppppf' });
  assert.deepEqual(tap.failures, ['rounds', 'formats']);
  const spec = readRun(out('node-spec'));
  assert.deepEqual(short(spec), { runner: 'node:test', passed: 6, failed: 2, skipped: 1, total: 9, ms: 74, cells: 'ppfsppppf' });
  assert.deepEqual(spec.failures, ['rounds', 'formats']);
});

test('testrun: pytest, plain, quiet and verbose', () => {
  assert.deepEqual(short(readRun(out('pytest'))), { runner: 'pytest', passed: 2, failed: 1, skipped: 1, total: 4, ms: 80, cells: 'pfsp' });
  assert.deepEqual(short(readRun(out('pytest-q'))), { runner: 'pytest', passed: 2, failed: 1, skipped: 1, total: 4, ms: 50, cells: 'pfsp' });
  const verbose = readRun(out('pytest-v'));
  assert.deepEqual(verbose.cells, 'pfsp');
  assert.deepEqual(verbose.failures, ['test_x.py::test_b']);
});

test('testrun: jest, vitest, go test and cargo test', () => {
  const jest = readRun(out('jest'));
  assert.deepEqual(short(jest), { runner: 'jest', passed: 3, failed: 1, skipped: 1, total: 5, ms: 1284, cells: 'ppspf' });
  assert.deepEqual(jest.failures, ['rounds half up']);
  const vitest = readRun(out('vitest'));
  assert.deepEqual(short(vitest), { runner: 'vitest', passed: 3, failed: 1, skipped: 1, total: 5, ms: 812, cells: 'ppspf' });
  assert.deepEqual(vitest.failures, ['price > rounds half up']);
  const go = readRun(out('go'));
  assert.deepEqual(short(go), { runner: 'go test', passed: 2, failed: 1, skipped: 1, total: 4, ms: 23, cells: 'pfsp' });
  assert.deepEqual(go.failures, ['TestRound']);
  const cargo = readRun(out('cargo'));
  assert.deepEqual(short(cargo), { runner: 'cargo test', passed: 2, failed: 1, skipped: 1, total: 4, ms: 10, cells: 'pspf' });
  assert.deepEqual(cargo.failures, ['price::rounds']);
});

test('testrun: anything else is not a test run, and a long run is drawn in proportion, not cell by cell', () => {
  assert.equal(readRun(out('plain')), null);
  assert.equal(readRun(''), null);
  assert.equal(readRun('# pass 3\n'), null, 'one stray line is not a run');
  // Cut down to its pass and fail lines, with other words after: still a run.
  const cut = readRun('# pass 2308\n# fail 0\n哪一大題最多人錯？111 到 115 年全國答對率');
  assert.deepEqual([cut.runner, cut.passed, cut.failed], ['node:test', 2308, 0]);
  assert.deepEqual([readRun('# fail 2\n# pass 5\n').failed, readRun('# fail 2\n# pass 5\n').passed], [2, 5]);
  const lines = Array.from({ length: 250 }, (_, i) => `ok ${i + 1} - t${i}`).join('\n');
  const long = readRun(`TAP version 13\n${lines}\n1..250\n# tests 250\n# pass 250\n# fail 0\n# duration_ms 900\n`);
  assert.deepEqual([long.total, long.passed, long.cells], [250, 250, '']);
  assert.ok(MAX_CELLS >= 100 && MAX_CELLS < 250);
});
