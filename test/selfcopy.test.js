/**
 * A check on Flaude itself works in a copy: never in the folder the Flaude running reads its files from.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { createSelfCopy } = require('../lib/selfcopy');
const Checks = require('../lib/checks');
const { planOf } = require('../lib/harvest');
const { tempDir } = require('./fixtures/tmp');

test('self copy: a worktree on a branch of its own, in the data folder; the check is told to merge it home when green', async () => {
  const dir = tempDir('flaude-self-');
  const root = path.join(dir, 'flaude');
  fs.mkdirSync(root);
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  git('init', '-q', '-b', 'master');
  git('config', 'user.email', 't@t');
  git('config', 'user.name', 't');
  fs.writeFileSync(path.join(root, 'a.js'), '1');
  git('add', '.');
  git('commit', '-q', '-m', 'one');
  const copies = createSelfCopy({ root, dataDir: path.join(dir, 'data'), now: () => Date.UTC(2026, 11, 23, 4, 5, 6) });
  const copy = await copies.make('speed');
  assert.equal(copy.dir, path.join(dir, 'data', 'self', 'speed-20261223-040506'));
  assert.equal(copy.branch, 'flaude-check/speed-20261223-040506');
  assert.equal(fs.readFileSync(path.join(copy.dir, 'a.js'), 'utf8'), '1');
  fs.writeFileSync(path.join(copy.dir, 'a.js'), '2');
  assert.equal(fs.readFileSync(path.join(root, 'a.js'), 'utf8'), '1', 'what the copy changes is not in the Flaude at work');
  const note = copies.noteOf(copy);
  assert.ok(note.includes('git rebase master'), 'it catches up with the branch Flaude runs from, in the copy');
  assert.ok(note.includes(`merge --ff-only ${copy.branch}`) && !/merge --no-edit/.test(note), 'home by fast-forward only');
  assert.ok(note.includes('status --porcelain'), 'and not over work in progress there');
  const rules = JSON.parse(fs.readFileSync(copies.settingsFor(copy.dir), 'utf8')).permissions.deny;
  assert.ok(rules.some((rule) => rule.startsWith('Edit(') && rule.toLowerCase().includes(root.replace(/\\/g, '/').slice(3).toLowerCase())), 'the claude in it may not edit the folder at work');
  assert.equal(copies.settingsFor(root), '');
  assert.ok((await copies.make('speed', [copy.dir])).error, 'the same branch twice, while in use, is refused');
  // Its work home (nothing new on it here), not in use: the next copy sweeps it away.
  const next = await copies.make('readme', []);
  assert.equal(fs.existsSync(copy.dir), false, 'a copy whose branch is home and is not in use is gone');
  assert.equal(fs.existsSync(next.dir), true);
  fs.writeFileSync(path.join(next.dir, 'b.js'), 'b');
  execFileSync('git', ['add', '.'], { cwd: next.dir });
  execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '-m', 'two'], { cwd: next.dir });
  await copies.make('pack', []);
  assert.equal(fs.existsSync(next.dir), true, 'one with work not home yet stays');
});

test('self copy: with the data folder given by a link, a copy that is home is swept and one in use is not', async () => {
  const dir = tempDir('flaude-self-link-');
  const root = path.join(dir, 'flaude');
  fs.mkdirSync(root);
  fs.mkdirSync(path.join(dir, 'real'));
  // A junction on Windows: it needs no administrator.
  fs.symlinkSync(path.join(dir, 'real'), path.join(dir, 'data'), 'junction');
  const git = (...args) => execFileSync('git', args, { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
  git('init', '-q', '-b', 'master');
  git('-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'one');
  const copies = createSelfCopy({ root, dataDir: path.join(dir, 'data'), now: () => Date.UTC(2026, 11, 23, 4, 5, 6) });
  const copy = await copies.make('speed');
  await copies.sweep([copy.dir]);
  assert.equal(fs.existsSync(copy.dir), true, 'in use: left alone');
  await copies.sweep([]);
  assert.equal(fs.existsSync(copy.dir), false, 'home and not in use: gone');
});

test('checks: one ordered on Flaude itself starts in its copy, and stands on its row; no copy, no check', async (t) => {
  const NOW = Date.UTC(2026, 11, 22, 12);
  const self = 'C:\\code\\flaude';
  const started = [];
  let rows = [];
  const workspace = { list: async () => ({ rows }), resumeCut: () => ({}),
    startKept: ({ cwd, meta }, input) => { started.push({ cwd, meta, input }); rows = rows.concat({ id: `c-${started.length}`, cwd, check: meta.check, job: { state: 'run', since: NOW }, mode: 'chat' }); return 'x'; } };
  let fail = false;
  const selfCopy = { make: async (kind) => (fail ? { error: 'no' } : { dir: `C:\\data\\self\\${kind}`, branch: `flaude-check/${kind}` }), noteOf: (copy) => `（複本 ${copy.branch}）` };
  const checks = Checks.createChecks({ workspace, projects: { list: async () => [{ cwd: self, name: 'flaude', at: NOW }, { cwd: 'C:\\code\\duk', name: 'duk', at: NOW }] },
    dataDir: tempDir('flaude-checks-self-'), limits: () => null, checkFolder: () => ({ ok: true }), now: () => NOW, isRepo: () => true, selfDir: self, selfCopy });
  t.after(() => checks.stop());
  await checks.order({ cwds: [self, 'C:\\code\\duk'], kinds: ['speed'] });
  assert.deepEqual(started.map((one) => one.cwd), ['C:\\data\\self\\speed', 'C:\\code\\duk']);
  assert.deepEqual(started[0].meta.check, { kind: 'speed', at: NOW, project: self, branch: 'flaude-check/speed' });
  assert.match(started[0].input.text, /（複本 flaude-check\/speed）$/);
  assert.doesNotMatch(started[1].input.text, /複本/);
  const listed = await checks.list();
  assert.equal(listed.projects.find((one) => one.name === 'flaude').checks.speed.state, 'run', 'its bar is on its own row');
  await checks.order({ cwds: [self], kinds: ['speed'] });
  assert.equal(started.length, 2, 'at work in its copy, it holds the project: not ordered twice');
  fail = true;
  await checks.order({ cwds: [self], kinds: ['readme'] });
  assert.equal(started.length, 2, 'no copy could be made: nothing is done in the folder at work');
});

test('全收: the repo Flaude runs from is never pushed; it is published from its release branch', () => {
  const rows = [{ id: 'a', cwd: 'C:\\data\\self\\speed', check: { kind: 'speed', project: 'C:\\code\\flaude' }, job: { state: 'review' } }];
  const { targets } = planOf(rows, '', 'C:\\code\\flaude');
  assert.deepEqual(targets.map((one) => [one.cwd, one.own]), [['C:\\code\\flaude', true]]);
});
