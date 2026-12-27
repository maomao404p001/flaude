const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Checks = require('../lib/checks');
const Face = require('../public/checkface.js');
const { tempDir } = require('./fixtures/tmp');

const NOW = Date.UTC(2026, 11, 22, 12);
const DAY = 24 * 3600 * 1000;

/** A workspace that keeps what was started, each a check at work until told otherwise. */
function fakeWorkspace(rows = []) {
  const started = [];
  let all = rows;
  return {
    started,
    set: (next) => { all = next; },
    list: async () => ({ rows: all }),
    resumed: [],
    resumeCut(id) { this.resumed.push(id); return { ok: true }; },
    startKept: ({ cwd, title, meta, model }, input) => {
      const row = { id: `c-${started.length}`, kind: 'conv', cwd, name: title, check: meta.check, job: { state: 'run' }, mode: 'chat' };
      started.push({ cwd, title, meta, model, input });
      all = all.concat(row);
      return row.id;
    },
  };
}

function setup({ rows = [], limits = null, projects } = {}) {
  const dataDir = tempDir('flaude-checks-');
  const workspace = fakeWorkspace(rows);
  const list = projects || [{ cwd: 'C:\\code\\duk', name: 'duk', at: NOW - DAY }, { cwd: 'C:\\code\\revid', name: 'revid', at: NOW - 2 * DAY }, { cwd: 'C:\\code\\classroo', name: 'classroo', at: NOW - 3 * DAY }];
  const checks = Checks.createChecks({ workspace, projects: { list: async () => list }, dataDir, limits: () => limits, checkFolder: () => ({ ok: true }), now: () => NOW, isRepo: () => true, patrolDefault: false });
  return { checks, workspace, dataDir };
}

test('checks: ordered on projects, a few run at once, one per project, the rest wait their turn as work handed over', async (t) => {
  const { checks, workspace } = setup();
  t.after(() => checks.stop());
  const done = await checks.order({ cwds: ['C:\\code\\duk', 'C:\\code\\revid'], kinds: ['security', 'speed'] });
  assert.deepEqual(done, { ok: true, added: 4, queued: 2 });
  assert.deepEqual(workspace.started.map((one) => [one.cwd, one.meta.check.kind]), [['C:\\code\\duk', 'security'], ['C:\\code\\revid', 'security']], 'two at once, never two in one folder');
  assert.equal(workspace.started[0].input.job, true, 'each runs as a piece of work handed over');
  assert.equal(workspace.started[0].model, 'fable', 'on Fable first: its own share of the subscription');
  assert.match(workspace.started[0].input.text, /你負責想.*交給 scout.*交給 maker，一次只開一個/);
  assert.match(workspace.started[0].input.text, /^資安健檢/);
  assert.match(workspace.started[0].title, /^資安健檢：duk/);
  assert.deepEqual(await checks.order({ cwds: ['C:\\code\\duk'], kinds: ['security'] }), { ok: true, added: 0, queued: 2 }, 'not twice while it runs');
  // The first one is done and waits to be taken: its work is committed, the next one in that folder starts.
  const withFirst = async (patch) => workspace.set((await workspace.list()).rows.map((row) => (row.id === 'c-0' ? { ...row, ...patch } : row)));
  await withFirst({ job: { state: 'review', done: [{ ok: true }, { ok: false }] }, mode: 'idle' });
  await checks.tick();
  assert.deepEqual(workspace.started.slice(2).map((one) => [one.cwd, one.meta.check.kind]), [['C:\\code\\duk', 'speed']], 'beside one waiting to be taken');
  const seen = await checks.list();
  const duk = seen.projects.find((one) => one.name === 'duk');
  assert.equal(Face.underOf(duk), '資安 12/22 待收 1/2 ✓ · 體驗快 在跑 · 結構 — · 升級 — · README — · 官網 — · 打包 — · 行銷 — · 測試 — · 修理 — · 寫文章 — · 說明 —');
  assert.equal(Face.underOf(seen.projects.find((one) => one.name === 'revid')), '資安 在跑 · 體驗快 排隊中 · 結構 — · 升級 — · README — · 官網 — · 打包 — · 行銷 — · 測試 — · 修理 — · 寫文章 — · 說明 —');
  // One stopped to ask still holds its folder: the answer sets it working there again.
  await withFirst({ job: { state: 'wait' } });
  await checks.order({ cwds: ['C:\\code\\duk'], kinds: ['structure'] });
  assert.equal(workspace.started.length, 3, 'not beside one waiting for the person');
});

