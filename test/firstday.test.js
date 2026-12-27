/**
 * A newcomer's first day, on the server: the real server.js started on a machine that has never seen Claude
 * Code at work: a home folder with no projects, no transcripts, nothing installed, and Flaude's data folder
 * not made yet. Each step a newcomer takes in their first minutes has to answer here, not just on a machine
 * that is full of history (the other tests). The walk itself, with the page, is in docs/first-day.md.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

// Not a port another test's server can be handed at the same time (test/fixtures/port.js).
const { quietPort: freePort } = require('./fixtures/port');
const { tempDir } = require('./fixtures/tmp');

const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
// Each wait ends as soon as what it waits for is true; the ceiling is only for a machine under load (another
// full test run beside this one once took the first answer past 14 s).
const CEILING_MS = 60000;
async function until(check, ms = CEILING_MS) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const seen = await check();
    if (seen) return seen;
    await wait(50);
  }
  return null;
}

/**
 * A logged-in claude that answers each sentence with one short line, in the rows claude -p streams, and keeps
 * a transcript where Claude Code keeps them (~/.claude/projects), which is how a folder becomes a project.
 */
const STAND_IN = `
// Each run leaves its process id beside it: the test waits for every one of them to be gone before it ends.
require('fs').mkdirSync(require('path').join(__dirname, 'ran'), { recursive: true });
require('fs').writeFileSync(require('path').join(__dirname, 'ran', String(process.pid)), '');
const args = process.argv.slice(2);
const out = (row) => process.stdout.write(JSON.stringify(row) + '\\n');
if (args[0] === 'auth') { out({ loggedIn: true }); process.exit(0); }
if (args.includes('--version')) { process.stdout.write('2.1.346 (Claude Code)\\n'); process.exit(0); }
const at = args.indexOf('--session-id') >= 0 ? args.indexOf('--session-id') : args.indexOf('--resume');
const session = at >= 0 ? args[at + 1] : require('crypto').randomUUID();
require('readline').createInterface({ input: process.stdin }).on('line', (line) => {
  let row; try { row = JSON.parse(line); } catch { return; }
  if (row.type === 'control_request') { out({ type: 'control_response', response: { subtype: 'success', request_id: row.request_id, response: {} } }); return; }
  if (row.type !== 'user') return;
  const fs = require('fs'); const path = require('path');
  const kept = path.join(require('os').homedir(), '.claude', 'projects', process.cwd().replace(/[^A-Za-z0-9]/g, '-'));
  fs.mkdirSync(kept, { recursive: true });
  fs.appendFileSync(path.join(kept, session + '.jsonl'), JSON.stringify({ type: 'user', cwd: process.cwd(), sessionId: session }) + '\\n');
  const asked = JSON.stringify(row.message || '');
  const text = asked.length > 200 ? '要做什麼：一個寫小說的工具，一頁就好，左邊大綱右邊正文，之後再加自動存檔。' : '好，從這裡開始。';
  out({ type: 'system', subtype: 'init', cwd: process.cwd(), session_id: session, tools: [], mcp_servers: [], model: 'stand-in', permissionMode: 'default', slash_commands: [] });
  if (row.uuid) out({ type: 'user', message: { role: 'user', content: 'x' }, session_id: session, uuid: row.uuid, isReplay: true });
  out({ type: 'assistant', message: { id: 'm' + Date.now(), role: 'assistant', content: [{ type: 'text', text }], usage: { input_tokens: 5, output_tokens: 5 } }, session_id: session });
  out({ type: 'result', subtype: 'success', is_error: false, result: text, session_id: session, usage: { input_tokens: 5, output_tokens: 5 } });
});
`;

function standInClaude(dir) {
  const script = path.join(dir, 'claude-standin.js');
  fs.writeFileSync(script, STAND_IN);
  if (process.platform === 'win32') fs.writeFileSync(path.join(dir, 'claude.cmd'), `@"${process.execPath}" "${script}" %*\r\n`);
  else { fs.writeFileSync(path.join(dir, 'claude'), `#!/bin/sh\nexec "${process.execPath}" "${script}" "$@"\n`); fs.chmodSync(path.join(dir, 'claude'), 0o755); }
}

