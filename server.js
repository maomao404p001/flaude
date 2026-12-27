/** Reads the settings, builds the app, listens on this machine only. Nothing else lives here. */
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { create } = require('./app');
const { lookupHooks } = require('./lib/chat');
const { projectsDir } = require('./lib/sessions');
const { copyOf } = require('./lib/copy');
const { startLines, shouldOpen, pageSeen } = require('./lib/startup');
const { browserCommand } = require('./lib/here');
const { sourceOf } = require('./lib/update');
const { RESTART_CODE } = require('./lib/updater');
const { trace } = require('./lib/updatetrace');
const { readRemote } = require('./lib/remoteconfig');

/** FLAUDE_X, or the older KE_X name. */
function setting(name) {
  const value = process.env[`FLAUDE_${name}`];
  return value === undefined || value === '' ? process.env[`KE_${name}`] : value;
}

function readNumber(name, fallback) {
  const raw = setting(name);
  if (raw === undefined || raw === '') return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0) throw new Error(`FLAUDE_${name} must be a number, got "${raw}"`);
  return value;
}

const port = readNumber('PORT', 4497);
const dataDir = setting('DATA_DIR') || path.join(os.homedir(), '.flaude');
const pidFile = path.join(dataDir, 'flaude.pid');
// Read before the server starts: a page connecting right away must not make this a later run.
const firstRun = !pageSeen(dataDir);
// Not on ~/.flaude: a test or development copy, walled off from the sessions outside Flaude (lib/copy.js).
const copy = copyOf({ dataDir, env: process.env });
// Updating itself: the main copy only (a test or development copy never asks GitHub anything), unless a source is
// named for it (tests); never with FLAUDE_NO_UPDATE=1. Whether this copy may change itself is decided in lib/update.js.
const updateFrom = sourceOf({ FLAUDE_UPDATE_REMOTE: setting('UPDATE_REMOTE') }, require('./package.json'));
const updating = setting('NO_UPDATE') !== '1' && (copy.main || Boolean(setting('UPDATE_REMOTE'))) && updateFrom;
// The phone's port: only when the person put <data>/remote.json there themselves (lib/remoteconfig.js).
const remote = readRemote(dataDir, port);
if (remote.error) process.stderr.write(`flaude: 手機沒有打開，${remote.error}\n`);
const app = create({
  update: updating ? { root: __dirname, url: updateFrom, supervised: typeof process.send === 'function', restart: restartForUpdate,
    times: { firstMs: readNumber('UPDATE_FIRST_MS', undefined), tickMs: readNumber('UPDATE_TICK_MS', undefined), everyMs: readNumber('UPDATE_EVERY_MS', undefined) } } : null,
  dataDir,
  remote,
  // Where a claude process's Html tool calls back to (lib/htmlmcp.js).
  port,
  walled: !copy.outside,
  // File tiles: a copy reads and writes only in its data folder and FLAUDE_FILES_ROOT, unless FLAUDE_REAL_FILES=1 (lib/filedoc.js).
  fileWall: { walled: !copy.main && setting('REAL_FILES') !== '1', roots: [dataDir, setting('FILES_ROOT')].filter(Boolean) },
  // 開新的: a copy makes a project folder only in its data folder or FLAUDE_NEW_ROOT, which then stands in for the derived parent.
  newProjects: { walled: !copy.main, roots: [dataDir, setting('NEW_ROOT')].filter(Boolean), parent: setting('NEW_ROOT') || '' },
  relayAt: readNumber('RELAY_AT', undefined),
  batonTimeoutMs: readNumber('BATON_TIMEOUT_MS', undefined),
  askTimeoutMs: readNumber('ASK_TIMEOUT_MS', undefined),
  // Where Claude Code keeps its transcripts: the time record is read from them. A copy reads none unless given a folder.
  transcriptsDir: copy.main ? projectsDir() : setting('TRANSCRIPTS_DIR') || undefined,
  // The limits Claude Code last fetched (lib/limits.js): read from its own file by the main copy only, or from FLAUDE_CLAUDE_JSON.
  // What the person keeps in mind about the subscription (lib/limits.js notesOf), shared with the terminal's status line.
  notesFile: copy.main ? path.join(os.homedir(), '.claude', 'usage-notes.json') : '',
  claudeJson: setting('CLAUDE_JSON') || (copy.main ? path.join(process.env.CLAUDE_CONFIG_DIR || os.homedir(), '.claude.json') : ''),
  // Optional lookup hooks of the person's own; with none, a chat sentence goes as it was typed.
  chatHooks: lookupHooks({ dataDir, setting: setting('LOOKUP_HOOKS') }),
});

const server = http.createServer(app.handler);
server.on('error', (err) => {
  trace(`server: cannot listen: ${err.message}`);
  process.stderr.write(`flaude: cannot listen on 127.0.0.1:${port} — ${err.message}\n`);
  process.exit(1);
});
server.listen(port, '127.0.0.1', () => {
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(pidFile, JSON.stringify({ pid: process.pid, port }));
  trace(`server: listening on ${port}`);
  process.stdout.write(`${startLines({ port, pid: process.pid })}\n`);
  if (shouldOpen({ argv: process.argv, env: process.env, seen: !firstRun })) openBrowser(`http://127.0.0.1:${port}`);
  // Under `flaude` (lib/supervise.js): it is told this one is up, which is how a new version proves itself.
  app.ready.then(() => { trace('server: up'); if (process.send) process.send({ up: true }); });
});

// On 127.0.0.1 too: only the tunnel on this machine reaches it, and it answers a paired phone (lib/remote.js).
const phoneServer = app.remote ? http.createServer(app.remote) : null;
if (phoneServer) {
  phoneServer.on('error', (err) => process.stderr.write(`flaude: 手機的 port ${remote.port} 開不起來 — ${err.message}\n`));
  phoneServer.listen(remote.port, '127.0.0.1', () => process.stdout.write(`手機：${remote.origin}（經由 127.0.0.1:${remote.port}）\n`));
}

/** The first run only: the page opens in his browser; with no way to open one, the address above is enough. */
function openBrowser(url) {
  const [program, args] = browserCommand(process.platform, url);
  const opened = require('child_process').spawn(program, args, { detached: true, stdio: 'ignore', windowsHide: true });
  opened.on('error', () => undefined);
  opened.unref();
}

function stop() {
  app.close();
  if (phoneServer) phoneServer.close();
  fs.rmSync(pidFile, { force: true });
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 3000).unref();
}
/** The new version is in place: this server ends so the supervisor starts it. */
function restartForUpdate() {
  trace('server: ending for the new version');
  app.close();
  server.close();
  if (phoneServer) phoneServer.close();
  // The pages have heard it is restarting; the answer of the route that asked goes out first.
  setTimeout(() => process.exit(RESTART_CODE), 300);
}
// The supervisor is gone (its window was closed): so is Flaude.
if (process.send) process.on('disconnect', stop);
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
