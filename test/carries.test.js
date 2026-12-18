const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { carriesOf, estimate, memoryDirOf } = require('../lib/carries');
const { interpretRow: fromRow } = require('../lib/rows');
const { tempDir } = require('./fixtures/tmp');

function tree(files) {
  const root = tempDir('flaude-carries-');
  Object.entries(files).forEach(([rel, text]) => {
    const file = path.join(root, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  });
  return root;
}

test('carries: the estimate counts English at about four characters a token and CJK at one each', () => {
  assert.equal(estimate('abcdefgh'), 2);
  assert.equal(estimate('中文字'), 3);
  assert.equal(estimate(''), 0);
});

test('carries: the memory folder is the one Claude Code names after the folder, unless the session said', () => {
  assert.equal(memoryDirOf('C:\\code\\webshop', 'C:\\home\\.claude', null), path.join('C:\\home\\.claude', 'projects', 'C--code-webshop', 'memory'));
  assert.equal(memoryDirOf('C:\\x', 'C:\\h', { memory: 'D:\\mem\\' }), 'D:\\mem\\');
});

test('carries: instructions, the project chain, rules, memory, skills, MCP servers and hooks, each with size and last change', async () => {
  const root = tree({
    'home/.claude/CLAUDE.md': 'Global rules here.',
    'home/.claude/rules/style.md': '# Style\nKeep it small.',
    'home/.claude/settings.json': JSON.stringify({ hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'node guard.js' }] }], Stop: [{ hooks: [{ type: 'command', command: 'x' }, { type: 'command', command: 'y' }] }] } }),
    'home/.claude/skills/tidy/SKILL.md': '---\nname: tidy\ndescription: Tidy a folder when asked.\n---\nLong body that is only read when used.',
    'code/CLAUDE.md': 'Parent rules.',
    'code/webshop/CLAUDE.md': 'Shop rules.',
    'code/webshop/.claude/rules/api.md': 'API rules.',
    'code/webshop/.claude/settings.local.json': JSON.stringify({ hooks: { PostToolUse: [{ hooks: [{ type: 'command', command: 'fmt' }] }] } }),
    'mem/MEMORY.md': '- [One](one.md) - a fact',
    'mem/one.md': '---\nname: one\n---\nA fact.',
  });
  const home = path.join(root, 'home');
  const cwd = path.join(root, 'code', 'webshop');
  const loaded = { skills: ['tidy', 'gone'], mcp: [{ name: 'notes', status: 'connected', source: 'user' }], plugins: [], memory: path.join(root, 'mem') };
  const got = await carriesOf({ cwd, home, claudeDir: path.join(home, '.claude'), loaded });
  // The scratch tree sits in the system's temp folder: what lies on the real way down to it is not this test's.
  const kinds = (kind) => got.rows.filter((row) => row.kind === kind && (!row.path || row.path.startsWith(root)));
  assert.deepEqual(kinds('instructions').map((row) => path.relative(root, row.path)), [path.join('home', '.claude', 'CLAUDE.md'), path.join('home', '.claude', 'rules', 'style.md')]);
  assert.deepEqual(kinds('project').map((row) => path.relative(root, row.path)), [path.join('code', 'CLAUDE.md'), path.join('code', 'webshop', 'CLAUDE.md'), path.join('code', 'webshop', '.claude', 'rules', 'api.md')]);
  assert.deepEqual(kinds('memory').map((row) => [path.basename(row.path), row.when]), [['MEMORY.md', 'start'], ['one.md', 'asked']]);
  const skill = kinds('skill');
  assert.deepEqual(skill.map((row) => row.name), ['tidy', 'gone']);
  assert.equal(skill[0].tokens, estimate('Tidy a folder when asked.'), 'a skill brings its description; the body comes when it is used');
  assert.equal(skill[1].path, '');
  assert.deepEqual(kinds('mcp').map((row) => [row.name, row.note]), [['notes', 'connected · user']]);
  assert.deepEqual(kinds('hook').map((row) => [row.name, path.basename(row.path)]), [['PreToolUse · Bash · 1', 'settings.json'], ['Stop · 2', 'settings.json'], ['PostToolUse · 1', 'settings.local.json']]);
  const first = kinds('instructions')[0];
  assert.equal(first.tokens, estimate('Global rules here.'));
  assert.ok(first.changed > 0);
  assert.equal(got.confirmed, true);
});

test('carries: before any turn, what the session would say is not known and the sheet says so', async () => {
  const root = tree({ 'home/.claude/CLAUDE.md': 'x' });
  const got = await carriesOf({ cwd: path.join(root, 'code'), home: path.join(root, 'home'), claudeDir: path.join(root, 'home', '.claude'), loaded: null });
  assert.equal(got.confirmed, false);
  assert.equal(got.rows.filter((row) => row.kind === 'skill' || row.kind === 'mcp').length, 0);
});

test('carries: the init row of a turn tells which skills, MCP servers, plugins and memory folder were loaded', () => {
  const ops = fromRow({ type: 'system', subtype: 'init', session_id: 's', skills: ['a', 7], mcp_servers: [{ name: 'n', status: 'pending', source: 'user' }],
    plugins: [{ name: 'p', path: 'C:\\p' }], memory_paths: { auto: 'C:\\m\\' } });
  assert.deepEqual(ops[0].loaded, { skills: ['a'], mcp: [{ name: 'n', status: 'pending', source: 'user' }], plugins: [{ name: 'p', path: 'C:\\p' }], memory: 'C:\\m\\' });
});

test('carries: a tile remembers what its latest turn started with, also across a restart', async () => {
  const { createWorkspace } = require('../lib/workspace');
  const { createStore } = require('../lib/store');
  const { createOthers } = require('../lib/others');
  const procs = [];
  const dir = tempDir('flaude-carries-ws-');
  const ws = createWorkspace({ store: createStore(dir), emit: () => {}, others: createOthers({ emit: () => {} }),
    spawnClaude: (opts) => { const proc = { opts, send() {}, interrupt() {}, close() {} }; procs.push(proc); return proc; }, relayAt: 250000,
    homeDir: 'C:\\home', chatDir: 'C:\\data\\chat', saveBaton: () => 'b.md', sessions: { list: async () => [], load: async () => null }, keepImage: () => 'i', saveDelayMs: 0 });
  const id = ws.snapshot().tiles[0];
  assert.equal(ws.startedWithOf(id).loaded, null);
  await ws.send(id, { text: 'hi' });
  procs[0].opts.onRow({ type: 'system', subtype: 'init', session_id: 'x', skills: ['tidy'], memory_paths: { auto: 'C:\\m\\' } });
  assert.deepEqual(ws.startedWithOf(id).loaded.skills, ['tidy']);
  assert.equal(ws.startedWithOf('nope'), null);
  ws.shutdown();
  const again = createWorkspace({ store: createStore(dir), emit: () => {}, others: createOthers({ emit: () => {} }), spawnClaude: () => ({ send() {}, interrupt() {}, close() {} }), relayAt: 250000,
    homeDir: 'C:\\home', chatDir: 'C:\\data\\chat', saveBaton: () => 'b.md', sessions: { list: async () => [], load: async () => null }, keepImage: () => 'i', saveDelayMs: 0 });
  assert.deepEqual(again.startedWithOf(id).loaded.skills, ['tidy'], 'kept after Flaude starts again, until the next turn says otherwise');
  again.shutdown();
});
