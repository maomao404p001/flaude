/**
 * Flaude updating itself, as `flaude` runs it: a clean checkout of a remote made here (never GitHub), started
 * with bin/flaude.js on a free port, finds a newer main, swaps and is started again by its supervisor; a new
 * version that does not come up is put back.
 *
 * The repository is small on purpose: the real updater, supervisor and bin/flaude.js, with a twenty-line server
 * in place of the app. Copying, hashing and cloning all of Flaude made the test as slow as the machine's disk.
 * It runs after the rest of the suite, on its own (npm test: `node --test slow/selfupdate.js`), because it
 * starts servers and git by the dozen and times them.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn, execFile } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');
// The real files the update goes through, copied as they are.
const REAL = ['bin/flaude.js', 'public/mark.js', 'lib/supervise.js', 'lib/update.js', 'lib/updater.js', 'lib/updateroutes.js', 'lib/updatetrace.js'];
// In place of the app: what the updater's own check loads, and a server that answers what the test asks.
const STAND_IN = {
  'app.js': '// The update test\'s stand-in for the app: the check of a new version loads it.\nmodule.exports = {};\n',
  'server.js': `// The update test's stand-in server: the real updater (lib/updateroutes.js), and /api/state.
const fs = require('fs');
const http = require('http');
const path = require('path');
const { createUpdateRoutes } = require('./lib/updateroutes');
const { RESTART_CODE } = require('./lib/updater');
const { trace } = require('./lib/updatetrace');
const env = process.env;
const port = Number(env.FLAUDE_PORT);
const dataDir = env.FLAUDE_DATA_DIR;
const times = { firstMs: Number(env.FLAUDE_UPDATE_FIRST_MS), tickMs: Number(env.FLAUDE_UPDATE_TICK_MS), everyMs: Number(env.FLAUDE_UPDATE_EVERY_MS) };
let server = null;
const restart = () => { trace('server: ending for the new version'); server.close(); setTimeout(() => process.exit(RESTART_CODE), 300); };
const updates = createUpdateRoutes({ update: { root: __dirname, url: env.FLAUDE_UPDATE_REMOTE, supervised: true, restart, times },
  dataDir, emit: () => undefined, busy: () => ({ convs: [], resting: false }) });
server = http.createServer((req, res) => {
  const found = req.url === '/api/state';
  res.writeHead(found ? 200 : 404, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(found ? { update: updates.view() } : { error: 'not here' }));
});
server.listen(port, '127.0.0.1', () => {
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(path.join(dataDir, 'flaude.pid'), JSON.stringify({ pid: process.pid, port }));
  trace(\`server: listening on \${port}\`);
  if (process.send) process.send({ up: true });
});
process.on('disconnect', () => process.exit(0));
process.on('SIGTERM', () => process.exit(0));
`,
};
const FILES = ['package.json', ...Object.keys(STAND_IN), ...REAL];
const PACKAGE = { name: 'flaude', version: require('../package.json').version, private: true, bin: { flaude: 'bin/flaude.js' }, files: FILES.filter((one) => one !== 'package.json') };
// Never a blocking git: on a loaded machine one took two minutes, and while it ran no timer of the test could fire.
const git = (cwd, ...args) => new Promise((resolve, reject) => {
  execFile('git', args, { cwd, encoding: 'utf8' }, (error, stdout) => (error ? reject(error) : resolve(stdout.trim())));
});
const ident = ['-c', 'user.email=t@t', '-c', 'user.name=t'];
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Not a port another test's server can be handed at the same time (test/fixtures/port.js).
const { quietPort: freePort } = require('../test/fixtures/port');
const { tempDir } = require('../test/fixtures/tmp');

/**
 * A remote whose main is the small Flaude, a clean checkout of it, and the next commit made already on a branch
 * of the remote that Flaude does not look at: the test itself only moves main to it, one git call.
 * @param {string} subject  @param {(work:string)=>void} change what the next commit changes
 */
