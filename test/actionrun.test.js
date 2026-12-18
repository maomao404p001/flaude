/**
 * An action's run (lib/actionrun.js, lib/actionchild.js): in its own process, in the target folder, with tools
 * that stay inside it, a time limit, and a second check of what it says it changed.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { createRunner, childEnv } = require('../lib/actionrun');
const { toolsFor } = require('../lib/actionchild');
const { makeFolder, read, drop, tempDir } = require('../dev/actionfixture');

function withRun(source) {
  const scratch = tempDir('actrun');
  const runFile = path.join(scratch, 'run.js');
  fs.writeFileSync(runFile, source);
  return { runFile, done: () => fs.rmSync(scratch, { recursive: true, force: true }) };
}

test('action run: the action changes files through its tools and says which', async () => {
  const dir = makeFolder();
  const made = withRun('module.exports = async ({ params, tools }) => { const n = tools.replace("style.css", "#b45309", params.color); tools.write("notes/new.txt", "hi"); return { note: `${n} place` }; };');
  try {
    const ran = await createRunner().run({ runFile: made.runFile, dir, params: { color: '#2563eb' } });
    assert.deepEqual(ran, { ok: true, changed: ['style.css', 'notes/new.txt'], note: '1 place' });
    assert.match(read(dir, 'style.css'), /--accent: #2563eb;/);
    assert.equal(read(dir, 'notes/new.txt'), 'hi');
  } finally { made.done(); drop(dir); }
});

test('action run: the tools refuse every way out of the folder, and .git', () => {
  const dir = makeFolder();
  const outside = path.join(path.dirname(dir), 'outside');
  fs.mkdirSync(outside);
  fs.mkdirSync(path.join(dir, '.git'));
  try {
    const { tools, changed } = toolsFor(dir);
    assert.throws(() => tools.write('../outside/x.txt', 'x'), /outside the project/);
    assert.throws(() => tools.write(path.join(outside, 'x.txt'), 'x'), /not a path inside the project/);
    assert.throws(() => tools.read('../outside/x.txt'), /outside the project/);
    assert.throws(() => tools.remove('..'), /outside the project/);
    assert.throws(() => tools.write('.git/config', 'x'), /does not touch \.git/);
    assert.throws(() => tools.write('', 'x'), /non-empty/);
    assert.throws(() => tools.write('a.txt', 5), /takes text/);
    assert.deepEqual(fs.readdirSync(outside), []);
    assert.deepEqual(changed(), []);
    assert.equal(tools.write('style.css', read(dir, 'style.css')), false, 'the same text is not a change');
    assert.deepEqual(changed(), []);
    assert.ok(tools.list().includes('index.html') && !tools.list().some((file) => file.startsWith('.git')));
  } finally { drop(dir); }
});

test('action run: a link inside the folder that leads out of it is not followed', { skip: process.platform === 'win32' ? 'making a link needs a privilege on Windows' : false }, () => {
  const dir = makeFolder();
  const outside = path.join(path.dirname(dir), 'outside');
  fs.mkdirSync(outside);
  fs.symlinkSync(outside, path.join(dir, 'way-out'));
  try {
    const { tools } = toolsFor(dir);
    assert.throws(() => tools.write('way-out/x.txt', 'x'), /outside the project/);
    assert.deepEqual(fs.readdirSync(outside), []);
  } finally { drop(dir); }
});

test('action run: writing past the tools is stopped where this Node can wall the process, and starting a program too', async (t) => {
  const runner = createRunner();
  if (!(await runner.walled())) { t.skip('this Node has no permission model that works here'); return; }
  const dir = makeFolder();
  const made = withRun(`module.exports = async () => {
    const out = [];
    const get = globalThis.process.mainModule ? globalThis.process.mainModule.require : null;
    try { get('fs').writeFileSync(globalThis.process.cwd() + '/../escaped.txt', 'x'); out.push('WROTE'); } catch (e) { out.push(e.code || 'no'); }
    try { get('child_process').execSync('echo hi'); out.push('RAN'); } catch (e) { out.push(e.code || 'no'); }
    return { note: out.join(' ') };
  };`);
  try {
    const ran = await runner.run({ runFile: made.runFile, dir, params: {} });
    assert.equal(ran.ok, true);
    assert.doesNotMatch(ran.note, /WROTE|RAN/);
    assert.equal(fs.existsSync(path.join(path.dirname(dir), 'escaped.txt')), false);
  } finally { made.done(); drop(dir); }
});

test('action run: an action that throws, runs too long, or exports no function is a failure with its reason', async () => {
  const dir = makeFolder();
  const throwing = withRun('module.exports = async ({ tools }) => { tools.write("a.txt", "x"); throw new Error("no nav here"); };');
  const slow = withRun('module.exports = () => new Promise(() => { setInterval(() => {}, 1000); });');
  const lying = withRun('module.exports = async () => ({ changed: ["../x"] });');
  const noFunction = withRun('module.exports = 5;');
  try {
    const failed = await createRunner().run({ runFile: throwing.runFile, dir, params: {} });
    assert.deepEqual(failed, { ok: false, error: 'no nav here', changed: ['a.txt'] });
    const late = await createRunner({ timeoutMs: 1500 }).run({ runFile: slow.runFile, dir, params: {} });
    assert.equal(late.ok, false);
    assert.match(late.error, /longer than/);
    assert.match((await createRunner().run({ runFile: noFunction.runFile, dir, params: {} })).error, /must export one function/);
    const lied = await createRunner().run({ runFile: lying.runFile, dir, params: {} });
    assert.deepEqual(lied.changed, [], 'what it returns as changed is not taken: the tools\' own list is');
    assert.equal((await createRunner().run({ runFile: lying.runFile, dir: path.join(dir, 'nowhere'), params: {} })).ok, false);
  } finally { [throwing, slow, lying, noFunction].forEach((one) => one.done()); drop(dir); }
});

test('action run: nothing of the person\'s environment goes to an action', () => {
  const env = childEnv({ PATH: '/bin', HOME: '/home/a', SECRET_TOKEN: 'x', ANTHROPIC_API_KEY: 'y' });
  assert.deepEqual(Object.keys(env).sort(), ['HOME', 'PATH']);
});