const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (err) { return err.code === 'EPERM'; } };

/**
 * The real end of a Flaude: its pid file taken away by its own stop, and every claude it started gone. On Windows
 * a claude runs under a cmd shim, and a parent that ends does not take that child with it: the folder it works in
 * cannot be removed while it lives.
 */
async function endOfAll(home, bin) {
  const pidFile = path.join(home, '.flaude', 'flaude.pid');
  const ran = () => { try { return fs.readdirSync(path.join(bin, 'ran')).map(Number); } catch { return []; } };
  assert.ok(ran().length > 0, 'a claude was started, so there is one to wait for');
  const ended = await until(() => !fs.existsSync(pidFile) && ran().every((pid) => !alive(pid)), CEILING_MS);
  assert.ok(ended, `Flaude ended with its pid file ${fs.existsSync(pidFile) ? 'still there' : 'gone'} and claude still running: ${ran().filter(alive).join(', ')}`);
}

/** server.js with nothing but a home folder: no FLAUDE_ settings at all, as `npx` or `npm start` runs it. */
async function startEmpty() {
  const scratch = tempDir('flaude-firstday-');
  const home = path.join(scratch, 'home');
  const bin = path.join(scratch, 'bin');
  // Its own temp folder: the real one holds this scratch area, and folders under temp are never projects.
  const temp = path.join(scratch, 'temp');
  [home, bin, temp].forEach((dir) => fs.mkdirSync(dir));
  standInClaude(bin);
  const port = await freePort();
  const env = { ...process.env, PATH: `${bin}${path.delimiter}${process.env.PATH || process.env.Path || ''}`, HOME: home, USERPROFILE: home, TEMP: temp, TMP: temp, TMPDIR: temp, FLAUDE_PORT: String(port) };
  Object.keys(env).filter((name) => /^(FLAUDE_|KE_|CLAUDE_)/.test(name) && name !== 'FLAUDE_PORT').forEach((name) => { delete env[name]; });
  // A first run opens the browser (lib/startup.js): never from a test, on the screen of whoever runs it.
  env.FLAUDE_NO_BROWSER = '1';
  // Its data folder is the stand-in home's ~/.flaude, the main copy's place: it must not ask GitHub for a new version.
  env.FLAUDE_NO_UPDATE = '1';
  delete env.Path;
  const child = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], { env, cwd: home, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
  let said = '';
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`server.js did not start: ${said}`)), CEILING_MS);
    const hear = (chunk) => { said += chunk; if (said.includes(`127.0.0.1:${port}`)) { clearTimeout(timer); resolve(); } };
    child.stdout.on('data', hear);
    child.stderr.on('data', hear);
    child.on('exit', (code) => { clearTimeout(timer); reject(new Error(`server.js ended (${code}): ${said}`)); });
  });
  const stopped = new Promise((resolve) => child.on('exit', resolve));
  // Stopped the way its supervisor stops it, by letting go of the channel: Flaude then runs its own stop, which
  // ends the claudes it started and takes its pid file away. A kill on Windows ends it with none of that done.
  const stop = async () => {
    if (child.connected) child.disconnect();
    const late = setTimeout(() => child.kill(), CEILING_MS);
    await stopped;
    clearTimeout(late);
    await endOfAll(home, bin);
    // A claude begun just before the end may not have left its process id yet: it ends by itself, and until it has,
    // Windows keeps the folder it stands in. One that never ends fails here.
    const removed = await until(() => { try { fs.rmSync(scratch, { recursive: true, force: true }); } catch { /* still held */ } return !fs.existsSync(scratch); });
    assert.ok(removed, `something still holds ${scratch}`);
  };
  return { base: `http://127.0.0.1:${port}`, home, said: () => said, stop };
}

const sameDir = (a, b) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();

