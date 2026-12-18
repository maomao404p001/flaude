#!/usr/bin/env node
/**
 * flaude            start in this window (Ctrl+C stops it)
 * flaude start      start in the background; output goes to <data>/flaude.log
 * flaude status     is it running, and is anything at work in it (--json for a program)
 * flaude stop       stop the one started in the background (by its own process id); waits for work to end first
 * flaude restart    the same, then start again on the same port
 *                   --now: do not wait   --wait <seconds>: how long to wait at most (default 600)
 * flaude .          (or any folder) open a tile to work in that folder, starting Flaude in the background if it is not running
 * flaude open       Flaude in its own app window: the installed app if there is one, else Chrome or Edge with --app
 * flaude update     the newest version of the public main now (waits for work to end; --now: do not wait)
 *
 * The server runs as a child of this program (lib/supervise.js), so it can swap itself for a new version and be started again.
 */
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const root = path.join(__dirname, '..');
const mark = require(path.join(root, 'public', 'mark.js'));
const dataDir = process.env.FLAUDE_DATA_DIR || process.env.KE_DATA_DIR || path.join(os.homedir(), '.flaude');
const pidFile = path.join(dataDir, 'flaude.pid');
// A flag alone (`flaude --no-open`) is the plain run with that flag.
const command = !process.argv[2] || process.argv[2].startsWith('--') ? 'run' : process.argv[2];

function readPid() {
  try { return JSON.parse(fs.readFileSync(pidFile, 'utf8')); } catch { return null; }
}

function isAlive(pid) {
  // Signal 0 only asks whether the process exists; it stops nothing.
  try { process.kill(pid, 0); return true; } catch { return false; }
}

function start() {
  const running = readPid();
  if (running && isAlive(running.pid)) {
    process.stdout.write(`flaude is already running: http://127.0.0.1:${running.port}\n`);
    return;
  }
  fs.mkdirSync(dataDir, { recursive: true });
  const log = path.join(dataDir, 'flaude.log');
  const out = fs.openSync(log, 'a');
  const child = spawn(process.execPath, [__filename, 'run'], { detached: true, windowsHide: true, stdio: ['ignore', out, out] });
  child.unref();
  const port = process.env.FLAUDE_PORT || process.env.KE_PORT || 4497;
  process.stdout.write(`\n${mark.text(true)}\n\nflaude: http://127.0.0.1:${port}\nlog: ${log}\n`);
}

const args = process.argv.slice(3);
const flag = (name) => args.includes(name);
const waitMs = (() => { const at = args.indexOf('--wait'); const n = at < 0 ? 600 : Number(args[at + 1]); return (Number.isFinite(n) && n >= 0 ? n : 600) * 1000; })();

/** One call to the running server; what it answered, whatever the status. */
function asker(port) {
  return (route, body) => fetch(`http://127.0.0.1:${port}${route}`, body === undefined ? { signal: AbortSignal.timeout(5000) }
    : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(5000) })
    .then(async (res) => ({ status: res.status, body: await res.json().catch(() => ({})) }));
}

async function status() {
  const { countBusy, busyLine, pagesLine } = require(path.join(root, 'lib', 'resting.js'));
  const running = readPid();
  if (!running || !isAlive(running.pid)) {
    process.stdout.write(flag('--json') ? `${JSON.stringify({ running: false })}\n` : 'flaude is not running\n');
    process.exitCode = 3;
    return;
  }
  const ask = asker(running.port);
  // An older server has no /api/busy: its list says the same.
  const busy = await ask('/api/busy').then((seen) => (seen.status === 200 ? seen.body
    : ask('/api/list').then((list) => ({ ...countBusy(list.body.rows || []), resting: false }))), () => null);
  if (flag('--json')) { process.stdout.write(`${JSON.stringify({ running: true, pid: running.pid, port: running.port, ...(busy || { unreachable: true }) })}\n`); return; }
  const pages = busy ? pagesLine(busy.pages) : '';
  process.stdout.write(`flaude: http://127.0.0.1:${running.port} (pid ${running.pid})\n${busy ? busyLine(busy) : 'it does not answer'}\n${pages ? `${pages}\n` : ''}`);
}

