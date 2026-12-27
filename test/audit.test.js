const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { createAudit, verdictOf } = require('../lib/audit');
const { createHarvest } = require('../lib/harvest');
const Face = require('../public/checkface.js');
const { tempDir } = require('./fixtures/tmp');

// A pretend Flaude: conversations started, sentences said, reports taken; the reviewer's answer is set by the test.
function fakeWorkspace() {
  const started = [];
  const said = [];
  const taken = [];
  const answers = {};
  return { started, said, taken, answers,
    startKept: (how, input) => { const id = `rv${started.length + 1}`; started.push({ id, how, input }); return id; },
    row: (id) => ({ answer: answers[id] || '' }),
    send: async (id, input) => { said.push({ id, text: input.text }); return { ok: true }; },
    jobAct: async (id, act) => { taken.push([id, act]); return { ok: true }; } };
}

const check = (state, head = 'b0') => ({ id: 'c1', cwd: 'C:\\code\\duk', mode: 'idle', check: { kind: 'security', base: head, dir: 'C:\\code\\duk' }, job: { state } });
const reviewerRow = (id, state) => ({ id, cwd: 'C:\\code\\duk', mode: 'idle', audit: { of: 'c1' }, job: { state } });

test('審查 verdict: the last word is the verdict, what follows it is what was found', () => {
  assert.deepEqual(verdictOf('看過了。\n\n審查：過'), { verdict: 'ok', found: '' });
  assert.deepEqual(verdictOf('審查：過（草稿）\n後來發現…\n審查：不過\n- a.js 金鑰寫死'), { verdict: 'fail', found: '- a.js 金鑰寫死' });
  assert.equal(verdictOf('我看完了').verdict, '');
});

test('審查: a check done gets a reviewer; passed, it counts as done and the reviewer is put away', async () => {
  const ws = fakeWorkspace();
  const audit = createAudit({ workspace: ws, dataDir: tempDir('flaude-audit-'), labelOf: () => '資安', head: async () => 'b1' });
  const row = check('review');
  assert.equal(audit.passed(row), false, 'not looked over yet');
  await audit.step([row], 9);
  assert.equal(ws.started.length, 1);
  assert.match(ws.started[0].input.text, /git diff b0\.\.HEAD/);
  assert.equal(ws.started[0].how.cwd, 'C:\\code\\duk');
  assert.deepEqual(ws.started[0].how.meta, { audit: { of: 'c1' } });
  assert.equal(audit.stateOf('c1'), 'run');
  await audit.step([row, reviewerRow('rv1', 'run')], 9);
  assert.equal(audit.stateOf('c1'), 'run', 'still at it');
  ws.answers.rv1 = '都看過了，測試全綠。\n\n審查：過';
  await audit.step([row, reviewerRow('rv1', 'review')], 9);
  assert.equal(audit.stateOf('c1'), 'ok');
  assert.equal(audit.passed(row), true);
  assert.deepEqual(ws.taken, [['rv1', 'take']]);
  await audit.step([row], 9);
  assert.equal(ws.started.length, 1, 'not looked over twice');
});

test('審查: not passed, what was found goes back to the check; fixed, it is looked over again; twice not passed, it is the person\'s', async () => {
  const ws = fakeWorkspace();
  const dataDir = tempDir('flaude-audit-');
  const audit = createAudit({ workspace: ws, dataDir, labelOf: () => '資安', head: async () => 'b1' });
  await audit.step([check('review')], 9);
  ws.answers.rv1 = '審查：不過\n- lib/a.js：測試改壞不會紅';
  await audit.step([check('review'), reviewerRow('rv1', 'review')], 9);
  assert.equal(audit.stateOf('c1'), 'fixing');
  assert.equal(ws.said.length, 1);
  assert.equal(ws.said[0].id, 'c1');
  assert.match(ws.said[0].text, /lib\/a\.js：測試改壞不會紅/);
  await audit.step([check('run')], 9);
  assert.equal(ws.started.length, 1, 'nothing while it fixes');
  await audit.step([check('review')], 9);
  assert.equal(ws.started.length, 2, 'fixed: looked over again');
  ws.answers.rv2 = '審查：不過\n- 還是一樣';
  await audit.step([check('review'), reviewerRow('rv2', 'review')], 9);
  assert.equal(audit.stateOf('c1'), 'fail');
  assert.equal(audit.noteOf('c1'), '- 還是一樣');
  assert.equal(ws.said.length, 1, 'not sent back a second time');
  // Kept: after a restart it is where it was.
  assert.equal(createAudit({ workspace: ws, dataDir, labelOf: () => '', head: async () => 'b1' }).stateOf('c1'), 'fail');
});

test('審查: nothing committed is nothing to look over; a reviewer gone is started again; none starts while Flaude holds back', async () => {
  const ws = fakeWorkspace();
  const same = createAudit({ workspace: ws, dataDir: tempDir('flaude-audit-'), labelOf: () => '', head: async () => 'b0' });
  await same.step([check('review')], 9);
  assert.equal(same.stateOf('c1'), 'none');
  assert.equal(same.passed(check('review')), true);
  assert.equal(ws.started.length, 0);
  const audit = createAudit({ workspace: ws, dataDir: tempDir('flaude-audit-'), labelOf: () => '', head: async () => 'b1' });
  await audit.step([check('review')], 0);
  assert.equal(ws.started.length, 0, 'held back: not now');
  await audit.step([check('review')], 9);
  await audit.step([check('review')], 9);
  assert.equal(ws.started.length, 2, 'its reviewer gone: another');
  assert.equal(audit.passed({ ...check('review'), check: { kind: 'security' } }), true, 'begun before there was a reviewer: as it was');
});

