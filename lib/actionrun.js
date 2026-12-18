/**
 * Runs one action's run.js on one folder: in a Node process of its own (lib/actionchild.js) started in that
 * folder, with a time limit, and where this Node can do it, with Node's permission model on, so the process can
 * write only inside the folder and start nothing else. Afterwards every path it says it changed is checked again:
 * its real place (links followed) must be inside the folder.
 */
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const CHILD = path.join(__dirname, 'actionchild.js');
const TIME_MS = 20000;
const NOOP = 'module.exports = async ({ tools }) => { tools.write("probe.txt", "ok"); return { note: "probe" }; };\n';

/** Only what a Node process needs to start: nothing of the person's environment goes to an action. */
function childEnv(env) {
  const kept = ['PATH', 'Path', 'SystemRoot', 'SYSTEMROOT', 'TEMP', 'TMP', 'TMPDIR', 'HOME', 'USERPROFILE', 'LANG'];
  return Object.fromEntries(kept.filter((name) => env[name] !== undefined).map((name) => [name, env[name]]));
}

/** Node's flags that hold the process to reading the folder and its two scripts, and writing the folder only. */
function wallFlags(dir, runFile) {
  const flag = process.allowedNodeEnvironmentFlags.has('--permission') ? '--permission'
    : process.allowedNodeEnvironmentFlags.has('--experimental-permission') ? '--experimental-permission' : '';
  if (!flag) return [];
  return [flag, `--allow-fs-read=${dir}`, `--allow-fs-read=${CHILD}`, `--allow-fs-read=${path.join(path.dirname(CHILD), 'actioncss.js')}`, `--allow-fs-read=${runFile}`, `--allow-fs-write=${dir}`];
}

/** One run of the child; resolves with its answer, or with why there is none. */
function once({ runFile, dir, params, flags, timeoutMs }) {
  return new Promise((resolve) => {
    let said = '';
    let done = false;
    // The answer is given once the process has ended: nothing of it is still at work in the folder then.
    let got = null;
    const finish = (answer) => { if (!done) { done = true; clearTimeout(timer); resolve(answer); } };
    const child = spawn(process.execPath, ['--no-warnings', ...flags, CHILD], { cwd: dir, env: childEnv(process.env), windowsHide: true, stdio: ['ignore', 'ignore', 'pipe', 'ipc'] });
    const timer = setTimeout(() => { child.kill(); finish({ ok: false, error: `it ran longer than ${Math.round(timeoutMs / 1000)} s and was stopped`, changed: [], timedOut: true }); }, timeoutMs);
    child.stderr.on('data', (chunk) => { said = (said + chunk).slice(-400); });
    child.on('error', (err) => finish({ ok: false, error: err.message, changed: [], broke: true }));
    child.on('message', (answer) => { got = answer && typeof answer === 'object' ? answer : null; });
    child.on('exit', (code) => finish(got || { ok: false, error: `the action's process ended (${code}) ${said.trim()}`.trim(), changed: [], broke: true }));
    child.send({ file: runFile, dir, params }, (err) => { if (err) finish({ ok: false, error: err.message, changed: [], broke: true }); });
  });
}

/** A path's real place: of the file, or of the nearest folder above it that exists. */
function realPlace(full) {
  let at = full;
  let rest = [];
  for (let depth = 0; depth < 200; depth += 1) {
    try { return path.join(fs.realpathSync(at), ...rest); } catch { rest = [path.basename(at)].concat(rest); at = path.dirname(at); }
  }
  return full;
}

/** @param {{timeoutMs?:number, wall?:boolean}} [opts] wall:false runs without the permission flags (tests of the second check) */
function createRunner({ timeoutMs = TIME_MS, wall = true } = {}) {
  let walled = null;

  /** Whether the permission flags work here: tried once, on a small action in a scratch folder. */
  async function canWall() {
    if (!wall) return false;
    if (walled !== null) return walled;
    const scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'flaude-act-')));
    try {
      const dir = path.join(scratch, 'in');
      const runFile = path.join(scratch, 'run.js');
      fs.mkdirSync(dir);
      fs.writeFileSync(runFile, NOOP);
      const flags = wallFlags(dir, runFile);
      const tried = flags.length ? await once({ runFile, dir, params: {}, flags, timeoutMs: 10000 }) : { ok: false };
      walled = tried.ok === true && fs.existsSync(path.join(dir, 'probe.txt'));
    } catch { walled = false; } finally { fs.rmSync(scratch, { recursive: true, force: true }); }
    return walled;
  }

  /**
   * @param {{runFile:string, dir:string, params:object}} ask
   * @returns {Promise<{ok:true, changed:string[], note:string}|{ok:false, error:string, changed:string[]}>} changed: paths from the folder's top
   */
  async function run({ runFile, dir, params }) {
    let root = '';
    try { root = fs.realpathSync(dir); } catch { return { ok: false, error: 'the folder is not there', changed: [] }; }
    if (!fs.statSync(root).isDirectory()) return { ok: false, error: 'that is not a folder', changed: [] };
    const file = fs.realpathSync(runFile);
    const flags = (await canWall()) ? wallFlags(root, file) : [];
    const answer = await once({ runFile: file, dir: root, params, flags, timeoutMs });
    const changed = Array.isArray(answer.changed) ? answer.changed.filter((one) => typeof one === 'string').slice(0, 2000) : [];
    const outside = changed.filter((rel) => {
      const real = realPlace(path.resolve(root, rel));
      return path.isAbsolute(rel) || !(real === root || real.startsWith(`${root}${path.sep}`));
    });
    if (outside.length > 0) return { ok: false, error: `it reported changes outside the folder: ${outside.slice(0, 5).join(', ')}`, changed, outside: true };
    if (answer.ok !== true) return { ok: false, error: String(answer.error || 'the action failed').slice(0, 600), changed };
    return { ok: true, changed, note: typeof answer.note === 'string' ? answer.note.slice(0, 500) : '' };
  }

  return { run, walled: canWall };
}

module.exports = { createRunner, childEnv };
