const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { claudeArgs, knowsAgentsFile } = require('../lib/claude');
const { HANDS_FILE, HANDS_ENV } = require('../lib/hands');
const { createAccounts } = require('../lib/accounts');
const { createWorkspace } = require('../lib/workspace');
const { createStore } = require('../lib/store');
const Checks = require('../lib/checks');
const { sentenceOf } = require('../lib/audit');
const { tempDir } = require('./fixtures/tmp');

const ID = '11111111-2222-4333-8444-555555555555';
const NOW = new Date(2026, 11, 26, 12).getTime();
const WEEKLY = "You've hit your weekly limit · resets Dec 29, 7pm (Asia/Taipei)";

function twoAccounts() {
  const dataDir = tempDir('flaude-hands-');
  fs.writeFileSync(path.join(dataDir, 'accounts.json'), JSON.stringify({ auto: true, prefer: 'main',
    list: [{ id: 'main', loggedIn: true, email: 'one@x.com' }, { id: 'a-00000001', loggedIn: true, email: 'two@x.com' }] }));
  return createAccounts({ dataDir, mainDir: path.join(dataDir, 'claude'), mainJson: path.join(dataDir, 'claude.json'), now: () => NOW, status: async () => null, login: () => false });
}

test('hands: a check is given a cheap finder and a middle maker, and any other agent of its own is not the best model either', () => {
  const hands = JSON.parse(fs.readFileSync(HANDS_FILE, 'utf8'));
  assert.deepEqual([hands.scout.model, hands.maker.model], ['haiku', 'sonnet']);
  assert.equal(hands.scout.tools.some((tool) => /Edit|Write|Agent|Act|Keep/.test(tool)), false, 'the finder changes nothing');
  assert.deepEqual(HANDS_ENV, { CLAUDE_CODE_SUBAGENT_MODEL: 'sonnet' });
  assert.deepEqual(claudeArgs({ sessionId: ID, agents: 'C:\\x\\hands.json' }).slice(-4), ['--agents', 'C:\\x\\hands.json', '--session-id', ID]);
  assert.equal(claudeArgs({ sessionId: ID }).includes('--agents'), false);
  assert.equal(knowsAgentsFile('  --agents <json-or-file>               JSON'), true);
  assert.equal(knowsAgentsFile('  --agents <json>   JSON'), false, 'one that takes only JSON is not given a path');
});

test('hands: the check, 狂燒 and the reviewer are told who does what', () => {
  for (const { sentence } of Checks.CHECKS) assert.match(sentence, /scout.*maker/s);
  assert.match(Checks.BURN, /scout/);
  assert.match(sentenceOf({ label: '資安', report: '', dir: 'C:\\x', base: 'abc' }), /scout/);
});

test('accounts: a conversation that stays does not go to the next account when the chosen one is spent; the others do', () => {
  const accounts = twoAccounts();
  let stays = true;
  const mine = accounts.staying(() => stays);
  const got = mine.spend('main', WEEKLY);
  assert.equal(got.to, undefined);
  assert.match(got.stuck, /帳號 1（one）的額度用完了（12\/29 19:00 恢復）。健檢不換帳號/);
  assert.deepEqual([mine.current(), accounts.current()], ['main', 'a-00000001']);
  assert.match(accounts.restOf(accounts.chosen()), /12\/29 19:00 恢復/);
  stays = false;
  assert.equal(mine.current(), 'a-00000001', 'the person\'s own goes on with the next');
  accounts.use('a-00000001');
  assert.deepEqual([accounts.chosen(), accounts.restOf('a-00000001')], ['a-00000001', '']);
  accounts.close();
});

test('hands: only checks and reviewers are started with hands and stay on the chosen account', async () => {
  const accounts = twoAccounts();
  accounts.spend('main', WEEKLY);
  const dir = tempDir('flaude-hands-ws-');
  const starts = [];
  const make = () => createWorkspace({ store: createStore(dir), emit: () => {}, homeDir: dir, sessions: { list: async () => [], load: async () => null }, chatDir: dir, relayAt: 0, accounts, saveBaton: () => {},
    others: { names: () => [], ask: () => {}, clear: () => {}, snapshot: () => [] },
    spawnClaude: (how) => { starts.push(how); return { send: () => {}, close: () => {}, interrupt: () => {}, control: () => 'x', respond: () => {}, refuse: () => {} }; } });
  const ws = make();
  ws.startKept({ cwd: dir, title: 'a', meta: { check: { kind: 'fix', at: 1 } }, model: 'fable' }, { text: 'x', job: true });
  ws.startKept({ cwd: dir, title: 'b', meta: { audit: { of: 'z' } } }, { text: 'x', job: true });
  ws.startKept({ cwd: dir, title: 'c' }, { text: 'x' });
  assert.deepEqual(starts.map((how) => [how.hands, how.account]), [[true, 'main'], [true, 'main'], [false, 'a-00000001']]);
  // The limit met in a check: the list says so and no other account is tried; going on clears it.
  starts[0].onRow({ type: 'system', subtype: 'init', session_id: ID, model: 'claude-fable-5-2' });
  starts[0].onRow({ type: 'result', is_error: true, result: WEEKLY });
  const rowOf = async (from = ws) => (await from.list()).rows.find((row) => row.check);
  const stopped = await rowOf();
  assert.deepEqual([stopped.spent, stopped.job.state, starts.length], [true, 'wait', 3]);
  ws.shutdown();
  const again = make();
  assert.equal((await rowOf(again)).spent, true, 'also after a restart');
  await again.send(stopped.id, { text: '繼續' });
  assert.equal(Boolean((await rowOf(again)).spent), false);
  again.shutdown();
  accounts.close();
});