test('first day: an empty machine starts, chats, makes its first project and works in it', { timeout: 4 * CEILING_MS }, async () => {
  const server = await startEmpty();
  const json = async (url, options) => { const res = await fetch(`${server.base}${url}`, options); return { status: res.status, body: await res.json().catch(() => null) }; };
  const post = (url, body) => json(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  try {
    assert.equal(fs.existsSync(path.join(server.home, '.flaude')), true, 'its data folder is made in the home folder');
    assert.match(server.said(), /關掉.*停.*Ctrl\+C/, 'the terminal says the window keeps it running');
    assert.equal((await fetch(`${server.base}/`)).status, 200, 'the page');
    const state = await json('/api/state');
    assert.equal(state.status, 200, 'state answers');

    const listed = await json('/api/projects');
    assert.equal(listed.status, 200);
    assert.equal(listed.body.projects.length, 1, 'only home is listed');
    assert.equal(listed.body.projects[0].home, true);
    assert.ok(sameDir(listed.body.projects[0].cwd, server.home));

    const managed = await json('/api/manager');
    assert.equal(managed.status, 200, 'the file manager');
    assert.deepEqual(managed.body.rows, [], 'with no rows');
    const installed = await json('/api/installed');
    assert.equal(installed.status, 200, 'nothing installed is fine');
    assert.deepEqual(installed.body.things || [], []);

    const chat = (await post('/api/new', {})).body.id;
    assert.match(chat, /^c-/, 'a chat can be started');
    assert.equal((await post('/api/send', { conv: chat, text: '我想做一個寫小說的工具' })).status, 202, 'its first sentence is taken');
    const answered = await until(async () => {
      const conv = (await json('/api/state')).body.convs[chat];
      return conv && conv.reply && !conv.waiting && !conv.queued ? conv : null;
    });
    assert.ok(answered, 'and answered');
    const carried = await json(`/api/carries?id=${chat}`);
    assert.equal(carried.status, 200, 'what a tile carries answers for a chat');

    const parent = await json('/api/newproject');
    assert.equal(parent.status, 200);
    assert.ok(path.isAbsolute(parent.body.parent) && parent.body.parent.startsWith(server.home), `a usable parent under home: ${parent.body.parent}`);
    const made = await post('/api/handoff', { id: chat, create: 'novel-tool', typed: true });
    assert.equal(made.status, 200, `the first project folder is made: ${JSON.stringify(made.body)}`);
    const folder = path.join(parent.body.parent, 'novel-tool');
    assert.equal(fs.statSync(folder).isDirectory(), true);
    const work = made.body.id;
    const working = await until(async () => {
      const conv = (await json('/api/state')).body.convs[work];
      return conv && sameDir(conv.cwd, folder) && conv.reply && !conv.waiting ? conv : null;
    }, 20000);
    assert.ok(working, `and the work tile is at work there: ${JSON.stringify((await json('/api/state')).body.convs[work])}`);
    assert.equal((await json(`/api/carries?id=${work}`)).status, 200);
    const missing = await json(`/api/isfolder?path=${encodeURIComponent(path.join(server.home, 'no-such'))}`);
    assert.deepEqual(missing.body, { ok: false, error: '找不到這個資料夾' }, 'a typed folder that is not there is said so');
    assert.equal((await json(`/api/isfolder?path=${encodeURIComponent(folder)}`)).body.ok, true);
    assert.equal((await post('/api/new', { create: 'second-tool' })).status, 403, 'a folder is made only on his Enter');
    const second = await post('/api/new', { create: 'second-tool', typed: true });
    assert.equal(second.status, 200, `Alt+Shift+Enter's 開新專案 makes a folder and a tile: ${JSON.stringify(second.body)}`);
    assert.equal(fs.statSync(path.join(parent.body.parent, 'second-tool')).isDirectory(), true);
    assert.equal((await post('/api/new', { create: 'second-tool', typed: true })).body.exists, true, 'made once, then offered');
    assert.ok(sameDir(parent.body.home, server.home), 'the sheet is told where home is, to show the parent from ~');
    const after = await json('/api/projects');
    // By its real name: Claude records the folder as the system resolves it (on a Mac /private/var for /var).
    const realDir = (dir) => { try { return fs.realpathSync.native(dir); } catch { return dir; } };
    assert.ok(after.body.projects.some((one) => sameDir(realDir(one.cwd), realDir(folder))), 'the new project is on the list afterwards');
  } finally {
    await server.stop();
  }
});