test('checks: nothing new starts while the 5-hour window is nearly spent; the queue outlives a restart', async (t) => {
  const { checks, workspace, dataDir } = setup({ limits: { windows: [{ name: 'five_hour', used: 93 }] } });
  t.after(() => checks.stop());
  await checks.order({ cwds: ['C:\\code\\duk'], kinds: ['structure'] });
  assert.equal(workspace.started.length, 0);
  assert.match((await checks.list()).hold, /5 小時額度用了 93%/);
  const again = Checks.createChecks({ workspace, projects: { list: async () => [] }, dataDir, limits: () => null, checkFolder: () => ({ ok: true }), now: () => NOW, isRepo: () => true, patrolDefault: false });
  t.after(() => again.stop());
  await again.tick();
  assert.deepEqual(workspace.started.map((one) => one.meta.check.kind), ['structure'], 'kept in the data folder, started once the window allows');
});

test('checks: a bad order is refused; a folder that is not there is said', async (t) => {
  const { checks } = setup();
  t.after(() => checks.stop());
  assert.match((await checks.order({ cwds: [], kinds: ['security'] })).error, /要選專案/);
  assert.match((await checks.order({ cwds: ['C:\\x'], kinds: ['hack'] })).error, /不對/);
  const dataDir = tempDir('flaude-checks-');
  const missing = Checks.createChecks({ workspace: fakeWorkspace(), projects: { list: async () => [] }, dataDir, limits: () => null, checkFolder: () => ({ ok: false, error: '找不到這個資料夾' }), now: () => NOW });
  t.after(() => missing.stop());
  assert.match((await missing.order({ cwds: ['C:\\nope'], kinds: ['security'] })).error, /找不到這個資料夾/);
});

test('checks: the list shows projects worked on lately, not the home folder or temp ones; an old one stays once checked', () => {
  const projects = [
    { cwd: 'C:\\Users\\jeffb', name: '~', at: NOW, home: true },
    { cwd: 'C:\\Users\\jeffb\\AppData\\Local\\Temp', name: 'Temp', at: NOW },
    { cwd: 'C:\\code\\new', name: 'new', at: NOW - DAY },
    { cwd: 'C:\\code\\old', name: 'old', at: NOW - 90 * DAY },
    { cwd: 'C:\\code\\oldchecked', name: 'oldchecked', at: NOW - 90 * DAY },
  ];
  const rows = [{ id: 'c-1', cwd: 'C:\\code\\oldchecked\\', check: { kind: 'speed', at: NOW - 80 * DAY }, receipt: { ok: 2, n: 2 } }];
  const shown = Checks.projectsOf(projects, rows, [], NOW).filter((one) => one.listed);
  assert.deepEqual(shown.map((one) => one.name), ['new', 'oldchecked']);
  assert.deepEqual(shown[1].checks.speed, { state: 'taken', id: 'c-1', at: NOW - 80 * DAY, since: 0, steps: 0, step: '', said: '', ok: 2, n: 2 });
  assert.deepEqual(Checks.projectsOf(projects, rows, [], NOW).map((one) => one.name), ['new', 'old', 'oldchecked'], 'the old one is there to be found by name');
});

test('check face: what is typed orders which checks, 全部 for every project shown', () => {
  assert.deepEqual(Face.readOrder('13'), { kinds: ['security', 'structure'], everyProject: false });
  assert.deepEqual(Face.readOrder('全部 體驗快'), { kinds: ['speed'], everyProject: true });
  assert.deepEqual(Face.readOrder('好'), { kinds: [], everyProject: false });
  assert.deepEqual(Face.readOrder('4'), { kinds: ['upgrade'], everyProject: false });
  assert.match(Checks.CHECKS.find((one) => one.kind === 'upgrade').sentence, /^升級健檢.*一次升一個/);
  assert.deepEqual(Face.readOrder('install 1'), { kinds: ['security'], everyProject: false }, '「all」 inside a word is not 全部');
});

