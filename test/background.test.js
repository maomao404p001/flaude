const test = require('node:test');
const assert = require('node:assert');
const os = require('os');
const path = require('path');
const { parsePs, parseSs, parseShow, programsOf, servicesOf, nameOf, createBackground } = require('../lib/background');
const Bg = require('../public/background.js');

const PS = `
  100     1 Ss   5000  0.0  4000 /usr/lib/systemd/systemd --user
  200   100 Sl   4000  0.5 80000 /usr/bin/node /home/a/code/flaude/server.js
  210   200 Sl   3000  1.0 50000 claude --print
  211   210 Sl   3000  0.2 30000 node /home/a/.npm/mcp-server.js
  300   100 S    3600  2.0 60000 npm run dev
  301   300 Sl   3600 10.0 200000 node /home/a/code/shop/node_modules/.bin/vite
  400   100 Tl    600  0.0 10000 python3 -m http.server 9000
  500   100 Sl   9000  0.1 20000 /usr/bin/python3 /usr/share/omarchy/default/indicator.py
  600   100 Sl   9000  3.0 900000 /opt/google/chrome/chrome --type=renderer
  700   100 Sl   9000  0.0 9000 /usr/bin/wayvnc 1.2.3.4 5900
  800   100 S    9000  0.0 3000 bash
  900   210 Sl    120  0.5 40000 python3 -m http.server 8000
`;
const SS = `LISTEN 0 511 127.0.0.1:4497 0.0.0.0:* users:(("node",pid=200,fd=21))
LISTEN 0 511 [::1]:5173 [::]:* users:(("node",pid=301,fd=30))
LISTEN 0 5 0.0.0.0:9000 0.0.0.0:* users:(("python3",pid=400,fd=3))
LISTEN 0 5 1.2.3.4:5900 0.0.0.0:* users:(("wayvnc",pid=700,fd=10))
LISTEN 0 5 0.0.0.0:8000 0.0.0.0:* users:(("python3",pid=900,fd=3))`;

const seen = () => {
  const procs = parsePs(PS);
  const comms = new Map(procs.map((p) => [p.pid, p.pid === 210 ? 'claude' : '']));
  return { procs, ports: parseSs(SS), comms, self: 200, cgroupOf: (pid) => (pid === 700 ? 'wayvnc.service' : 'app.scope'),
    cwdOf: (pid) => ({ 300: '/home/a/code/shop', 400: '/home/a/code/notes', 200: '/home/a/code/flaude' })[pid] || '', startedOf: (pid) => pid * 10 };
};

test('background: programs are the person\'s, one row each, with their children\'s ports and figures', () => {
  const found = programsOf(seen());
  assert.deepEqual(found.map((p) => p.pid), [200, 900, 400, 300], 'Flaude first; a server a conversation started; no desktop, browser, service, shell or Claude tool');
  const shop = found.find((p) => p.pid === 300);
  assert.deepEqual([shop.ports, shop.cpu, shop.mem, shop.count], [[5173], 12, 260000 * 1024, 2]);
  assert.equal(found.find((p) => p.pid === 400).paused, true);
  assert.equal(found[0].name, 'Flaude');
});

test('background: a program is called by its script and its folder', () => {
  assert.equal(nameOf('node /x/y/server.js --port 3', '/home/a/code/shop'), 'server.js · shop');
  assert.equal(nameOf('python3 -m http.server', '/home/a/notes'), 'http.server · notes');
  assert.equal(nameOf('hugo serve', os.homedir()), 'hugo');
});

test('background: services the person wrote always show; others only while running and not the desktop\'s plumbing', () => {
  const own = path.join('/home/a', '.config', 'systemd', 'user');
  const shown = parseShow(`Id=mine.service\nMainPID=0\nFragmentPath=${own}/mine.service\nActiveState=inactive\nSubState=dead\nDescription=Mine\n\n`
    + 'Id=pipewire.service\nMainPID=5\nFragmentPath=/usr/lib/x\nActiveState=active\nSubState=running\nDescription=P\n\n'
    + 'Id=wayvnc.service\nMainPID=700\nFragmentPath=/usr/lib/y\nActiveState=active\nSubState=running\nDescription=VNC\n\n'
    + 'Id=old.service\nMainPID=0\nFragmentPath=/usr/lib/z\nActiveState=inactive\nSubState=dead\nDescription=Old\n');
  const services = servicesOf(shown, own, parsePs(PS));
  assert.deepEqual(services.map((s) => [s.name, s.mine, s.active]), [['wayvnc', false, true], ['mine', true, false]]);
});

test('background: only a process that was listed, and is still the same one, is acted on; Flaude never stops itself', async () => {
  const sent = [];
  let started = { 300: 3000, 301: 3010, 200: 2000 };
  const run = async (cmd, args) => (cmd === 'ps' ? PS : cmd === 'ss' ? SS : '');
  const bg = createBackground({ self: 200, ownDir: '/nowhere', run, signal: (pid, sig) => sent.push([pid, sig]), readStarted: (pid) => started[pid] || 0 });
  await bg.list();
  assert.equal((await bg.act({ kind: 'program', act: 'stop', pid: 999, started: 1 })).ok, false, 'never listed');
  assert.equal((await bg.act({ kind: 'program', act: 'stop', pid: 200, started: 2000 })).ok, false, 'Flaude itself');
  assert.equal((await bg.act({ kind: 'program', act: 'pause', pid: 300, started: 3000 })).ok, true);
  assert.deepEqual(sent, [[300, 'SIGSTOP'], [301, 'SIGSTOP']], 'the program and what it started');
  started = { 300: 4000 };
  assert.equal((await bg.act({ kind: 'program', act: 'stop', pid: 300, started: 3000 })).ok, false, 'the id now names another process');
  assert.equal((await bg.act({ kind: 'service', act: 'stop', unit: 'pipewire.service' })).ok, false, 'not listed');
});

test('background panel: what Enter and the keys do to each kind of row', () => {
  const acts = (row) => Bg.actsOf(row).map(([act, , key]) => `${act}:${key}`);
  assert.deepEqual(acts({ kind: 'program', ports: [5173], paused: false }), ['web:Enter', 'focus:Shift+Enter', 'pause:Alt+P', 'stop:Alt+X']);
  assert.deepEqual(acts({ kind: 'program', ports: [], paused: true }), ['focus:Enter', 'resume:Alt+P', 'stop:Alt+X']);
  assert.deepEqual(acts({ kind: 'program', ports: [4497], self: true }), [], 'Flaude itself is only shown');
  assert.deepEqual(acts({ kind: 'service', active: false }), ['start:Enter']);
  assert.deepEqual(acts({ kind: 'claude', mode: 'chat', open: true }), ['open:Enter', 'halt:Alt+P', 'close:Alt+X']);
  assert.deepEqual(acts({ kind: 'claude', live: true, pid: 5 }), ['window:Enter']);
  assert.equal(Bg.tagOf({ kind: 'service', active: false, failed: true }), '壞掉了');
  assert.equal(Bg.dur(3 * 3600), '3 時');
  assert.equal(Bg.tagOf({ kind: 'program', up: 30 }), '剛開始');
});