/** @returns {Promise<boolean>} whether nothing of it is running any more */
async function stop() {
  const { stopWhenQuiet } = require(path.join(root, 'lib', 'resting.js'));
  const running = readPid();
  if (!running || !isAlive(running.pid)) {
    process.stdout.write('flaude is not running\n');
    fs.rmSync(pidFile, { force: true });
    return true;
  }
  const done = await stopWhenQuiet({ ask: asker(running.port), atOnce: flag('--now'), waitMs, now: Date.now,
    say: (line) => process.stdout.write(`${line}\n`), sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    stopNow: () => { process.kill(running.pid); fs.rmSync(pidFile, { force: true }); } });
  if (done.stopped) { process.stdout.write(`flaude stopped (pid ${running.pid})\n`); return true; }
  process.stdout.write('still at work: nothing was stopped (--now stops at once)\n');
  process.exitCode = 2;
  return false;
}

/** Stopped as above, started on the port it had, and looked at until it answers. */
async function restart() {
  const was = readPid();
  if (!(await stop())) return;
  if (was && was.port && !process.env.FLAUDE_PORT && !process.env.KE_PORT) process.env.FLAUDE_PORT = String(was.port);
  const port = process.env.FLAUDE_PORT || process.env.KE_PORT || 4497;
  const ask = asker(port);
  // The port is free a moment after the old one is gone.
  await new Promise((resolve) => setTimeout(resolve, 500));
  start();
  for (let tries = 0; tries < 40; tries += 1) {
    await new Promise((resolve) => setTimeout(resolve, 250));
    const up = await ask('/api/state').then((seen) => seen.status === 200, () => false);
    if (up) { process.stdout.write('flaude is back up\n'); return; }
  }
  process.stdout.write('flaude was started but does not answer yet: see the log\n');
  process.exitCode = 1;
}

const isFolder = (given) => { try { return fs.statSync(given).isDirectory(); } catch { return false; } };