test('checks: a project under the temp folder is a project; the temp folder itself and scratch folders are not', () => {
  const projects = [
    { cwd: 'C:\\Users\\j\\AppData\\Local\\Temp\\demo\\code\\shop', name: 'shop', at: NOW },
    { cwd: 'C:\\Users\\j\\AppData\\Roaming\\Claude\\scratch-workspaces\\a\\b', name: 'b', at: NOW },
  ];
  assert.deepEqual(Checks.projectsOf(projects, [], [], NOW).map((one) => one.name), ['shop']);
});

test('checks: a project once, not its deployed copies or a folder of projects; pinned ones first and listed however old', () => {
  const projects = [
    { cwd: 'C:\\code\\workhub\\clipay', name: 'clipay', at: NOW },
    { cwd: 'C:\\code\\cloudpipe\\projects\\plottr', name: 'plottr', at: NOW },
    { cwd: 'C:\\code', name: 'code', at: NOW },
    { cwd: 'C:\\code\\clipay', name: 'clipay', at: NOW - DAY },
    { cwd: 'c:\\code\\CLIPAY\\', name: 'CLIPAY', at: NOW - 2 * DAY },
    { cwd: 'C:\\code\\duckshot', name: 'duckshot', at: 0 },
  ];
  const isRepo = (cwd) => cwd !== 'C:\\code';
  const shown = Checks.projectsOf(projects, [], [], NOW, { pinned: ['C:\\code\\duckshot'], isRepo });
  assert.deepEqual(shown.map((one) => [one.name, one.listed, one.pinned]), [['duckshot', true, true], ['clipay', true, false]]);
});

test('checks: one order asking for the same check twice, or one folder spelled two ways, is one check', async (t) => {
  const dataDir = tempDir('flaude-checks-');
  const workspace = fakeWorkspace();
  // A path of the system the test runs on: which spellings are one folder is that system's.
  const duk = path.resolve('/code/duk');
  const checks = Checks.createChecks({ workspace, projects: { list: async () => [] }, dataDir, limits: () => null, now: () => NOW,
    checkFolder: (cwd) => ({ ok: true, value: path.resolve(cwd) }) });
  t.after(() => checks.stop());
  const done = await checks.order({ cwds: [duk, [path.dirname(duk), 'other', '..', 'duk', ''].join(path.sep)], kinds: ['security', 'security', 'speed'] });
  assert.deepEqual(done, { ok: true, added: 2, queued: 1 });
  assert.deepEqual(workspace.started.map((one) => [one.cwd, one.meta.check.kind]), [[duk, 'security']], 'one at a time in that folder');
});

test('checks: a pin is kept in the data folder, and taken back', async (t) => {
  const { checks, dataDir, workspace } = setup({ projects: [{ cwd: path.join(os.tmpdir()), name: 'tmp', at: 0 }] });
  t.after(() => checks.stop());
  assert.deepEqual(await checks.pin({ cwd: os.tmpdir(), on: true }), { ok: true, pinned: true });
  const again = Checks.createChecks({ workspace, projects: { list: async () => [{ cwd: os.tmpdir(), name: 'tmp', at: 0 }] }, dataDir, limits: () => null, checkFolder: () => ({ ok: true }), now: () => NOW, isRepo: () => true, patrolDefault: false });
  t.after(() => again.stop());
  assert.equal(JSON.parse(fs.readFileSync(path.join(dataDir, 'checks.json'), 'utf8')).pinned.length, 1);
  await again.pin({ cwd: os.tmpdir(), on: false });
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dataDir, 'checks.json'), 'utf8')).pinned, []);
});

test('checks: a pinned or queued project older than the ones Flaude lists is still on the list', async (t) => {
  const { checks } = setup({ limits: { windows: [{ name: 'five_hour', used: 95 }] }, projects: [{ cwd: 'C:\\code\\new', name: 'new', at: NOW }] });
  t.after(() => checks.stop());
  await checks.pin({ cwd: 'C:\\code\\duckshot', on: true });
  await checks.order({ cwds: ['C:\\code\\revid'], kinds: ['speed'] });
  const seen = (await checks.list()).projects.filter((one) => one.listed);
  assert.deepEqual(seen.map((one) => [one.name, one.pinned, one.queued]), [['duckshot', true, []], ['new', false, []], ['revid', false, ['speed']]]);
});