async function makeSetup(subject, change) {
  const scratch = tempDir('flaude-selfup-');
  const bare = path.join(scratch, 'remote.git');
  const work = path.join(scratch, 'work');
  const trace = path.join(scratch, 'trace.txt');
  fs.writeFileSync(trace, `${new Date().toISOString()} test setting up\n`);
  await git(scratch, 'init', '-q', '--bare', '-b', 'main', bare);
  await git(scratch, 'init', '-q', '-b', 'main', work);
  const put = (name, text) => { fs.mkdirSync(path.dirname(path.join(work, name)), { recursive: true }); fs.writeFileSync(path.join(work, name), text); };
  REAL.forEach((name) => put(name, fs.readFileSync(path.join(ROOT, name))));
  Object.entries(STAND_IN).forEach(([name, text]) => put(name, text));
  put('package.json', `${JSON.stringify(PACKAGE, null, 2)}\n`);
  const commit = async (words, edit, branch) => {
    edit(work);
    await git(work, 'add', '-A');
    await git(work, ...ident, 'commit', '-q', '-m', words);
    await git(work, 'push', '-q', bare, `HEAD:${branch}`);
    return git(work, 'rev-parse', 'HEAD');
  };
  const first = await commit('first', () => undefined, 'main');
  const copy = path.join(scratch, 'copy');
  await git(scratch, 'clone', '-q', '--branch', 'main', bare, copy);
  const next = await commit(subject, change, 'next');
  fs.mkdirSync(path.join(scratch, 'data'));
  const publish = () => git(work, 'push', '-q', bare, `${next}:refs/heads/main`);
  return { scratch, bare, copy, first, next, publish, dataDir: path.join(scratch, 'data'), trace };
}

// Both copies are made before either test starts, on a clock of their own: what the tests time is Flaude
// updating itself, not how fast this machine's git copies a repository while other suites load the disk.
const SETUP_MS = 300000;
const setups = {};
test.before(async () => {
  setups.update = await makeSetup('a new line for the bar', (work) => fs.writeFileSync(path.join(work, 'note.md'), 'new\n'));
  // The check passes (the app loads, the scripts parse); the server itself never listens.
  setups.rollback = await makeSetup('a server that never starts', (work) => fs.writeFileSync(path.join(work, 'server.js'), 'setTimeout(() => process.exit(3), 200);\n'));
}, { timeout: SETUP_MS });

async function startFlaude(setup) {
  const port = await freePort();
  const env = { ...process.env, PATH: process.env.PATH || process.env.Path || '',
    FLAUDE_PORT: String(port), FLAUDE_DATA_DIR: setup.dataDir, FLAUDE_NO_BROWSER: '1', FLAUDE_UPDATE_REMOTE: setup.bare,
    FLAUDE_UPDATE_FIRST_MS: '300', FLAUDE_UPDATE_TICK_MS: '300', FLAUDE_UPDATE_EVERY_MS: '700', FLAUDE_UPDATE_PROBATION_MS: '15000',
    // Every step of the update, timed (lib/updatetrace.js): said when a wait runs out, kept when FLAUDE_TRACE_KEEP names a folder.
    FLAUDE_UPDATE_TRACE: setup.trace };
  ['FLAUDE_NO_UPDATE', 'FLAUDE_REAL_SESSIONS', 'FLAUDE_REAL_FILES', 'FLAUDE_TRANSCRIPTS_DIR'].forEach((name) => { delete env[name]; });
  delete env.Path;
  const child = spawn(process.execPath, [path.join(setup.copy, 'bin', 'flaude.js')], { env, cwd: setup.scratch, stdio: ['ignore', 'pipe', 'pipe'] });
  let said = '';
  child.stdout.on('data', (chunk) => { said += chunk; });
  child.stderr.on('data', (chunk) => { said += chunk; });
  const ended = new Promise((resolve) => child.on('exit', resolve));
  // One look at a time, never hanging: a look that does not come back within seconds is no answer yet.
  const state = () => fetch(`http://127.0.0.1:${port}/api/state`, { signal: AbortSignal.timeout(5000) }).then((res) => res.json()).catch(() => null);
  const pid = () => { try { return JSON.parse(fs.readFileSync(path.join(setup.dataDir, 'flaude.pid'), 'utf8')).pid; } catch { return 0; } };
  const stop = async () => {
    const server = pid();
    child.kill();
    // The server ends when its supervisor does; by its own id if it has not yet.
    await sleep(1500);
    try { if (server) process.kill(server); } catch { /* already gone */ }
    await ended;
  };
  return { state, pid, stop, said: () => said, trace: () => { try { return fs.readFileSync(setup.trace, 'utf8'); } catch { return ''; } } };
}