test('checks: while the account is spent nothing starts, and one cut off is not said again until it is back', async (t) => {
  let limits = { windows: [], rest: '帳號 1 的額度用完了' };
  const resumed = [];
  const started = [];
  const rows = [{ id: 'cut', kind: 'conv', cwd: 'C:\\code\\duk', lost: true, check: { kind: 'fix', at: 1 }, job: { state: 'run', since: NOW }, mode: 'idle', at: NOW }];
  const checks = Checks.createChecks({ workspace: { list: async () => ({ rows }), resumeCut: (id) => { resumed.push(id); return { ok: true }; }, startKept: (how) => { started.push(how); return 'x'; } },
    projects: { list: async () => [] }, dataDir: tempDir('flaude-hands-ch-'), limits: () => limits, checkFolder: () => ({ ok: true }), now: () => NOW, isRepo: () => true, patrolDefault: false });
  t.after(() => checks.stop());
  await checks.order({ cwds: ['C:\\code\\one'], kinds: ['speed'] });
  assert.deepEqual([resumed, started.length], [[], 0]);
  assert.match((await checks.list()).hold, /帳號 1/);
  limits = { windows: [{ name: 'five_hour', used: 100, out: true }] };
  await checks.tick();
  assert.deepEqual(resumed, []);
  limits = { windows: [{ name: 'five_hour', used: 95 }] };
  await checks.tick();
  assert.deepEqual(resumed, ['cut'], 'begun already: it may finish on what is left');
});

test('checks: a check and a reviewer stopped by the spent account go on when it is back; until then no verdict is read and nothing is sent', async (t) => {
  let limits = { windows: [], rest: '帳號 1 的額度用完了' };
  const said = [];
  const dataDir = tempDir('flaude-hands-sp-');
  fs.writeFileSync(path.join(dataDir, 'audit.json'), JSON.stringify({ c: { state: 'run', round: 1, reviewer: 'rv', head: 'b1' }, d: { state: 'run', round: 1, reviewer: 'rv2', head: 'b1' }, e: { state: 'run', round: 1, reviewer: 'rv3', head: 'b1' } }));
  const row = (id, more) => ({ id, kind: 'conv', cwd: `C:\\code\\${id}`, mode: 'idle', at: NOW - 3600000, ...more });
  const rows = [row('e', { check: { kind: 'fix', at: 1, base: 'b0' }, job: { state: 'review' } }), row('rv3', { audit: { of: 'e' }, job: { state: 'review' } }), row('stopped', { check: { kind: 'fix', at: 1 }, job: { state: 'wait' }, spent: true }),
    row('c', { check: { kind: 'fix', at: 1, base: 'b0' }, job: { state: 'review' } }), row('rv', { audit: { of: 'c' }, job: { state: 'wait' }, spent: true }),
    row('d', { check: { kind: 'fix', at: 1, base: 'b0' }, job: { state: 'review' } }), row('rv2', { audit: { of: 'd' }, job: { state: 'review' } })];
  const workspace = { list: async () => ({ rows }), resumeCut: () => ({ ok: true }), jobAct: async () => ({ ok: true }), startKept: () => 'x',
    row: (id) => ({ answer: id === 'rv2' ? '審查：不過\n- a.js 壞了' : id === 'rv3' ? '審查：過' : '' }), send: async (id, input) => { said.push([id, input.text]); return { ok: true }; } };
  const checks = Checks.createChecks({ workspace, projects: { list: async () => [] }, dataDir, limits: () => limits, checkFolder: () => ({ ok: true }),
    now: () => NOW, isRepo: () => true, patrolDefault: false, head: async () => 'b1' });
  t.after(() => checks.stop());
  await checks.tick();
  assert.deepEqual(said, []);
  const standing = (id) => JSON.parse(fs.readFileSync(path.join(dataDir, 'audit.json'), 'utf8'))[id].state;
  assert.deepEqual([standing('e'), standing('d')], ['ok', 'run'], 'a pass is read all the same');
  limits = { windows: [] };
  await checks.tick();
  assert.deepEqual(said.map(([id]) => id).sort(), ['d', 'rv', 'stopped']);
  assert.match(said.find(([id]) => id === 'rv')[1], /繼續審查/);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dataDir, 'audit.json'), 'utf8')).c.state, 'run', 'not called failed for want of a verdict');
});

test('checks: when the account is back no more go on at once than may run, and nothing new starts beside them on that look', async (t) => {
  const said = [];
  const started = [];
  const rows = Array.from({ length: 8 }, (_, i) => ({ id: `s${i}`, kind: 'conv', cwd: `C:\\code\\s${i}`, mode: 'idle', at: NOW, check: { kind: 'fix', at: 1 }, job: { state: 'wait' }, spent: true }));
  const checks = Checks.createChecks({ workspace: { list: async () => ({ rows }), resumeCut: () => ({ ok: true }), send: async (id) => { said.push(id); return { ok: true }; }, startKept: (how) => { started.push(how); return 'x'; } },
    projects: { list: async () => [] }, dataDir: tempDir('flaude-hands-many-'), limits: () => null, checkFolder: () => ({ ok: true }), now: () => NOW, isRepo: () => true, patrolDefault: false });
  t.after(() => checks.stop());
  await checks.order({ cwds: ['C:\\code\\new'], kinds: ['speed'] });
  assert.deepEqual([said.length, started.length], [Checks.MAX_RUNNING, 0]);
});