/** `flaude .`: a tile to work in that folder, in the Flaude that is running or one started now. */
function here(folder) {
  const { openHere, browserCommand } = require(path.join(root, 'lib', 'here.js'));
  const running = readPid();
  const port = (running && isAlive(running.pid) && running.port) || process.env.FLAUDE_PORT || process.env.KE_PORT || 4497;
  const url = `http://127.0.0.1:${port}`;
  const json = (res) => (res.ok ? res.json() : res.json().catch(() => ({})).then((body) => { throw new Error(body.error || `flaude answered ${res.status}`); }));
  return openHere({
    dir: path.resolve(folder),
    url,
    quiet: Boolean(process.env.FLAUDE_NO_BROWSER),
    alive: () => fetch(`${url}/api/state`).then((res) => res.ok, () => false),
    start,
    post: (route, body) => fetch(url + route, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(json),
    show: (address) => { const [program, args] = browserCommand(process.platform, address); const opened = spawn(program, args, { detached: true, stdio: 'ignore', windowsHide: true });
      // No way to bring a page up on this machine: the address is printed anyway.
      opened.on('error', () => undefined);
      opened.unref(); },
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  }).then((made) => { process.stdout.write(`flaude: a tile to work in ${path.resolve(folder)}\n${made.url}\n`); },
    (err) => { process.stderr.write(`flaude: ${err.message}\n`); process.exitCode = 1; });
}

/** `flaude open`: Flaude in its own window (lib/openapp.js), started in the background first if it is not running. */
async function openApp() {
  const { appCommand } = require(path.join(root, 'lib', 'openapp.js'));
  const { browserCommand } = require(path.join(root, 'lib', 'here.js'));
  const running = readPid();
  const port = (running && isAlive(running.pid) && running.port) || process.env.FLAUDE_PORT || process.env.KE_PORT || 4497;
  const url = `http://127.0.0.1:${port}`;
  const alive = () => fetch(`${url}/api/state`, { signal: AbortSignal.timeout(2000) }).then((res) => res.ok, () => false);
  if (!(await alive())) {
    start();
    for (let tries = 0; tries < 40 && !(await alive()); tries += 1) await new Promise((resolve) => setTimeout(resolve, 250));
  }
  const made = appCommand({ platform: process.platform, env: process.env, url, exists: (file) => fs.existsSync(file), readdir: (dir) => fs.readdirSync(dir) });
  const [program, args] = made ? [made.program, made.args] : browserCommand(process.platform, url);
  const opened = spawn(program, args, { detached: true, stdio: 'ignore', windowsHide: true });
  // No way to bring a window up on this machine: the address is printed anyway.
  opened.on('error', () => undefined);
  opened.unref();
  const how = !made ? 'no Chrome or Edge found, so in the browser' : made.installed ? 'the installed app' : 'an app window (install it from the address bar for an icon of its own)';
  process.stdout.write(`flaude: ${url} in ${how}\n`);
}

/** The server as a child, started again after it updates itself (lib/supervise.js). */
function run() {
  const { supervise, putBackFrom } = require(path.join(root, 'lib', 'supervise.js'));
  const flags = process.argv.slice(2).filter((one) => one.startsWith('--'));
  const probation = Number(process.env.FLAUDE_UPDATE_PROBATION_MS);
  const watching = supervise({
    spawnServer: () => spawn(process.execPath, [path.join(root, 'server.js'), ...flags], { stdio: ['inherit', 'inherit', 'inherit', 'ipc'], windowsHide: true }),
    putBack: putBackFrom(dataDir),
    say: (line) => process.stdout.write(`${line}\n`),
    exit: (code) => process.exit(code),
    ...(Number.isFinite(probation) && probation > 0 ? { probationMs: probation } : {}),
  });
  // Ctrl+C reaches the server too, and it ends by itself; a second one ends it at once.
  let asked = 0;
  const onStop = () => { asked += 1; if (asked > 1) watching.stop(); };
  process.on('SIGINT', onStop);
  process.on('SIGTERM', () => watching.stop());
}

/** `flaude update`: asked of the running server, or done here when none runs. */
async function update() {
  const running = readPid();
  if (running && isAlive(running.pid)) return updateRunning(running);
  const { installOf, latestOf, prepare, swap, sideOf, sourceOf } = require(path.join(root, 'lib', 'update.js'));
  const url = sourceOf(process.env, require(path.join(root, 'package.json')));
  const install = await installOf({ root, url });
  if (!install.clean) { process.stdout.write(`flaude: this copy does not update itself (${install.reason})\n`); process.exitCode = 1; return; }
  const latest = await latestOf({ url });
  if (!latest) { process.stdout.write('flaude: could not reach the public main\n'); process.exitCode = 1; return; }
  if (latest === install.current) { process.stdout.write('flaude: already the newest\n'); return; }
  const ready = await prepare({ root, kind: install.kind, url, from: install.current, side: sideOf(root, install.kind, os.tmpdir()) });
  await swap({ root, kind: install.kind, from: install.current, ready });
  process.stdout.write(`flaude: updated to ${ready.date.slice(0, 10)}\n${ready.subjects.map((one) => `  ${one}`).join('\n')}\n`);
}

async function updateRunning(running) {
  const ask = asker(running.port);
  const until = Date.now() + waitMs;
  for (let told = false; ;) {
    const said = await ask('/api/update', { force: flag('--now') }).catch(() => ({ status: 0, body: { error: 'it does not answer' } }));
    if (said.status === 200 && said.body.already) { process.stdout.write('flaude: already the newest\n'); return; }
    if (said.status === 200) break;
    if (!said.body.busy || Date.now() >= until) { process.stdout.write(`flaude: ${said.body.error || said.status}\n`); process.exitCode = 2; return; }
    if (!told) { process.stdout.write('flaude: waiting for the work to end (--now does not wait)\n'); told = true; }
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
  process.stdout.write('flaude: updating; it starts again by itself\n');
  // Up again on the same port once the new version answers.
  for (let tries = 0; tries < 120; tries += 1) {
    await new Promise((resolve) => setTimeout(resolve, 500));
    const back = readPid();
    if (back && back.pid !== running.pid && isAlive(back.pid)) { process.stdout.write('flaude is back up\n'); return; }
  }
  process.stdout.write('flaude has not come back yet: see its window or the log\n');
  process.exitCode = 1;
}

if (command === 'run') run();
else if (command === 'update') update().catch((err) => { process.stdout.write(`flaude: the update did not go through: ${err.message}\n`); process.exitCode = 1; });
else if (command === 'open') openApp();
else if (command === 'start') start();
else if (command === 'stop') stop();
else if (command === 'restart') restart();
else if (command === 'status') status();
else if (isFolder(command)) here(command);
else {
  process.stdout.write('usage: flaude [start|stop|restart|status|open|update|<folder>]\n');
  process.exitCode = 1;
}