/** A step of the test itself, in the same file as the update's own. */
const note = (setup, what) => { try { fs.appendFileSync(setup.trace, `${new Date().toISOString()} test ${what}\n`); } catch { /* none */ } };

/** The trace kept for a person to read, when FLAUDE_TRACE_KEEP names a folder. */
function keep(setup, name) {
  const dir = process.env.FLAUDE_TRACE_KEEP;
  if (dir) fs.copyFileSync(setup.trace, path.join(dir, `${name}-${Date.now()}.txt`));
}

/** Until the check says yes, or the time is up. */
async function until(check, ms, what) {
  const end = Date.now() + ms;
  for (;;) {
    const got = await check();
    if (got) return got;
    if (Date.now() > end) throw new Error(`timed out waiting for ${typeof what === 'function' ? what() : what}`);
    await sleep(250);
  }
}

test('flaude: a newer main is fetched, put in place and started, and the page is told once', { timeout: 120000 }, async () => {
  const setup = setups.update;
  note(setup, 'set up');
  const flaude = await startFlaude(setup);
  try {
    const firstPid = await until(() => flaude.pid(), 20000, () => `the first server\n${flaude.trace()}`);
    note(setup, 'first server up; moving main');
    await setup.publish();
    const second = setup.next;
    note(setup, 'main moved');
    const news = await until(async () => {
      const seen = await flaude.state();
      return seen && seen.update && seen.update.news ? seen.update : null;
    }, 60000, () => `the updated server\n${flaude.said()}\n${flaude.trace()}`);
    note(setup, 'the new server says so');
    assert.equal(await git(setup.copy, 'rev-parse', 'HEAD'), second);
    assert.notEqual(flaude.pid(), firstPid, 'a new server');
    assert.deepEqual(news.news.subjects, ['a new line for the bar']);
    assert.match(flaude.said(), /換成新版/);
  } finally { note(setup, 'stopping'); await flaude.stop(); note(setup, 'stopped'); keep(setup, 'update'); }
});

test('flaude: a new version that does not come up is put back, and the bar says so', { timeout: 120000 }, async () => {
  const setup = setups.rollback;
  note(setup, 'set up');
  const flaude = await startFlaude(setup);
  try {
    await until(() => flaude.pid(), 20000, () => `the first server\n${flaude.trace()}`);
    note(setup, 'first server up; moving main');
    await setup.publish();
    note(setup, 'main moved');
    const back = await until(async () => {
      const seen = await flaude.state();
      return seen && seen.update && seen.update.failed ? seen.update : null;
    }, 90000, () => `the old server back\n${flaude.said()}\n${flaude.trace()}`);
    note(setup, 'the old server says so');
    assert.equal(await git(setup.copy, 'rev-parse', 'HEAD'), setup.first);
    assert.match(back.failed.why, /換回原來的版本/);
    assert.match(flaude.said(), /新版起不來/);
  } finally { note(setup, 'stopping'); await flaude.stop(); note(setup, 'stopped'); keep(setup, 'rollback'); }
});
