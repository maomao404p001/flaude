#!/usr/bin/env node
/**
 * npm test: the suite with a bounded number of test files at once, then the update test on its own, and a count
 * of what the run left in the temp folder.
 *
 *   node dev/runtests.js               every test file, then slow/selfupdate.js
 *   node dev/runtests.js <args...>     node --test with these arguments only (a file, --test-name-pattern, ...)
 *
 * Bounded: with every file of the suite starting at once on one machine, git and the servers the tests start
 * starve, and tests time out for reasons that are not theirs. Six at once kept the suite clean; a machine with
 * few cores (a CI runner) gets one fewer than it has, and at least one.
 *
 * The temp folder: the tests run with TEMP, TMP and TMPDIR pointing at one folder of this run's own. Whatever is
 * still in it at the end (a test's folder not removed, a file a server or a browser kept open, something Flaude
 * itself put there) is named, counted and then removed, and the run fails: "left N". New flaude-* entries in the
 * real temp folder are counted and named too, without failing the run: another suite running at the same time
 * makes them as well. The suite once left a hundred thousand folders, sixty gigabytes, behind.
 * Exits with the first code that is not 0.
 */
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const MOST = 6;
const cores = typeof os.availableParallelism === 'function' ? os.availableParallelism() : os.cpus().length;
const atOnce = Math.max(1, Math.min(MOST, cores - 1));
const root = path.join(__dirname, '..');
const realTemp = os.tmpdir();
const ours = (name) => name.startsWith('flaude-');

/** One `node --test`, its output straight to this window; resolves with its exit code. */
function nodeTest(args, env) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ['--test', `--test-concurrency=${atOnce}`, ...args], { cwd: root, stdio: 'inherit', env });
    child.on('error', () => resolve(1));
    child.on('exit', (code) => resolve(code === null ? 1 : code));
  });
}

const listOf = (dir) => { try { return fs.readdirSync(dir); } catch { return []; } };

/** Every path under a folder, a few levels down: what a left folder still holds. */
function deep(dir, depth = 4, base = '') {
  return listOf(dir).flatMap((name) => { const rel = base ? base + '/' + name : name; const under = depth > 1 ? deep(path.join(dir, name), depth - 1, rel) : []; return under.length ? under : [rel]; }).slice(0, 12);
}

/** An empty folder removed, tried for a few seconds; false when it is still held or is no folder. */
function goneNow(dir) {
  try { fs.rmdirSync(dir, { maxRetries: 25, retryDelay: 200 }); return true; } catch { return false; }
}

/** What the run left inside its own temp folder, and the new flaude-* entries beside it. Removes the run's folder. */
function leftBehind(runTemp, before) {
  // A test file's folder says which file made it (test/fixtures/tmp.js), and what is still in it.
  const madeBy = (name) => { try { return ` (${fs.readFileSync(path.join(runTemp, name, '.made-by'), 'utf8')}: ${listOf(path.join(runTemp, name)).filter((one) => one !== '.made-by').join(', ')})`; } catch { return ' (holds: ' + (deep(path.join(runTemp, name)).join(', ') || 'nothing, and still cannot be removed') + ')'; } };
  // A folder its test file had already emptied, which a child still stood in when the file ended (a git or a node the
  // test started, done a moment later), goes now: said, not counted. What still holds something is what is left.
  const late = listOf(runTemp).filter((name) => listOf(path.join(runTemp, name)).length === 0 && goneNow(path.join(runTemp, name)));
  if (late.length) process.stdout.write(`\n# emptied by their test files, removed after a child let go: ${late.length}${named(late)}\n`);
  const inside = listOf(runTemp).map((name) => `${name}${madeBy(name)}`);
  const beside = listOf(realTemp).filter((name) => ours(name) && !before.has(name) && name !== path.basename(runTemp));
  try { fs.rmSync(runTemp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch { /* said below */ }
  return { inside, beside };
}

const named = (list) => list.slice(0, 40).map((one) => `\n#   ${one}`).join('');

async function main() {
  const before = new Set(listOf(realTemp).filter(ours));
  const runTemp = fs.mkdtempSync(path.join(realTemp, 'flaude-suite-'));
  const env = { ...process.env, TEMP: runTemp, TMP: runTemp, TMPDIR: runTemp };
  const given = process.argv.slice(2);
  let code = await nodeTest(given, env);
  // Starts servers and git by the dozen and times them: alone, after the rest.
  if (!given.length && code === 0) code = await nodeTest([path.join('slow', 'selfupdate.js')], env);
  const { inside, beside } = leftBehind(runTemp, before);
  process.stdout.write(`\n# temp folder: left ${inside.length}${named(inside)}\n`);
  process.stdout.write(`# flaude-* in ${realTemp}: ${before.size} before, ${before.size + beside.length} after${named(beside)}\n`);
  if (fs.existsSync(runTemp)) process.stdout.write(`# could not remove ${runTemp}: something still holds a file in it\n`);
  return code !== 0 ? code : (inside.length ? 1 : 0);
}

main().then((code) => { process.exitCode = code; });