test('審查 and 全收: a report not passed is not taken, and its project is not pushed; the bar says so', async () => {
  const pushed = [];
  const row = (id, cwd, audited) => ({ id, cwd, mode: 'idle', check: { kind: 'security', at: 1 }, job: { state: 'review' }, audited });
  const harvest = createHarvest({ workspace: { jobAct: async () => ({ ok: true }) },
    rowsNow: async () => [row('a', 'C:\\code\\one', true), row('b', 'C:\\code\\two', false), row('c', 'C:\\code\\two', true)],
    push: async (cwd) => { pushed.push(cwd); return { state: 'ok', note: '' }; } });
  await harvest.run();
  await harvest.settled();
  harvest.stop();
  assert.equal(harvest.state().taken, 1, 'the passed report of a project with one not passed waits with it');
  assert.deepEqual(pushed, ['C:\\code\\one']);
  assert.equal(harvest.state().items.some((one) => one.name === 'two'), false);
  const bar = (audit) => Face.barOf({ checks: { security: { state: 'review', ok: 0, n: 0, audit } } }, 'security', 0);
  assert.equal(bar({ state: 'run' }).label, '審查中');
  assert.equal(bar({ state: 'fail' }).tone, 'fail');
  assert.equal(bar({ state: 'ok' }).tone, 'done');
});

test('審查 in 健檢: a check starts with the commit it counts from; done, its reviewer starts on the next look, and the list says 審查中', async (t) => {
  const Checks = require('../lib/checks');
  let all = [];
  const started = [];
  const workspace = { list: async () => ({ rows: all }), resumeCut: () => ({ ok: true }), row: () => ({ answer: '修好了' }),
    startKept: ({ cwd, title, meta, model }, input) => { const id = `c-${started.length}`; started.push({ cwd, meta, input }); all = all.concat({ id, kind: 'conv', cwd, name: title, check: meta.check, audit: meta.audit, job: { state: 'run' }, mode: 'chat' }); return id; } };
  const checks = Checks.createChecks({ workspace, projects: { list: async () => [{ cwd: 'C:\\code\\duk', name: 'duk', at: Date.now() }] }, dataDir: tempDir('flaude-audit-'),
    limits: () => null, checkFolder: () => ({ ok: true }), isRepo: () => true, selfDir: 'C:\\nowhere', head: async () => (all.length ? 'b1' : 'b0') });
  t.after(() => checks.stop());
  await checks.order({ cwds: ['C:\\code\\duk'], kinds: ['security'] });
  assert.equal(started[0].meta.check.base, 'b0');
  assert.equal(started[0].meta.check.dir, 'C:\\code\\duk');
  all = all.map((row) => ({ ...row, job: { state: 'review' }, mode: 'idle' }));
  assert.equal((await checks.rowsNow())[0].audited, false, 'not yet: 全收 leaves it');
  await checks.tick();
  assert.equal(started.length, 2);
  assert.deepEqual(started[1].meta, { audit: { of: 'c-0' } });
  assert.match(started[1].input.text, /git diff b0\.\.HEAD/);
  const duk = (await checks.list()).projects.find((one) => one.name === 'duk');
  assert.equal(Face.barOf(duk, 'security', Date.now()).label, '審查中');
});

test('審查 after: worked on more after it passed, it is looked over again; a reviewer whose check is taken is put away; no more start than there is room for', async () => {
  const ws = fakeWorkspace();
  let at = 'b1';
  const audit = createAudit({ workspace: ws, dataDir: tempDir('flaude-audit-'), labelOf: () => '', head: async () => at });
  await audit.step([check('review')], 9);
  ws.answers.rv1 = '審查：過';
  await audit.step([check('review'), reviewerRow('rv1', 'review')], 9);
  assert.equal(audit.stateOf('c1'), 'ok');
  at = 'b2';
  await audit.step([check('review')], 9);
  assert.equal(audit.stateOf('c1'), 'run', 'new commits since it passed: looked over again');
  assert.equal(audit.passed(check('review')), false);
  // Taken by the person while its reviewer works: the reviewer is put away.
  await audit.step([{ ...check('review'), job: null }, reviewerRow('rv2', 'run')], 9);
  assert.deepEqual(ws.taken.slice(-1), [['rv2', 'take']]);
  assert.equal(audit.stateOf('c1'), '');
  const many = createAudit({ workspace: fakeWorkspace(), dataDir: tempDir('flaude-audit-'), labelOf: () => '', head: async () => 'b1' });
  const rows = ['x1', 'x2', 'x3'].map((id) => ({ ...check('review'), id }));
  await many.step(rows, 2);
  assert.deepEqual(rows.map((row) => many.stateOf(row.id)), ['run', 'run', '']);
});

test('審查 holds the folder: a check done and not yet looked over keeps another from starting there; not passed, it lets go', () => {
  const Checks = require('../lib/checks');
  const queue = [{ cwd: 'C:\\code\\duk', kind: 'speed' }];
  const row = (extra) => ({ id: 'c1', cwd: 'C:\\code\\duk', check: { kind: 'security' }, job: { state: 'review' }, ...extra });
  assert.equal(Checks.nextOf(queue, [row({ audited: false, auditState: 'run' })]), -1);
  assert.equal(Checks.nextOf(queue, [row({ audited: false, auditState: 'fail' })]), 0);
  assert.equal(Checks.nextOf(queue, [row({ audited: true })]), 0);
});

test('audit: a 寫文章 reviewer looks only at its own project\'s commits in the shared blog, and the blog moving on is no sign of more work', () => {
  const src = require('fs').readFileSync(require('path').join(__dirname, '..', 'lib', 'audit.js'), 'utf8');
  assert.match(src, /--grep=/);
  assert.match(src, /SHARED_KINDS\.includes\(row\.check\.kind\)/);
});
