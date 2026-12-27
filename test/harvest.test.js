/**
 * 全收: the reports done are taken, then each of their projects is pushed one after another; one still at work waits.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { createHarvest, planOf, pushOne, noteOf } = require('../lib/harvest');
const Face = require('../public/checkface.js');
const { tempDir } = require('./fixtures/tmp');

// A rebase writes commits too, and git refuses to where nobody's name is set (a CI runner).
Object.assign(process.env, { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' });

const pick = ({ state, note }) => ({ state, note });

const row = (id, cwd, kind, state) => ({ id, cwd, check: { kind, at: 1 }, job: { state } });

test('全收 plan: the reports done, their folders once each; a folder with a check at work or asking is not pushed', () => {
  const rows = [row('a', 'C:\\code\\duk', 'security', 'review'), row('b', 'C:\\code\\duk\\', 'speed', 'review'),
    row('c', 'C:\\code\\clipay', 'security', 'review'), row('d', 'C:\\code\\clipay', 'speed', 'wait'),
    row('e', 'C:\\code\\revid', 'site', 'review'), row('f', 'C:\\code\\x', 'security', 'taken'), { id: 'g', cwd: 'C:\\code\\y', job: { state: 'review' } }];
  const { reports, targets } = planOf(rows, 'C:\\site');
  assert.deepEqual(reports.map((one) => one.id), ['a', 'b', 'c', 'e']);
  assert.deepEqual(targets.map((one) => [one.name, one.busy]), [['duk', false], ['clipay', true], ['revid', false], ['site', false]],
    'a 官網 check is pushed in the site\'s repo too');
});

test('全收 run: on from then; each report whose project is free is taken and the project pushed, with its commits as lines; a busy project waits, its report too', async () => {
  const taken = [];
  const rows = [row('a', 'C:\\code\\duk', 'security', 'review'), row('b', 'C:\\code\\bad', 'speed', 'review'), row('c', 'C:\\code\\busy', 'speed', 'review'), row('d', 'C:\\code\\busy', 'pack', 'run')];
  const pushed = [];
  const harvest = createHarvest({ workspace: { jobAct: async (id, act) => { taken.push([id, act]); const at = rows.findIndex((one) => one.id === id); rows[at] = { ...rows[at], job: null }; return { ok: true }; } }, rowsNow: async () => rows, labelOf: () => '資安',
    push: async (cwd) => { pushed.push(cwd); if (cwd.endsWith('bad')) throw new Error('rejected\nhint: pull first');
      return { state: 'ok', note: '推了 2 個 commit', url: 'https://github.com/me/duk/compare/a...b', commits: [{ sha: 'a1', subject: 'fix: 一' }, { sha: 'a2', subject: 'test: 二' }] }; }, now: () => 5 });
  assert.deepEqual(await harvest.preview(), { ids: ['a', 'b', 'c'], take: 3, push: ['duk', 'bad'], wait: ['busy'] });
  assert.deepEqual(await harvest.run(), { ok: true, watch: true });
  await harvest.settled();
  assert.deepEqual(taken, [['a', 'take'], ['b', 'take']], 'the report of a project still at work waits with it');
  assert.deepEqual(pushed, ['C:\\code\\duk', 'C:\\code\\bad']);
  const st = harvest.state();
  assert.equal(st.watch, true);
  assert.deepEqual(st.items.map((one) => [one.name, one.state]), [['duk', 'ok'], ['bad', 'fail']]);
  assert.deepEqual(st.total, { projects: 1, commits: 2 });
  assert.deepEqual(st.feed.map((one) => [one.kind, one.name, one.text]), [['start', '', '全收開著：做完、審過的專案，一個一個推上去'],
    ['card', 'duk', '資安健檢'], ['card', 'bad', '資安健檢'], ['push', 'duk', '推送中'], ['push', 'bad', '推送中'],
    ['commit', 'duk', 'fix: 一'], ['commit', 'duk', 'test: 二'], ['done', 'duk', '推了 2 個 commit'], ['fail', 'bad', 'rejected']]);
  assert.equal(st.feed.find((one) => one.kind === 'done').url, 'https://github.com/me/duk/compare/a...b');
  assert.deepEqual(st.feed.map((one) => one.n), [1, 2, 3, 4, 5, 6, 7, 8, 9], 'numbered, for the screen to play only what is new');
  // The check in busy is done and passed: the next look takes it and pushes busy, by itself.
  rows[3] = row('d', 'C:\\code\\busy', 'pack', 'taken');
  await harvest.round(false);
  assert.deepEqual(taken.slice(-1), [['c', 'take']]);
  assert.equal(pushed.slice(-1)[0], 'C:\\code\\busy');
  assert.equal(pushed.filter((one) => one.endsWith('bad')).length, 1, 'a refusal is not tried again by itself');
  harvest.stopWatch();
  assert.equal(harvest.state().watch, false);
  assert.equal(harvest.state().feed.slice(-1)[0].kind, 'stop');
  harvest.stop();
});

test('全收 push: a real repo goes up; behind its remote it goes on top first; a branch of its own goes up as that branch; work not committed is left alone', async () => {
  const dir = tempDir('flaude-harvest-');
  const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  const remote = path.join(dir, 'remote.git');
  const work = path.join(dir, 'work');
  const other = path.join(dir, 'other');
  const commit = (cwd, file, text) => { fs.writeFileSync(path.join(cwd, file), text); git(cwd, 'add', '.'); git(cwd, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '-m', file); };
  fs.mkdirSync(work);
  git(dir, 'init', '-q', '--bare', remote);
  git(remote, 'symbolic-ref', 'HEAD', 'refs/heads/main');
  git(work, 'init', '-q', '-b', 'main');
  commit(work, 'a.txt', 'a');
  assert.deepEqual(await pushOne(work), { state: 'fail', note: '沒有設定遠端 origin（GitHub），沒推', stuck: true });
  git(work, 'remote', 'add', 'origin', remote);
  git(work, 'push', '-q', '-u', 'origin', 'main');
  assert.deepEqual(pick(await pushOne(work)), { state: 'ok', note: '沒有新的 commit，不用推' });
  commit(work, 'b.txt', 'b');
  assert.deepEqual(pick(await pushOne(work)), { state: 'ok', note: '推了 1 個 commit' });
  // Someone else pushed meanwhile: what is new here goes on top of theirs, then up.
  git(dir, 'clone', '-q', remote, other);
  commit(other, 'c.txt', 'c');
  git(other, 'push', '-q');
  commit(work, 'd.txt', 'd');
  assert.deepEqual(pick(await pushOne(work)), { state: 'ok', note: '推了 1 個 commit' });
  assert.deepEqual(git(remote, 'log', '--format=%s', 'main').trim().split('\n'), ['d.txt', 'c.txt', 'b.txt', 'a.txt']);
  // Behind again, with a change not committed: nothing is moved under it.
  commit(other, 'e.txt', 'e');
  git(other, 'pull', '-q', '--rebase');
  git(other, 'push', '-q');
  commit(work, 'f.txt', 'f');
  fs.writeFileSync(path.join(work, 'a.txt'), 'mine');
  assert.equal((await pushOne(work)).state, 'fail');
  assert.equal(fs.readFileSync(path.join(work, 'a.txt'), 'utf8'), 'mine');
  git(work, 'checkout', '-q', '--', 'a.txt');
  // A branch of its own: it goes up as that branch, and is said not to be live.
  git(work, 'checkout', '-q', '-b', 'audit');
  const side = await pushOne(work);
  assert.equal(side.state, 'branch');
  assert.match(side.note, /分支 audit，還沒進主線 main/);
  assert.ok(git(remote, 'branch', '--list', 'audit').includes('audit'));
});

test('全收 words: typed alone it is 全收; git\'s refusal is one line without a password', () => {
  assert.equal(Face.TAKE_ALL.test('全收'), true);
  assert.equal(Face.TAKE_ALL.test(' 全收 '), true);
  assert.equal(Face.TAKE_ALL.test('全收 duk'), false);
  assert.equal(Face.readOrder('全收').kinds.length, 0, 'it orders no check');
  assert.equal(noteOf('To https://me:secret@github.com/x.git\n ! [rejected] main -> main (fetch first)\nerror: failed to push some refs to \'https://me:secret@github.com/x.git\'\nhint: Updates were rejected\nhint: See the note'),
    "error: failed to push some refs to 'https://github.com/x.git'");
});

test('the page\'s policy refuses a style written in markup: no script of the page writes one (the bars stayed empty so)', () => {
  const dir = path.join(__dirname, '..', 'public');
  const writes = fs.readdirSync(dir).filter((name) => name.endsWith('.js'))
    .filter((name) => /style="/.test(fs.readFileSync(path.join(dir, name), 'utf8')));
  assert.deepEqual(writes, []);
});

test('全收 pushes three projects at once, side by side', async () => {
  const rows = ['p1', 'p2', 'p3', 'p4', 'p5'].map((name, n) => row(`r${n}`, `C:\\code\\${name}`, 'security', 'review'));
  let going = 0;
  let most = 0;
  const harvest = createHarvest({ workspace: { jobAct: async () => ({ ok: true }) }, rowsNow: async () => rows,
    push: async () => { going += 1; most = Math.max(most, going); await new Promise((r) => setTimeout(r, 20)); going -= 1; return { state: 'ok', note: '' }; } });
  await harvest.run();
  await harvest.settled();
  assert.equal(most, 3);
  assert.equal(harvest.state().items.filter((one) => one.state === 'ok').length, 5);
});

test('全收 push leaves alone: a history GitHub rewrote, a merge halfway, an ignored file the remote now brings, a branch that follows another remote', async () => {
  const dir = tempDir('flaude-harvest2-');
  const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  const commit = (cwd, file, text) => { fs.writeFileSync(path.join(cwd, file), text); git(cwd, 'add', '-f', file); git(cwd, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '-m', file); };
  const remote = path.join(dir, 'remote.git');
  const work = path.join(dir, 'work');
  const other = path.join(dir, 'other');
  git(dir, 'init', '-q', '--bare', remote);
  git(remote, 'symbolic-ref', 'HEAD', 'refs/heads/main');
  fs.mkdirSync(work);
  git(work, 'init', '-q', '-b', 'main');
  commit(work, 'a.txt', 'a');
  git(work, 'remote', 'add', 'origin', remote);
  git(work, 'push', '-q', '-u', 'origin', 'main');
  git(dir, 'clone', '-q', remote, other);
  // An ignored file here that the remote now tracks.
  fs.writeFileSync(path.join(work, '.gitignore'), '.env\n');
  commit(work, '.gitignore', '.env\n');
  fs.writeFileSync(path.join(work, '.env'), 'SECRET=mine');
  commit(other, '.env', 'SECRET=theirs');
  git(other, 'push', '-q');
  const ignored = await pushOne(work);
  assert.equal(ignored.state, 'fail');
  assert.match(ignored.note, /被忽略的 \.env/);
  assert.equal(fs.readFileSync(path.join(work, '.env'), 'utf8'), 'SECRET=mine');
  fs.rmSync(path.join(work, '.env'));
  // GitHub's history rewritten: what it dropped is not brought back.
  git(work, 'fetch', '-q');
  git(other, 'reset', '-q', '--hard', 'HEAD~1');
  commit(other, 'z.txt', 'z');
  git(other, 'push', '-q', '-f');
  const rewritten = await pushOne(work);
  assert.equal(rewritten.state, 'fail');
  assert.match(rewritten.note, /歷史被改寫/);
  // A merge halfway: nothing moved.
  fs.writeFileSync(path.join(work, '.git', 'MERGE_HEAD'), git(work, 'rev-parse', 'HEAD'));
  assert.match((await pushOne(work)).note, /做到一半/);
  fs.rmSync(path.join(work, '.git', 'MERGE_HEAD'));
  // A branch that follows another remote is not pushed anywhere.
  git(work, 'remote', 'add', 'up', remote);
  git(work, 'fetch', '-q', 'up');
  git(work, 'branch', '-q', '--set-upstream-to', 'up/main');
  assert.match((await pushOne(work)).note, /跟的是遠端 up，不是 origin/);
});

test('全收 after review: two presses at once push once; a project whose 官網 check runs waits; one that begins meanwhile waits', async () => {
  let rows = [row('a', 'C:\\code\\duk', 'security', 'review'), row('b', 'C:\\code\\duk', 'site', 'run'),
    row('c', 'C:\\code\\one', 'speed', 'review'), row('d', 'C:\\code\\two', 'speed', 'review'), row('e', 'C:\\code\\late', 'speed', 'review'),
    { id: 'f', cwd: 'C:\\code\\talk', mode: 'chat' }, row('g', 'C:\\code\\talk', 'readme', 'review')];
  const pushed = [];
  const taken = [];
  const harvest = createHarvest({ workspace: { jobAct: async (id) => { taken.push(id); if (id === 'e') rows = rows.concat(row('h', 'C:\\code\\two', 'upgrade', 'run')); await new Promise((r) => setTimeout(r, 5)); return { ok: true }; } },
    rowsNow: async () => rows, siteDir: 'C:\\site', watchMs: 0,
    push: async (cwd) => { pushed.push(cwd); return { state: 'ok', note: '' }; } });
  const shown = await harvest.preview();
  assert.deepEqual(shown.wait, ['duk', 'talk'], 'a 官網 check at work holds its own project too; a conversation answering holds its folder');
  await Promise.all([harvest.run(), harvest.run()]);
  await harvest.settled();
  assert.equal(taken.filter((id) => id === 'c').length, 1, 'the second press does nothing twice');
  assert.equal(taken.includes('a'), false, 'its project is held by the 官網 check');
  assert.deepEqual(pushed.sort(), ['C:\\code\\late', 'C:\\code\\one']);
  assert.equal(harvest.state().items.find((one) => one.name === 'two').state, 'skip', 'a check began there while others pushed');
});

test('全收 shows what went up: the commits a push sends, oldest first, and the project on GitHub', async () => {
  const { webOf } = require('../lib/harvest');
  assert.equal(webOf('git@github.com:me/duk.git'), 'https://github.com/me/duk');
  assert.equal(webOf('https://me:secret@github.com/me/duk.git'), 'https://github.com/me/duk');
  assert.equal(webOf('https://gitlab.com/me/duk.git'), '');
  const dir = tempDir('flaude-harvest4-');
  const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  const remote = path.join(dir, 'remote.git');
  const work = path.join(dir, 'work');
  const commit = (file) => { fs.writeFileSync(path.join(work, file), file); git(work, 'add', '.'); git(work, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '-m', `fix: ${file}`); };
  git(dir, 'init', '-q', '--bare', remote);
  fs.mkdirSync(work);
  git(work, 'init', '-q', '-b', 'main');
  commit('a');
  git(work, 'remote', 'add', 'origin', remote);
  git(work, 'push', '-q', '-u', 'origin', 'main');
  commit('b');
  commit('c');
  const done = await pushOne(work);
  assert.deepEqual(done.commits.map((one) => one.subject), ['fix: b', 'fix: c']);
  assert.equal(done.url, '', 'not on GitHub: no link');
});

test('全收 screen lines: a commit with its project and sha, a project pushed with its link, nothing written as markup', () => {
  global.self = { ...(global.self || {}), FlaudeMd: require('../public/md.js') };
  const Screen = require('../public/harvestscreen.js');
  const commit = Screen.lineHtml({ n: 1, kind: 'commit', name: 'duk', sha: 'a1b2', text: 'fix: <script>' });
  assert.match(commit, /k-commit/);
  assert.match(commit, /duk/);
  assert.ok(!commit.includes('<script>'), 'escaped');
  const done = Screen.lineHtml({ n: 2, kind: 'done', name: 'duk', text: '推了 2 個 commit', url: 'https://github.com/me/duk/compare/a...b' });
  assert.match(done, /href="https:\/\/github.com\/me\/duk\/compare\/a...b"/);
  assert.match(done, /rel="noopener noreferrer"/);
  assert.match(Screen.lanesHtml([{ name: 'duk', state: 'ok', commits: 2 }]), /s-ok[\s\S]*推好 · 2/);
});

test('全收 on its own pushes only what a report taken is owed: not a folder left for later, not when it cannot tell, not where the take failed; a push cut by a restart goes again; nothing new is quiet', async () => {
  const dataDir = tempDir('flaude-harvest5-');
  fs.writeFileSync(path.join(dataDir, 'harvest.json'), JSON.stringify({ items: [
    { cwd: 'C:\\code\\later', name: 'later', state: 'skip', note: '' },
    { cwd: 'C:\\code\\cut', name: 'cut', state: 'run', owed: true, note: '' }], feed: [], seq: 0 }));
  let rows = [row('a', 'C:\\code\\nope', 'security', 'review'), row('b', 'C:\\code\\same', 'speed', 'review')];
  let fail = false;
  let looks = 0;
  const pushed = [];
  const harvest = createHarvest({ dataDir, watchMs: 0,
    workspace: { jobAct: async (id) => (id === 'a' ? { error: '找不到這場對話' } : { ok: true }) },
    rowsNow: async () => { if (fail && looks++ > 0) throw new Error('down'); return rows; },
    push: async (cwd) => { pushed.push(cwd); return { state: 'ok', note: '沒有新的 commit，不用推', commits: [] }; } });
  assert.equal(harvest.state().items.find((one) => one.name === 'cut').state, 'queued', 'cut off by a restart: to go again');
  await harvest.round(false);
  assert.deepEqual(pushed.sort(), ['C:\\code\\cut', 'C:\\code\\same'], 'not later (left for later, nothing owed), not nope (its take failed)');
  assert.equal(harvest.state().feed.filter((one) => one.kind === 'done').length, 0, 'nothing new sent is no project pushed');
  assert.equal(harvest.state().feed.filter((one) => one.kind === 'noop').length, 2);
  rows = [row('c', 'C:\\code\\three', 'security', 'review')];
  fail = true;
  await harvest.round(false);
  assert.equal(pushed.length, 2, 'cannot tell, just before, what is at work there: it does not go');
  assert.equal(harvest.state().items.find((one) => one.name === 'three').state, 'skip');
});

test('全收 typed again tries what went up only as a branch: merged into the main line since, it goes up there', async () => {
  const dataDir = tempDir('flaude-harvest6-');
  fs.writeFileSync(path.join(dataDir, 'harvest.json'), JSON.stringify({ items: [{ cwd: 'C:\\code\\duck', name: 'duck', state: 'branch', note: '' }], feed: [], seq: 0 }));
  const pushed = [];
  const harvest = createHarvest({ dataDir, watchMs: 0, workspace: { jobAct: async () => ({ ok: true }) }, rowsNow: async () => [],
    push: async (cwd) => { pushed.push(cwd); return { state: 'ok', note: '推了 3 個 commit', commits: [] }; } });
  await harvest.round(false);
  assert.deepEqual(pushed, [], 'not by itself');
  await harvest.run();
  await harvest.settled();
  assert.deepEqual(pushed, ['C:\\code\\duck']);
});

test('全收 counts what goes into the branch, even commits up on GitHub already as a branch of their own', async () => {
  const dir = tempDir('flaude-harvest7-');
  const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  const remote = path.join(dir, 'remote.git');
  const work = path.join(dir, 'work');
  const commit = (file) => { fs.writeFileSync(path.join(work, file), file); git(work, 'add', '.'); git(work, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '-m', `fix: ${file}`); };
  git(dir, 'init', '-q', '--bare', remote);
  fs.mkdirSync(work);
  git(work, 'init', '-q', '-b', 'main');
  commit('a');
  git(work, 'remote', 'add', 'origin', remote);
  git(work, 'push', '-q', '-u', 'origin', 'main');
  git(work, 'checkout', '-q', '-b', 'audit');
  commit('b');
  commit('c');
  git(work, 'push', '-q', 'origin', 'audit');
  git(work, 'checkout', '-q', 'main');
  git(work, 'merge', '-q', '--ff-only', 'audit');
  const done = await pushOne(work);
  assert.equal(done.note, '推了 2 個 commit');
  assert.deepEqual(done.commits.map((one) => one.subject), ['fix: b', 'fix: c']);
});

test('全收 cards: each report taken comes up as its card for the person; what it asks of them is kept until they say it is done', async () => {
  global.self = global.self || {};
  const Face = require('../public/checkface.js');
  const report = '修了兩個洞，細節如下……\n\n**給 Jeff**\n改了什麼：評論者的 email 不再外流\n感覺得到：沒有感覺，是補洞\n要你做：到 Supabase SQL Editor 貼 migrations/lock.sql';
  assert.deepEqual(Face.cardOf(report), { what: '評論者的 email 不再外流', feel: '沒有感覺，是補洞', todo: '到 Supabase SQL Editor 貼 migrations/lock.sql' });
  assert.deepEqual(Face.cardOf('## 資安健檢\n\n修了兩個洞'), { what: '修了兩個洞', feel: '', todo: '' }, 'a report with no card: its first line');
  assert.equal(Face.owesTodo({ todo: '不用' }), false);
  const rows = [row('a', 'C:\\code\\duk', 'security', 'review'), row('b', 'C:\\code\\revid', 'speed', 'review')];
  const answers = { a: report, b: '給 Jeff\n改了什麼：首頁快一點\n感覺得到：2.1 秒變 0.8 秒\n要你做：不用' };
  const harvest = createHarvest({ watchMs: 0, labelOf: (kind) => (kind === 'security' ? '資安' : '體驗快'),
    workspace: { row: (id) => ({ answer: answers[id] }), jobAct: async () => ({ ok: true }) }, rowsNow: async () => rows,
    push: async () => ({ state: 'ok', note: '', commits: [] }) });
  await harvest.run();
  await harvest.settled();
  const cards = harvest.state().feed.filter((one) => one.kind === 'card');
  assert.deepEqual(cards.map((one) => [one.name, one.text, one.card.what]), [['duk', '資安健檢', '評論者的 email 不再外流'], ['revid', '體驗快健檢', '首頁快一點']]);
  const todos = harvest.state().todos;
  assert.deepEqual(todos.map((one) => [one.name, one.todo]), [['duk', '到 Supabase SQL Editor 貼 migrations/lock.sql']], '「不用」asks nothing');
  harvest.doneTodo(todos[0].n);
  assert.deepEqual(harvest.state().todos, []);
});

test('全收 screen card: its three lines, what it asks in red, the list of things to do with a button each, all escaped', () => {
  // The screen reads its neighbours off the page's global when it draws: put on the one it was loaded with.
  global.self = Object.assign(global.self || {}, { FlaudeMd: require('../public/md.js'), FlaudeCheckFace: require('../public/checkface.js') });
  const Screen = require('../public/harvestscreen.js');
  const html = Screen.lineHtml({ n: 3, kind: 'card', name: 'duk', text: '資安健檢', card: { what: '<b>補洞</b>', feel: '沒有感覺', todo: '貼 SQL' } });
  assert.match(html, /hv-card/);
  assert.ok(!html.includes('<b>補洞</b>'), 'escaped');
  assert.match(html, /hv-cr todo/);
  assert.ok(!/hv-cr todo/.test(Screen.lineHtml({ kind: 'card', name: 'x', text: '', card: { what: 'a', todo: '不用' } })));
  assert.match(Screen.todosHtml([{ n: 7, name: 'duk', todo: '貼 SQL' }]), /要你做 1 件[\s\S]*data-todo="7"/);
  assert.equal(Screen.todosHtml([]), '');
});

test('全收 does not try again what only the person can fix: a project with no GitHub', async () => {
  const dataDir = tempDir('flaude-harvest8-');
  let tries = 0;
  let rows = [row('a', 'C:\\code\\writty', 'security', 'review')];
  const harvest = createHarvest({ dataDir, watchMs: 0, workspace: { jobAct: async () => { rows = [row('a', 'C:\\code\\writty', 'security', 'taken')]; return { ok: true }; } },
    rowsNow: async () => rows,
    push: async () => { tries += 1; return { state: 'fail', note: '沒有設定遠端 origin（GitHub），沒推', stuck: true }; } });
  await harvest.run();
  await harvest.settled();
  await harvest.run();
  await harvest.settled();
  assert.equal(tries, 1);
  assert.equal((await pushOne(tempDir('flaude-harvest9-'))).stuck, undefined, 'not a repository: no branch, said as it is');
});

test('全收 says what each project waits on: what asks the person first, else what is at work', async () => {
  const rows = [row('a', 'C:\\code\\duk', 'security', 'run'), row('b', 'C:\\code\\duk', 'upgrade', 'wait'), row('c', 'C:\\code\\one', 'speed', 'run'),
    row('d', 'C:\\code\\one', 'tests', 'review')];
  const { why } = planOf(rows, '', '', (kind) => ({ security: '資安', upgrade: '升級', speed: '體驗快' }[kind]));
  assert.equal(why.get('c:\\code\\duk'), '升級在等你回答');
  assert.equal(why.get('c:\\code\\one'), '體驗快在跑');
  const dataDir = tempDir('flaude-harvest10-');
  fs.writeFileSync(path.join(dataDir, 'harvest.json'), JSON.stringify({ items: [{ cwd: 'C:\\code\\duk', name: 'duk', state: 'skip', note: '' }, { cwd: 'C:\\code\\idle', name: 'idle', state: 'skip', note: '' }], feed: [], seq: 0 }));
  const harvest = createHarvest({ dataDir, watchMs: 0, labelOf: (kind) => ({ security: '資安', upgrade: '升級' }[kind] || kind), workspace: { jobAct: async () => ({ ok: true }) },
    rowsNow: async () => rows.slice(0, 2), push: async () => ({ state: 'ok', note: '', commits: [] }) });
  await harvest.round(false);
  assert.deepEqual(harvest.state().items.map((one) => [one.name, one.note]), [['duk', '升級在等你回答'], ['idle', '沒事在做了，下次全收就推']]);
});

test('全收 holds the folder a check commits in beside its project: the blog while a 寫文章 is at work', () => {
  const at = { ...row('a', 'C:\\code\\duk', 'post', 'run'), check: { kind: 'post', dir: 'C:\\code\\Evernote' } };
  assert.ok(planOf([at], '', '').busy.has('c:\\code\\evernote'));
});
