/**
 * The process folds, the result stands: when a turn is done, each run of its tool lines becomes one quiet
 * line saying what was done; a test bar stays in sight. While a turn is at work, nothing is folded.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { foldPlan, foldHtml } = require('../public/fold.js');

let n = 0;
const it = (kind, extra) => { n += 1; return { id: `x${n}`, kind, ...extra }; };
const tool = (name, extra) => it('tool', { name, result: 'ok', ...extra });

function turn() {
  return [
    it('user', { text: '修一下' }),
    it('text', { text: '我先看看' }),
    tool('Read', { summary: 'a.js' }),
    tool('Grep', { summary: 'adds' }),
    tool('Edit', { diff: { file: 'C:\\w\\a.js' } }),
    tool('Edit', { diff: { file: 'C:\\w\\a.js' } }),
    tool('Write', { diff: { file: 'C:\\w\\b.js' } }),
    tool('Bash', { run: { passed: 1, failed: 1 }, took: 4000 }),
    tool('Bash', { summary: 'git status', isError: true, took: 2500 }),
    tool('Bash', { run: { passed: 2, failed: 0 }, took: 3000 }),
    it('text', { text: '好了' }),
  ];
}

test('fold: a finished turn\'s run of tool lines is one line saying what was done, with the test bars kept', () => {
  const items = turn();
  const plan = foldPlan(items, false);
  assert.equal(plan.length, 1);
  const [fold] = plan;
  assert.equal(fold.first, items[2].id);
  assert.deepEqual(fold.ids, items.slice(2, 10).map((one) => one.id));
  assert.deepEqual(fold.keep, [items[7].id, items[9].id]);
  assert.equal(fold.words, '查了 2 處 · 改了 2 個檔 · 跑了 2 次測試 · 跑了 1 個指令');
  assert.equal(fold.bad, 1);
  assert.equal(fold.took, 9500);
});

test('fold: nothing folds while the last turn is at work; earlier turns do', () => {
  const first = turn();
  const second = turn();
  assert.equal(foldPlan(first, true).length, 0);
  const plan = foldPlan(first.concat(second), true);
  assert.equal(plan.length, 1);
  assert.equal(plan[0].first, first[2].id);
});

test('fold: on the phone even one step folds, and the turn at work too, all but the step it is at', () => {
  const phone = { min: 1, going: true };
  const items = turn();
  const steps = (list, busy) => foldPlan(list, busy, phone).map((fold) => fold.steps);
  assert.deepEqual(steps(items, false), [8]);
  assert.deepEqual(steps(items, true), [8], 'it has gone on to words: the steps before them are done');
  assert.deepEqual(steps(items.slice(0, 6), true), [3], 'the fourth is the one it is at');
  assert.deepEqual(steps(items.slice(0, 3), true), []);
  assert.deepEqual(steps(items.slice(0, 3), false), [1]);
  assert.deepEqual(steps([], true), []);
});

test('fold: a lone tool line, the person\'s own command and an Html picture stand as they are', () => {
  const items = [it('user'), tool('Read'), it('text'), tool('Bash', { own: true }), tool('Bash', { own: true }),
    it('user'), tool('Read'), tool('Html', { html: { id: 'h' } }), tool('Read')];
  assert.deepEqual(foldPlan(items, false), []);
  const asked = [it('user'), tool('Read'), tool('AskUserQuestion', { asked: true }), tool('Grep')];
  assert.deepEqual(foldPlan(asked, false)[0].ids, [asked[1].id, asked[2].id, asked[3].id], 'a hidden question does not break the run');
  assert.equal(foldPlan(asked, false)[0].words, '查了 2 處');
});

test('fold: the line says what was done, how long, and how many did not go well; open, it says it can close', () => {
  const [fold] = foldPlan(turn(), false);
  const closed = foldHtml(fold, false);
  assert.match(closed, /^<button class="foldline" data-fold="x\d+" type="button"><span class="fw">查了 2 處 · 改了 2 個檔 · 跑了 2 次測試 · 跑了 1 個指令<\/span><span class="fbad">1 個沒成功<\/span><span class="ft">9\.5 秒<\/span><\/button>$/);
  assert.match(foldHtml(fold, true), /class="foldline open".*<span class="fo">收起<\/span>/);
  assert.match(foldHtml({ ...fold, words: '<b>' }, false), /&lt;b&gt;/);
});

test('fold: Ctrl+O, as in Claude Code, opens every fold of the tile and closes them again; it is in the help sheet', () => {
  const { actionOf, KEYS } = require('../public/keys.js');
  const key = (extra) => ({ code: 'KeyO', ctrlKey: false, altKey: false, shiftKey: false, metaKey: false, ...extra });
  assert.deepEqual(actionOf(key({ ctrlKey: true })), { name: 'process' });
  assert.equal(actionOf(key({ ctrlKey: true, shiftKey: true })), null);
  assert.deepEqual(actionOf(key({ altKey: true })), { name: 'sides' });
  assert.ok(KEYS.some((row) => row.keys === 'Ctrl+O'));
  const { nextOpened } = require('../public/fold.js');
  assert.deepEqual([...nextOpened(new Set(), ['a', 'b'])], ['a', 'b']);
  assert.deepEqual([...nextOpened(new Set(['a']), ['a', 'b'])], []);
});
