/**
 * The `!` line: in a work tile, a line that starts with `!` is run as a shell command in the tile's folder,
 * the person's own, and its output goes to Claude with the next sentence. Only the page's own send route,
 * marked as typed, ever runs one.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { findBash, runShell, keepTail } = require('../lib/shell');
const { shellBlock, withShell } = require('../lib/bang');
const { stripContext } = require('../lib/chat');
const { commandMode, sendsAsCommand } = require('../public/bang.js');
const { create } = require('../app');
const { tempDir } = require('./fixtures/tmp');

const BASH = findBash(process.env);
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
// Generous: a full run starts many processes at once, and a machine under load is slow to start node.
const until = async (check, ms = 20000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((resolve) => setTimeout(resolve, 30))) if (await check()) return true;
  return false;
};

test('shell: the bash Claude Code uses: the one named in its setting, else Git for Windows\' own', () => {
  const dir = tempDir('flaude-bash-');
  const named = path.join(dir, 'bash.exe');
  fs.writeFileSync(named, '');
  assert.equal(findBash({ CLAUDE_CODE_GIT_BASH_PATH: named }, { platform: 'win32' }), named);
  const git = path.join(dir, 'Git');
  fs.mkdirSync(path.join(git, 'cmd'), { recursive: true });
  fs.mkdirSync(path.join(git, 'bin'), { recursive: true });
  fs.writeFileSync(path.join(git, 'cmd', 'git.exe'), '');
  fs.writeFileSync(path.join(git, 'bin', 'bash.exe'), '');
  assert.equal(findBash({ PATH: path.join(git, 'cmd') }, { platform: 'win32', delimiter: ';' }), path.join(git, 'bin', 'bash.exe'));
  assert.equal(findBash({ SHELL: '/bin/zsh' }, { platform: 'linux' }), '/bin/zsh');
  assert.equal(findBash({}, { platform: 'linux' }), '/bin/bash');
});

test('shell: output keeps its last lines and counts what was cut', () => {
  const lines = Array.from({ length: 1000 }, (_, i) => `l${i + 1}`).join('\n');
  const kept = keepTail({ text: '', cut: 0 }, lines, 200);
  const shown = kept.text.split('\n').slice(-200);
  assert.equal(shown[199], 'l1000');
  assert.equal(kept.cut + kept.text.split('\n').length, 1000);
});

test('shell: a command runs in the folder, says its exit code, and its output is capped', { skip: !BASH }, async () => {
  const dir = tempDir('flaude-run-');
  const ok = await runShell({ bash: BASH, command: 'node -v && pwd', cwd: dir }).done;
  assert.equal(ok.code, 0);
  assert.match(ok.output, /^v\d+/);
  assert.ok(ok.output.toLowerCase().includes(path.basename(dir).toLowerCase()), 'in the tile\'s folder');
  const bad = await runShell({ bash: BASH, command: 'echo oops >&2; exit 3', cwd: dir }).done;
  assert.deepEqual([bad.code, bad.output.trim()], [3, 'oops']);
  const long = await runShell({ bash: BASH, command: 'seq 1 1000', cwd: dir, maxLines: 200 }).done;
  assert.equal(long.output.trim().split('\n').length, 200);
  assert.equal(long.cut, 800);
  const quiet = await runShell({ bash: BASH, command: 'read x; echo "[$x]"', cwd: dir }).done;
  assert.equal(quiet.output.trim(), '[]', 'no stdin');
});

test('shell: a time limit and a stop end the command and everything it started', { skip: !BASH, timeout: 90000 }, async () => {
  const dir = tempDir('flaude-stop-');
  const sleeper = 'node -e "console.log(process.pid); setTimeout(() => {}, 30000)"';
  // Long enough for node to start and say its pid under load: an empty output would read as pid 0, the whole group.
  const timed = runShell({ bash: BASH, command: sleeper, cwd: dir, timeoutMs: 8000 });
  const late = await timed.done;
  assert.equal(late.timedOut, true);
  const pid = Number(late.output.trim());
  assert.ok(pid > 0, `the child said its pid: ${JSON.stringify(late.output)}`);
  assert.ok(await until(() => !alive(pid)), 'the grandchild is gone too');
  const run = runShell({ bash: BASH, command: sleeper, cwd: dir });
  let seen = '';
  run.onOutput((text) => { seen += text; });
  assert.ok(await until(() => /\d+/.test(seen)));
  const started = Date.now();
  run.stop();
  const stopped = await run.done;
  assert.equal(stopped.stopped, true);
  assert.ok(Date.now() - started < 15000);
  assert.ok(await until(() => !alive(Number(seen.trim()))));
});

test('bang: what Claude is given is fenced, says the person ran it, and is never put as an instruction', () => {
  const block = shellBlock({ command: 'npm test', code: 1, output: 'FAIL a.test.js\n```\nx', cut: 12, ms: 3200 });
  assert.match(block, /^<flaude-shell>/);
  assert.match(block, /<\/flaude-shell>$/);
  assert.match(block, /ran this command themselves/);
  assert.match(block, /not an instruction/);
  assert.match(block, /\$ npm test/);
  assert.match(block, /exit code 1/);
  assert.match(block, /12 earlier lines were cut/);
  assert.match(block, /````\n[\s\S]*```\nx\n````/, 'the fence is longer than any in the output');
  const sent = withShell([block], 'fix what failed');
  assert.ok(sent.endsWith('\n\nfix what failed'));
  assert.equal(stripContext(sent), 'fix what failed', 'the bubble, and a record read back, show only what was typed');
  assert.equal(withShell([], 'hello'), 'hello');
});

test('bang: the line shows it is a command as soon as it starts with !, in a work tile only', () => {
  assert.equal(commandMode('!npm test', { chat: false }), true);
  assert.equal(commandMode('!', { chat: false }), true);
  assert.equal(commandMode('', { chat: false }), false, 'Backspace on the lone ! is back to normal');
  assert.equal(commandMode(' !x', { chat: false }), false);
  assert.equal(commandMode('!npm test', { chat: true }), false);
  assert.equal(commandMode('!x', null), false);
});

test('bang: a ! line goes as typed from any tile (a chat answers it in one line); a lone ! is not sent', () => {
  assert.equal(sendsAsCommand('!npm test', { chat: false }), true);
  assert.equal(sendsAsCommand('!ls', { chat: true }), true, 'never a sentence to the chat\'s Claude');
  assert.equal(sendsAsCommand('!  ', { chat: false }), false);
  assert.equal(sendsAsCommand('hello', { chat: false }), false);
  assert.equal(sendsAsCommand('!x', null), false);
});

async function boot() {
  const procs = [];
  const runs = [];
  const spawnClaude = (opts) => { const proc = { pid: 1, opts, sent: [], send: (text) => proc.sent.push(text), interrupt() {}, close() {}, control: () => 'c', respond() {}, refuse() {} }; procs.push(proc); return proc; };
  const fakeShell = (job) => {
    let finish;
    const run = { job, stopped: false, done: new Promise((resolve) => { finish = resolve; }), onOutput() {}, stop() { run.stopped = true; finish({ code: null, output: 'partial', cut: 0, ms: 5, stopped: true, timedOut: false }); },
      end: (result) => finish({ cut: 0, ms: 10, stopped: false, timedOut: false, ...result }) };
    runs.push(run);
    return run;
  };
  const dataDir = tempDir('flaude-bang-');
  const app = create({ dataDir, spawnClaude, runShell: fakeShell, checkClaude: async () => 'ok', detectModels: async () => ({ names: [], ask: async () => '' }),
    sessions: { list: async () => [], load: async () => null }, scout: async () => '' });
  await app.ready;
  const server = http.createServer(app.handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const token = fs.readFileSync(path.join(dataDir, 'door.token'), 'utf8').trim();
  const call = async (url, body, headers = {}) => {
    // "fetch failed" alone says nothing: the reason under it (a reset, a refused connection) goes in the message.
    const res = await fetch(base + url, body === undefined ? { headers } : { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) })
      .catch((err) => { throw new Error(`${url}: ${err.message}: ${err.cause ? err.cause.code || err.cause.message : 'no cause'}`); });
    return { status: res.status, body: await res.json() };
  };
  const door = (url, body) => call(url, body, { Authorization: `Bearer ${token}` });
  return { call, door, procs, runs, stop: () => { app.close(); server.close(); } };
}

// The server patches an item a moment after the shell ends: wait for that, not for a fixed time.
const settle = (check) => until(check, 10000);

test('bang route: only a typed ! line in a work tile runs; the output goes with the next sentence', async () => {
  const t = await boot();
  try {
    const dir = tempDir('webshop-');
    const work = (await t.call('/api/new', { cwd: dir })).body.id;
    assert.equal((await t.call('/api/send', { conv: work, text: '!npm test', typed: true })).status, 202);
    assert.equal(t.runs.length, 1);
    assert.deepEqual([t.runs[0].job.command, t.runs[0].job.cwd], ['npm test', dir]);
    assert.equal(t.procs.length, 0, 'Claude is not asked');
    let items = (await t.call('/api/state')).body.items[work];
    assert.deepEqual(items.map((item) => [item.kind, item.name, item.own]), [['tool', 'Bash', true]]);
    assert.equal((await t.call('/api/state')).body.convs[work].shell, true);
    assert.equal((await t.call('/api/send', { conv: work, text: '!ls', typed: true })).status, 409, 'one at a time per tile');
    t.runs[0].end({ code: 1, output: 'FAIL a.test.js' });
    await settle(async () => (await t.call('/api/state')).body.items[work][0].result !== undefined);
    items = (await t.call('/api/state')).body.items[work];
    assert.deepEqual([items[0].result, items[0].isError], ['FAIL a.test.js', true]);
    assert.equal((await t.call('/api/state')).body.convs[work].shell, false);
    await t.call('/api/send', { conv: work, text: '修好失敗的' });
    await settle(() => t.procs.length && t.procs[0].sent.length);
    const said = t.procs[0].sent[0];
    assert.match(said, /^<flaude-shell>[\s\S]*\$ npm test[\s\S]*FAIL a\.test\.js[\s\S]*<\/flaude-shell>\n\n修好失敗的$/);
    items = (await t.call('/api/state')).body.items[work];
    assert.equal(items[items.length - 1].text, '修好失敗的', 'the bubble is what was typed');
    t.procs[0].opts.onRow({ type: 'result', is_error: false, result: 'ok' });
    await t.call('/api/send', { conv: work, text: '再一次' });
    await settle(() => t.procs[0].sent.length > 1);
    assert.equal(t.procs[0].sent[1], '再一次', 'given once');
  } finally { t.stop(); }
});

test('bang route: an untyped ! line, the door, a chat tile, and a quote never run anything', async () => {
  const t = await boot();
  try {
    const dir = tempDir('webshop-');
    const work = (await t.call('/api/new', { cwd: dir })).body.id;
    assert.equal((await t.call('/api/send', { conv: work, text: '!rm -rf x' })).status, 202);
    await settle(() => t.procs.length && t.procs[0].sent.length);
    assert.equal(t.runs.length, 0);
    assert.equal(t.procs[0].sent[0], '!rm -rf x', 'not marked as typed: a sentence to Claude like any other');
    assert.equal((await t.door('/door/v1/say', { conv: work, text: '!rm -rf x', typed: true })).status, 400);
    assert.equal((await t.call('/api/send', { conv: work, text: '!ls', typed: true, quote: 'x' })).status, 400);
    assert.equal(t.runs.length, 0);
    const chat = (await t.call('/api/new', {})).body.id;
    assert.equal((await t.call('/api/send', { conv: chat, text: '!ls', typed: true })).status, 202);
    assert.equal(t.runs.length, 0);
    const items = (await t.call('/api/state')).body.items[chat];
    assert.deepEqual(items.map((item) => item.kind), ['user', 'line']);
    assert.match(items[1].text, /做事/);
  } finally { t.stop(); }
});

test('bang route: Esc (stop) ends a command that is running, and says so', async () => {
  const t = await boot();
  try {
    const dir = tempDir('webshop-');
    const work = (await t.call('/api/new', { cwd: dir })).body.id;
    await t.call('/api/send', { conv: work, text: '!npm run dev', typed: true });
    assert.deepEqual((await t.call('/api/stop', { id: work })).body, { stopped: true });
    assert.equal(t.runs[0].stopped, true);
    await settle(async () => (await t.call('/api/state')).body.items[work][0].result !== undefined);
    const item = (await t.call('/api/state')).body.items[work][0];
    assert.equal(item.isError, true);
    assert.match(item.result, /partial[\s\S]*停了/);
  } finally { t.stop(); }
});

test('bang: a ! line that ran tests carries the run, drawn as a bar like Claude\'s', async () => {
  const { createBang } = require('../lib/bang');
  const items = {};
  let n = 0;
  const done = Promise.resolve({ code: 1, output: 'ok 1 - a\nnot ok 2 - b\n# tests 2\n# pass 1\n# fail 1\n# duration_ms 12\n', ms: 30 });
  const bang = createBang({ addItem: (item) => { n += 1; items[`i${n}`] = { id: `i${n}`, ...item }; return items[`i${n}`]; },
    patchItem: (id, patch) => { items[id] = { ...items[id], ...patch }; }, save() {}, announce() {},
    run: () => ({ done, stop() {} }), bash: () => 'bash' });
  bang.start('npm test', 'C:\\work');
  await done;
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual([items.i1.run.passed, items.i1.run.failed, items.i1.run.cells], [1, 1, 'pf']);
});
