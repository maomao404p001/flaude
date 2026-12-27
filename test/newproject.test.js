/**
 * 開新的: a chat's conclusion taken to a project that does not exist yet. The folder is made where his
 * projects mostly live (derived, never written in), under a name he types; nothing else is made.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { commonParent, checkNewName, makeProjectFolder } = require('../lib/newproject');
const { tempDir } = require('./fixtures/tmp');

const at = (...parts) => path.join(os.tmpdir(), ...parts);

test('new project: the parent is the folder most of his projects sit in, the latest used breaking a tie', () => {
  const rows = [
    { cwd: at('code', 'webshop'), name: 'webshop', at: 10, count: 3 },
    { cwd: at('code', 'blog'), name: 'blog', at: 9, count: 1 },
    { cwd: at('work', 'api'), name: 'api', at: 50, count: 9 },
    { cwd: at('code', 'notes'), name: 'notes', at: 8, count: 1 },
    { cwd: os.homedir(), name: 'home', at: 99, count: 40, home: true },
  ];
  assert.equal(commonParent(rows), at('code'));
  assert.equal(commonParent([{ cwd: at('a', 'x'), at: 1 }, { cwd: at('b', 'y'), at: 2 }]), at('b'), 'a tie: the latest');
  assert.equal(commonParent([{ cwd: os.homedir(), home: true, at: 1 }]), '', 'no projects: no guess');
  assert.equal(commonParent([]), '');
});

test('new project: the name is one folder: no separators, no dots-only, nothing Windows will not keep', () => {
  assert.deepEqual(checkNewName('  shop-two '), { ok: true, value: 'shop-two' });
  assert.equal(checkNewName('網店二號').ok, true);
  for (const bad of ['', '   ', 'a/b', 'a\\b', '.', '..', '...', 'a:b', 'a*b', 'a?b', 'a"b', 'a<b', 'a|b', 'CON', 'nul', 'com1', 'LPT9', 'end.', 'end. ', `a\u0001b`, 'x'.repeat(121)]) {
    assert.equal(checkNewName(bad).ok, false, JSON.stringify(bad));
  }
  assert.equal(checkNewName(42).ok, false);
  assert.match(checkNewName('a/b').error, /斜線/);
});

test('new project: the folder is made once; an existing one is offered, never touched; a test copy makes it only in its own area', () => {
  const scratch = tempDir('flaude-new-');
  const open = { allows: () => true };
  const made = makeProjectFolder({ parent: scratch, name: 'shop', gate: open });
  assert.deepEqual(made, { ok: true, path: path.join(scratch, 'shop') });
  assert.equal(fs.statSync(made.path).isDirectory(), true);
  assert.deepEqual(fs.readdirSync(made.path), [], 'an empty folder: no git init, no files');
  const again = makeProjectFolder({ parent: scratch, name: 'SHOP', gate: open });
  assert.equal(again.exists, true);
  assert.equal(again.ok, false);
  assert.equal(again.path, fs.realpathSync.native(made.path), 'offered by the name the disk has for it, on every machine');
  fs.writeFileSync(path.join(scratch, 'file'), 'x');
  assert.equal(makeProjectFolder({ parent: scratch, name: 'file', gate: open }).ok, false, 'a file by that name: not a folder to work in');
  assert.equal(makeProjectFolder({ parent: path.join(scratch, 'missing'), name: 'x', gate: open }).ok, false, 'the parent must be there');
  assert.equal(makeProjectFolder({ parent: '', name: 'x', gate: open }).ok, false);
  assert.equal(makeProjectFolder({ parent: scratch, name: '..', gate: open }).ok, false);
  const walled = makeProjectFolder({ parent: scratch, name: 'kept-out', gate: { allows: () => false } });
  assert.equal(walled.ok, false);
  assert.match(walled.error, /測試用/);
  assert.equal(fs.existsSync(path.join(scratch, 'kept-out')), false);
});

test('new project: the route makes the folder only with his typed Enter, only where it may, and hands the chat over there', async () => {
  const http = require('http');
  const { create } = require('../app');
  const procs = [];
  const spawnClaude = (opts) => { const proc = { pid: 1, opts, sent: [], send: (text) => proc.sent.push(text), interrupt() {}, close() {}, control: () => 'c', respond() {}, refuse() {} }; procs.push(proc); return proc; };
  const dir = tempDir('flaude-newp-');
  const code = tempDir('flaude-code-');
  const outside = tempDir('flaude-real-');
  fs.mkdirSync(path.join(code, 'webshop'));
  fs.mkdirSync(path.join(outside, 'blog'));
  const rows = [{ cwd: path.join(code, 'webshop'), name: 'webshop', at: 2, count: 1 }];
  const boot = async (newProjects) => {
    const app = create({ dataDir: dir, spawnClaude, checkClaude: async () => 'ok', detectModels: async () => ({ names: [], ask: async () => '' }),
      sessions: { list: async () => [], load: async () => null }, scout: async () => '', handoffTimeoutMs: 2000, projects: { list: async () => rows }, newProjects });
    await app.ready;
    const server = http.createServer(app.handler);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    const call = async (url, body) => {
      const res = await fetch(`${base}${url}`, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {});
      return { status: res.status, body: await res.json() };
    };
    return { call, stop: () => { app.close(); server.close(); } };
  };
  const walled = await boot({ walled: true, roots: [dir] });
  try {
    assert.equal((await walled.call('/api/newproject')).body.parent, code, 'derived from where his projects are');
    const chat = (await walled.call('/api/new', {})).body.id;
    const refused = await walled.call('/api/handoff', { id: chat, create: 'shop2', typed: true });
    assert.equal(refused.status, 409);
    assert.match(refused.body.error, /測試用/);
    assert.equal(fs.existsSync(path.join(code, 'shop2')), false, 'a test copy makes nothing among his projects');
  } finally { walled.stop(); }
  const open = await boot({ walled: false, roots: [] });
  try {
    const chat = (await open.call('/api/new', {})).body.id;
    assert.equal((await open.call('/api/handoff', { id: chat, create: 'shop2' })).status, 403, 'not without his own Enter');
    assert.equal((await open.call('/api/handoff', { id: chat, create: 'a/b', typed: true })).status, 400);
    assert.equal((await open.call('/api/handoff', { id: chat, create: '..', typed: true })).status, 400);
    const there = await open.call('/api/handoff', { id: chat, create: 'WEBSHOP', typed: true });
    assert.equal(there.status, 409);
    assert.equal(there.body.exists, true, 'an existing one is offered instead');
    assert.equal(fs.existsSync(path.join(code, 'shop2')), false, 'nothing made while refusing');
    assert.equal((await open.call('/api/handoff', { id: chat, project: 'shop2' })).status, 409, 'a name not on the list creates nothing');
    assert.equal(fs.existsSync(path.join(code, 'shop2')), false);
    await open.call('/api/send', { conv: chat, text: '開一個新的網店' });
    await new Promise((resolve) => setTimeout(resolve, 20));
    const proc = procs[procs.length - 1];
    const reply = (text) => {
      proc.opts.onRow({ type: 'system', subtype: 'init', session_id: '11111111-2222-3333-4444-666666666666' });
      proc.opts.onRow({ type: 'assistant', message: { id: `m${text.length}`, content: [{ type: 'text', text }], usage: { input_tokens: 10 } } });
      proc.opts.onRow({ type: 'result', is_error: false, result: text });
    };
    reply('好，開一個新的。\n\n帶去做事：');
    const going = open.call('/api/handoff', { id: chat, create: 'shop2', typed: true });
    // Answered once the handoff has been asked of Claude, not after a guessed wait: a slow runner asks it late.
    const asked = proc.sent.length;
    for (const end = Date.now() + 10000; proc.sent.length === asked && Date.now() < end;) await new Promise((resolve) => setTimeout(resolve, 5));
    reply('要做什麼：開一個新的網店。已經決定：先放首頁。');
    const made = await going;
    assert.equal(made.status, 200);
    assert.equal(fs.statSync(path.join(code, 'shop2')).isDirectory(), true);
    assert.equal(procs[procs.length - 1].opts.cwd, path.join(code, 'shop2'), 'work opens in the new folder');
  } finally { open.stop(); }
});

test('a machine with no project yet still has a place for its first one', () => {
  const { firstParent } = require('../lib/newproject');
  const home = tempDir('flaude-first-');
  assert.equal(firstParent(home), path.join(home, 'projects'), 'nothing usual there: projects under home');
  const made = makeProjectFolder({ parent: firstParent(home), name: 'first', gate: { allows: () => true }, makeParent: true });
  assert.equal(made.ok, true);
  assert.equal(fs.statSync(path.join(home, 'projects', 'first')).isDirectory(), true, 'the parent is made with it');
  fs.mkdirSync(path.join(home, 'code'));
  assert.equal(firstParent(home), path.join(home, 'code'), 'a folder people keep projects in is used when there');
  assert.equal(firstParent(''), '');
});