test('checks: a check started in a real workspace begins on its model, then is handed over as work', async () => {
  const { createWorkspace } = require('../lib/workspace');
  const { createStore } = require('../lib/store');
  const { createOthers } = require('../lib/others');
  const top = tempDir('flaude-checks-ws-');
  const procs = [];
  const spawnClaude = (opts) => { const proc = { opts, sent: [], send(text) { proc.sent.push(text); }, interrupt() {}, close() {} }; procs.push(proc); return proc; };
  const ws = createWorkspace({ store: createStore(path.join(top, 'data')), emit: () => {}, others: createOthers({ emit: () => {} }), spawnClaude, relayAt: 250000,
    homeDir: top, chatDir: path.join(top, 'chat'), saveBaton: () => 'b.md', sessions: { list: async () => [], load: async () => null }, keepImage: () => 'i', saveDelayMs: 0 });
  const id = ws.startKept({ cwd: top, title: '資安健檢：x', meta: { check: { kind: 'security', at: 1 } }, model: 'fable' }, { text: '資安健檢：做', job: true });
  assert.equal(procs[0].opts.model, 'fable');
  const row = (await ws.list()).rows.find((one) => one.id === id);
  assert.deepEqual([row.check, row.job && row.job.state], [{ kind: 'security', at: 1 }, 'run']);
  const proc = procs[procs.length - 1];
  proc.opts.onRow({ type: 'system', subtype: 'init', session_id: '48bcb928-9f44-47f3-86ff-1b0362261c69' });
  for (const n of [1, 2]) proc.opts.onRow({ type: 'assistant', message: { id: `m${n}`, content: [{ type: 'tool_use', id: `t${n}`, name: 'Read', input: { file_path: `C:\\x\\f${n}.js` } }], usage: { input_tokens: 10 } } });
  const stepped = (await ws.list()).rows.find((one) => one.id === id).job;
  assert.equal(stepped.steps, 2, 'each step counted for the bar');
  assert.match(stepped.step, /^Read .*f2\.js/);
  ws.shutdown();
});

test('checks: 全幹 is every check on every project; the bars fill with the time at work and are full when done', () => {
  const every = ['security', 'speed', 'structure', 'upgrade', 'readme', 'site', 'pack', 'copy', 'tests', 'fix', 'post', 'guide'];
  for (const said of ['全幹', '全搞', ' 全幹 ', '全部']) assert.deepEqual(Face.readOrder(said), { kinds: every, everyProject: true }, said);
  assert.deepEqual(Face.readOrder('全幹 一下').kinds, [], 'only the word itself');
  for (const said of ['全部取消', 'all abc']) assert.deepEqual(Face.readOrder(said).kinds, [], `${said}: names no check, orders nothing`);
  assert.deepEqual(Face.readOrder('全部 0').kinds, ['fix'], '0 is 修理');
  assert.equal(Face.barOf({ queued: ['security'], checks: { security: { state: 'wait', since: NOW } } }, 'security', NOW).tone, 'wait', 'one waiting for the person shows, not the queue');
  assert.equal(Face.totalOf([{ queued: [], checks: { security: { state: 'ended' } } }], NOW).done, 0, 'stopped is not done');
  const MIN = 60000;
  const project = { queued: ['upgrade'], checks: {
    security: { state: 'run', since: NOW - 10 * MIN, steps: 10 }, speed: { state: 'review', ok: 2, n: 3 }, structure: { state: 'wait', since: NOW - 60 * MIN, steps: 40 }, upgrade: null } };
  const bars = every.slice(0, 4).map((kind) => Face.barOf(project, kind, NOW));
  assert.deepEqual(bars.map((bar) => [bar.tone, bar.label]), [['run', '10 步 · 10 分'], ['done', '2/3 ✓'], ['wait', '等你'], ['queued', '']]);
  assert.ok(bars[0].pct > 5 && bars[0].pct < 90, 'climbing, not full');
  assert.ok(Face.barOf(project, 'structure', NOW).pct > bars[0].pct, 'more steps, further along');
  assert.equal(bars[1].pct, 100);
  assert.deepEqual(Face.totalOf([project, { queued: [], checks: {} }], NOW), { total: 4, done: 1, stopped: 0, run: 1, wait: 1, queued: 1, pct: Math.round((bars[0].pct + 100 + bars[2].pct) / 4) });
});

