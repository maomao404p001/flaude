/**
 * The tile's line and the kept actions (lib/actionline.js): which sentences are run as an action with no turn.
 * The two mistakes are not alike, so they are counted apart: (a) ran the right action, (b) ran a wrong one,
 * (c) went to Claude. A wrong run changes files nobody asked to change: on these tables it never happens.
 * A sentence that goes to Claude though an action could have done it costs one turn, and is allowed.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { decide, notPlain } = require('../lib/actionline');
const { EXTRA, SAID, ROUNDS } = require('../dev/actionlines');

const STARTERS = path.join(__dirname, '..', 'actions');
const starters = fs.readdirSync(STARTERS).map((name) => JSON.parse(fs.readFileSync(path.join(STARTERS, name, 'action.json'), 'utf8')));
const taught = starters.concat(EXTRA).map((action) => ({ ...action, said: SAID[action.name] || [] }));
const untaught = starters.concat(EXTRA).map((action) => ({ ...action, said: [] }));

/** One round measured: how many ran right, ran wrong, fell through; and which ran wrong. */
function measure(rows, actions) {
  return rows.reduce((sum, [sentence, want, values]) => {
    const made = decide(sentence, actions);
    if (!made.run) return { ...sum, through: sum.through + 1 };
    const right = made.run.action.name === want && Object.entries(values || {}).every(([name, value]) => made.run.values[name] === value);
    return right ? { ...sum, right: sum.right + 1 } : { ...sum, wrong: sum.wrong.concat(`${sentence} -> ${made.run.action.name} ${JSON.stringify(made.run.values)}`) };
  }, { right: 0, wrong: [], through: 0 });
}

// What each round measured when this was written: [could be an action, ran right, fell through]. The floor is these numbers.
const FLOORS = { dev: [21, 16, 63], holdout: [18, 10, 70], final: [13, 12, 60], near: [0, 0, 21], near2: [0, 0, 25], last: [6, 6, 43], unseen: [10, 10, 45], clean: [9, 9, 48] };

Object.entries(ROUNDS).forEach(([name, rows]) => {
  test(`action line: round ${name} (${rows.length} sentences) runs no wrong action, and runs the right one as often as measured`, () => {
    const [could, right, through] = FLOORS[name];
    const got = measure(rows, taught);
    assert.deepEqual(got.wrong, [], '(b) a wrong action was run');
    assert.equal(rows.filter((row) => row[1]).length, could);
    assert.ok(got.right >= right, `(a) ran the right action ${got.right} of ${could}, the floor is ${right}`);
    assert.equal(got.right + got.through, rows.length);
    assert.ok(got.through <= through, `(c) ${got.through} went to Claude, at most ${through} did when measured`);
  });
});

test('action line: all the rounds together: 438 sentences, none ran a wrong action', () => {
  const rows = Object.values(ROUNDS).flat();
  const got = measure(rows, taught);
  assert.equal(rows.length, 438);
  assert.deepEqual(got.wrong, []);
  assert.ok(got.right >= 63, `ran the right action ${got.right} of 77`);
  assert.ok(got.through <= 375, `${got.through} went to Claude`);
});

test('action line: a library nobody has used yet (no ledger) runs fewer, and still no wrong one', () => {
  const rows = Object.values(ROUNDS).flat();
  const got = measure(rows, untaught);
  assert.deepEqual(got.wrong, []);
  assert.ok(got.right >= 44, `ran the right action ${got.right} of 77 with nothing learnt`);
});

test('action line: the sentences named when this was asked for all go to Claude, each for its own reason', () => {
  assert.equal(decide('主色為什麼是藍的', taught).pass, 'a question');
  assert.equal(decide('不要改顏色', taught).pass, 'a refusal');
  assert.equal(decide('把主色改成藍色然後加一頁聯絡我們', taught).pass, 'several things');
  assert.equal(decide(`這是客戶的意見：${'主色換成紅色。'.repeat(20)}`, taught).pass, 'long');
  assert.equal(decide('第一行\n把主色換成紅色', taught).pass, 'long');
  assert.equal(notPlain('!git status'), 'a command');
  assert.equal(notPlain('/clear'), 'a command');
  assert.equal(decide('', taught).pass, 'empty');
  assert.equal(decide('   ', taught).pass, 'empty');
  assert.equal(decide('把主色換成紅色', []).pass, 'no action fits');
});

test('action line: what makes a run: one action well ahead, every blank filled, nothing said beyond it', () => {
  const ran = decide('把主色換成紅色', taught);
  assert.equal(ran.run.action.name, 'css-color');
  assert.deepEqual(ran.run.values, { from: '--accent', color: 'red' }, 'the blank nobody said comes from the same asking in the ledger');
  assert.match(decide('把副色換成紅色', taught).pass, /blank from is not filled|not what the blank from takes/, 'another thing asked: the ledger\'s blank is not carried over');
  assert.match(decide('卡片的圓角大一點', taught).pass, /earlier sentence that asked something else/);
  assert.match(decide('按鈕的 padding 小一點', taught).pass, /has not been asked for with/, 'a place the action knows nothing of');
  assert.match(decide('頁尾版權改成「巷口書店」2027', taught).pass, /does something else/, 'to change is not to add');
  assert.match(decide('把「山上茶屋」放大', taught).pass, /not what the blank which takes/);
  assert.match(decide('--accent 是紅色', taught).pass, /says how things are/);
  assert.match(decide('主色紅色', taught).pass, /does not say what to do/);
  assert.equal(decide('主色換成紅色或橘色', taught).run, undefined, 'two colours for one blank');
  assert.match(decide('圓角大一點*', taught).pass, /a sign that is not read/);
  // The same sentence led to two runs with different blanks before: said once, it is not one run.
  const twice = taught.map((action) => (action.name === 'css-color' ? { ...action, said: action.said.concat({ text: '把主色換成藍色', params: { from: '--link', color: 'blue' }, here: true }) } : action));
  assert.match(decide('把主色換成紅色', twice).pass, /more than one run|asked something else/);
});