test('checks: one waiting for the person is not ordered again by 全幹', async (t) => {
  const waiting = { id: 'w', kind: 'conv', cwd: 'C:\\code\\duk', check: { kind: 'security', at: 1 }, job: { state: 'wait' }, mode: 'idle' };
  const { checks } = setup({ rows: [waiting] });
  t.after(() => checks.stop());
  const done = await checks.order({ cwds: ['C:\\code\\duk'], kinds: ['security', 'speed'] });
  assert.equal(done.added, 1, 'only 體驗快');
});

test('checks: the 官網 and 打包 checks run one at a time over all projects; the others one per project', () => {
  const rows = [{ cwd: 'C:\\code\\a', check: { kind: 'site' }, job: { state: 'run' } }];
  assert.equal(Checks.nextOf([{ cwd: 'C:\\code\\b', kind: 'site' }, { cwd: 'C:\\code\\c', kind: 'pack' }], rows), 1, 'the site repo is shared: the second site check waits');
  assert.equal(Checks.nextOf([{ cwd: 'C:\\code\\b', kind: 'readme' }], rows), 0);
  assert.match(Checks.CHECKS.find((one) => one.kind === 'site').sentence, /jeffrey0117\.github\.io.*不要 push/);
  assert.equal(Checks.firstParagraph('# T\n\n[![b](x)](y)\n\n![pic](p.png)\n\nA tool that does\nthings.\n\n## More'), 'A tool that does things.');
});

test('checks: a 官網 check holds the introduction site too, and one waiting for the person still holds it', () => {
  const site = [{ cwd: 'C:\\code\\a', check: { kind: 'site' }, job: { state: 'wait' } }];
  assert.equal(Checks.nextOf([{ cwd: 'C:\\code\\b', kind: 'site' }], site), -1, 'waiting, not done with the site');
  assert.equal(Checks.nextOf([{ cwd: Checks.SITE_DIR, kind: 'structure' }, { cwd: 'C:\\code\\c', kind: 'speed' }], site), 1, 'the site repo itself waits');
  assert.equal(Checks.firstParagraph('<'.repeat(200000)), '', 'a long run of < is read quickly');
});

test('checks: the 總報告 says how far, what waits for the person, and each project\'s results', () => {
  const projects = [
    { name: 'duk', queued: ['speed'], checks: { security: { state: 'review', at: NOW, ok: 3, n: 3, said: '修了兩個洞\n都有測試' }, structure: { state: 'wait', since: NOW } } },
    { name: 'revid', queued: [], checks: { upgrade: { state: 'run', since: NOW, steps: 5 } } },
  ];
  const text = Face.reportOf(projects, NOW);
  assert.match(text, /完成 \*\*1\/4\*\* · 在跑 1 · 排隊 1 · \*\*等你 1\*\*/);
  assert.match(text, /### 等你回答\n\n- \*\*duk\*\* 結構/);
  assert.match(text, /#### duk\n\n- \*\*資安\*\* .*3\/3 ✓：修了兩個洞 都有測試/);
  assert.doesNotMatch(text, /#### revid/, 'nothing done there yet');
  assert.match(Face.reportOf([], NOW), /還沒有排任何健檢/);
  const again = Face.reportOf([{ name: 'x', queued: ['security'], checks: { security: { state: 'taken', ok: 1, n: 1, said: '舊的' }, speed: { state: 'ended', said: '停了' } } }], NOW);
  assert.doesNotMatch(again, /舊的|停了/, 'ordered again, or stopped: no result to show');
});

test('checks: one done lets its project go on to the next; one a restart cut off is said again, once', async (t) => {
  const rows = [
    { id: 'done', kind: 'conv', cwd: 'C:\\code\\duk', check: { kind: 'security', at: 1 }, job: { state: 'review' }, mode: 'idle' },
    { id: 'cut', kind: 'conv', cwd: 'C:\\code\\revid', check: { kind: 'security', at: 1 }, job: { state: 'run' }, mode: 'idle', lost: '資安健檢：…' },
  ];
  const { checks, workspace } = setup({ rows });
  t.after(() => checks.stop());
  await checks.order({ cwds: ['C:\\code\\duk'], kinds: ['speed'] });
  assert.deepEqual(workspace.started.map((one) => [one.cwd, one.meta.check.kind]), [['C:\\code\\duk', 'speed']], 'duk goes on while its 資安 waits to be taken');
  await checks.tick();
  assert.deepEqual(workspace.resumed, ['cut']);
});

test('checks: one at work with nothing going on for 10 minutes (its claude ended before it began) is said again; a fresh one is not', async (t) => {
  const old = NOW - Checks.STALL_MS - 1;
  const at = (id, more) => ({ id, kind: 'conv', cwd: `C:\\code\\${id}`, check: { kind: 'security', at: 1 }, job: { state: 'run', since: old }, mode: 'idle', at: old, ...more });
  const rows = [at('dead'), at('fresh', { at: NOW - 1000 }), at('next', { queued: 1 }), at('agents', { tasks: 2 }), at('busy', { mode: 'chat' })];
  const { checks, workspace } = setup({ rows });
  t.after(() => checks.stop());
  await checks.tick();
  assert.deepEqual(workspace.resumed, ['dead']);
});

test('checks: 巡邏 orders 修理 by itself on each project listed, once a day, only while nothing waits; off, it does not', async (t) => {
  let clock = NOW;
  const dataDir = tempDir('flaude-checks-');
  const workspace = fakeWorkspace();
  const list = [{ cwd: 'C:\\code\\duk', name: 'duk', at: NOW - DAY }, { cwd: 'C:\\code\\old', name: 'old', at: NOW - 400 * DAY }];
  const checks = Checks.createChecks({ workspace, projects: { list: async () => list }, dataDir, limits: () => ({ windows: [{ name: 'five_hour', used: 95 }] }),
    checkFolder: () => ({ ok: true }), now: () => clock, isRepo: () => true });
  t.after(() => checks.stop());
  assert.equal((await checks.list()).patrol, true, 'on unless turned off');
  assert.equal(await checks.patrolNow(), 1, 'only the project listed (worked on this month)');
  assert.equal((await checks.list()).queued, 1);
  clock += 11 * 60 * 1000;
  assert.equal(await checks.patrolNow(), 0, 'one waits already: nothing more');
  await checks.cancel({ cwd: 'C:\\code\\duk' });
  await checks.setPatrol({ on: false });
  assert.equal(await checks.patrolNow(), 0, 'off');
  const again = Checks.createChecks({ workspace, projects: { list: async () => list }, dataDir, limits: () => null, checkFolder: () => ({ ok: true }), now: () => clock, isRepo: () => true });
  t.after(() => again.stop());
  assert.equal((await again.list()).patrol, false, 'off is kept');
});

test('checks: 巡邏 cancelled is not ordered again that day; the person\'s own order goes before what 巡邏 ordered', async (t) => {
  let clock = NOW;
  const workspace = fakeWorkspace();
  const list = [{ cwd: 'C:\\code\\duk', name: 'duk', at: NOW - DAY }, { cwd: 'C:\\code\\revid', name: 'revid', at: NOW - DAY }];
  const checks = Checks.createChecks({ workspace, projects: { list: async () => list }, dataDir: tempDir('flaude-checks-'), limits: () => ({ windows: [{ name: 'five_hour', used: 95 }] }),
    checkFolder: () => ({ ok: true }), now: () => clock, isRepo: () => true });
  t.after(() => checks.stop());
  assert.equal(await checks.patrolNow(), 2);
  await checks.order({ cwds: ['C:\\code\\duk'], kinds: ['security'] });
  const seen = await checks.list();
  assert.deepEqual(seen.projects.find((one) => one.name === 'duk').queued, ['security', 'fix'], 'the person\'s order first');
  await checks.cancel({ cwd: 'C:\\code\\duk' });
  await checks.cancel({ cwd: 'C:\\code\\revid' });
  clock += 11 * 60 * 1000;
  assert.equal(await checks.patrolNow(), 0, 'cancelled: not again that day');
  clock += DAY;
  assert.equal(await checks.patrolNow(), 2, 'a day on: again');
});

test('checks card: bold labels, an empty line, 給 Jeff said earlier, and ways of saying nothing to do', () => {
  const bold = '前面提到要給 Jeff 看。\n\n**給 Jeff**\n- **改了什麼**：補了洞\n- **感覺得到**：\n- **要你做**：貼 SQL\n\n（之後給 Jeff 再確認）';
  assert.deepEqual(Face.cardOf(bold), { what: '補了洞', feel: '', todo: '貼 SQL' });
  for (const nothing of ['不用', '不用，已自動套用', '無需', '沒有要做的']) assert.equal(Face.owesTodo({ todo: nothing }), false, nothing);
  assert.equal(Face.owesTodo({ todo: '到 Supabase 貼 SQL' }), true);
});

test('checks: one at 等你 that asks nothing is told to go on by itself, a few times at most; one that asks waits for the person', async (t) => {
  let clock = NOW;
  const said = [];
  const answers = { a: '已經改好並 commit。部署後幾天看一下收入，有變少就 revert。', b: '要我現在 push 並部署，趕在 05:00 之前補洞嗎？' };
  let rows = [{ id: 'a', kind: 'conv', cwd: 'C:\\code\\allbox', check: { kind: 'speed', at: 1 }, job: { state: 'wait' }, mode: 'idle', at: NOW },
    { id: 'b', kind: 'conv', cwd: 'C:\\code\\clipay', check: { kind: 'security', at: 1 }, job: { state: 'wait' }, mode: 'idle', at: NOW }];
  const workspace = { list: async () => ({ rows }), resumeCut: () => ({ ok: true }), row: (id) => ({ answer: answers[id] }),
    send: async (id, input) => { said.push([id, input.text]); return { ok: true }; }, startKept: () => 'x' };
  const checks = Checks.createChecks({ workspace, projects: { list: async () => [] }, dataDir: tempDir('flaude-checks-'), limits: () => null,
    checkFolder: () => ({ ok: true }), now: () => clock, isRepo: () => true, patrolDefault: false });
  t.after(() => checks.stop());
  await checks.tick();
  assert.deepEqual(said, [], 'not at once: it may be answered first');
  clock += 2 * 60 * 1000;
  await checks.tick();
  assert.deepEqual(said.map(([id]) => id), ['a'], 'the one that asks waits for the person');
  assert.equal(said[0][1], Checks.NUDGE);
  await checks.tick();
  assert.equal(said.length, 1, 'once for the same stop');
  for (const at of [NOW + 1, NOW + 2, NOW + 3]) { rows = rows.map((row) => (row.id === 'a' ? { ...row, at } : row)); await checks.tick(); }
  assert.equal(said.length, 2, 'a few times at most');
  assert.equal(Checks.asksPerson('…\n\n**要不要我先跑一次？**'), true);
  assert.equal(Checks.asksPerson('收到'), false);
});

test('checks: 狂燒 starts each check with ultracode and the most effort, 寫文章 commits in the blog, and an order asked to go first goes first', async (t) => {
  const started = [];
  const workspace = { list: async () => ({ rows: [] }), resumeCut: () => ({ ok: true }), send: async () => ({ ok: true }),
    startKept: (how, input) => { started.push([how, input]); return 'x'; } };
  const checks = Checks.createChecks({ workspace, projects: { list: async () => [] }, dataDir: tempDir('flaude-checks-'), limits: () => ({ windows: [{ name: 'five_hour', used: 95 }] }),
    checkFolder: () => ({ ok: true }), now: () => NOW, isRepo: () => true, patrolDefault: false, head: async () => 'abc' });
  t.after(() => checks.stop());
  await checks.order({ cwds: ['C:\\code\\duk'], kinds: ['security'] });
  await checks.order({ cwds: ['C:\\code\\one'], kinds: ['post'], front: true });
  assert.deepEqual((await checks.list()).projects.map((one) => [one.name, one.queued]).filter(([, q]) => q.length)[0], ['one', ['post']], 'asked to go first');
  assert.equal(checks.effortFor('C:\\code\\one'), '', 'not on: as it was');
  assert.deepEqual(await checks.setBurn({ on: true }), { ok: true, burn: true });
  assert.equal((await checks.list()).burn, true);
});

test('checks: a check started while 狂燒 is on gets ultracode and max effort; 寫文章 records the blog as where it commits', async (t) => {
  const started = [];
  let clock = NOW;
  const workspace = { list: async () => ({ rows: [] }), resumeCut: () => ({ ok: true }), send: async () => ({ ok: true }),
    startKept: (how, input) => { started.push([how, input]); return 'x'; } };
  const checks = Checks.createChecks({ workspace, projects: { list: async () => [] }, dataDir: tempDir('flaude-checks-'), limits: () => null,
    checkFolder: () => ({ ok: true }), now: () => clock, isRepo: () => true, patrolDefault: false, head: async () => 'abc' });
  t.after(() => checks.stop());
  await checks.setBurn({ on: true });
  await checks.order({ cwds: ['C:\\code\\one'], kinds: ['post'] });
  assert.equal(started.length, 1);
  assert.ok(started[0][1].text.startsWith(Checks.BURN));
  assert.equal(started[0][0].meta.check.dir, Checks.BLOG_DIR);
  assert.equal(checks.effortFor('C:\\code\\one'), 'max');
  assert.equal(checks.effortFor('C:\\code\\other'), '');
  await checks.setBurn({ on: false });
  assert.equal(checks.effortFor('C:\\code\\one'), '', 'off: from then on');
});

test('checks: 寫文章 runs in a lane of its own, beside six checks at work and on a project with a check at work, a few at once', async (t) => {
  const started = [];
  const busy = ['a', 'b', 'c', 'd', 'e', 'f'].map((id) => ({ id, kind: 'conv', cwd: `C:\\code\\${id}`, check: { kind: 'security', at: 1 }, job: { state: 'run' }, mode: 'busy', at: NOW }));
  const workspace = { list: async () => ({ rows: busy.concat(started.map(([how], i) => ({ id: `p${i}`, kind: 'conv', cwd: how.cwd, check: how.meta.check, job: { state: 'run' }, mode: 'busy', at: NOW }))) }),
    resumeCut: () => ({ ok: true }), send: async () => ({ ok: true }), startKept: (how) => { started.push([how]); return 'x'; } };
  const checks = Checks.createChecks({ workspace, projects: { list: async () => [] }, dataDir: tempDir('flaude-checks-'), limits: () => null,
    checkFolder: () => ({ ok: true }), now: () => NOW, isRepo: () => true, patrolDefault: false, head: async () => 'abc' });
  t.after(() => checks.stop());
  await checks.order({ cwds: ['C:\\code\\a', 'C:\\code\\b', 'C:\\code\\c', 'C:\\code\\d', 'C:\\code\\e', 'C:\\code\\f'], kinds: ['post', 'speed'] });
  for (let i = 0; i < 8; i += 1) await checks.tick();
  assert.equal(started.length, Checks.POST_MAX);
  assert.ok(started.every(([how]) => how.meta.check.kind === 'post'));
});

test('checks: the week\'s share nearly spent, nothing more starts: what is left is the person\'s own', () => {
  assert.match(Checks.holdOf([], { windows: [{ name: 'seven_day', used: 96 }] }), /本週額度用了 96%/);
  assert.equal(Checks.holdOf([], { windows: [{ name: 'seven_day', used: 85 }] }), '');
});

test('checks: one at work that stood still with nothing cut to say again is told to go on, and again only after it stands still once more', async (t) => {
  let clock = NOW;
  const said = [];
  const rows = [{ id: 'a', kind: 'conv', cwd: 'C:\\code\\allbox', check: { kind: 'speed', at: 1 }, job: { state: 'run', since: NOW }, mode: 'idle', at: NOW }];
  const workspace = { list: async () => ({ rows }), resumeCut: async () => ({ error: '沒有被打斷的話' }), send: async (id, input) => { said.push([id, input.text]); return { ok: true }; }, startKept: () => 'x' };
  const checks = Checks.createChecks({ workspace, projects: { list: async () => [] }, dataDir: tempDir('flaude-checks-'), limits: () => null,
    checkFolder: () => ({ ok: true }), now: () => clock, isRepo: () => true, patrolDefault: false });
  t.after(() => checks.stop());
  clock += Checks.STALL_MS + 1000;
  await checks.tick();
  await new Promise((done) => setTimeout(done, 10));
  assert.deepEqual(said.map(([id]) => id), ['a']);
  assert.match(said[0][1], /^繼續做完這個健檢/);
  await checks.tick();
  await new Promise((done) => setTimeout(done, 10));
  assert.equal(said.length, 1, 'not again at once');
  clock += Checks.STALL_MS + 1000;
  await checks.tick();
  await new Promise((done) => setTimeout(done, 10));
  assert.equal(said.length, 2, 'again once it stood still once more');
});
