/** The pieces under the phone's port: its setting, the paired phones and their codes, and the counting. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { readRemote, checkRemote } = require('../lib/remoteconfig');
const { createDevices, cleanName, CODE_MS } = require('../lib/devices');
const { createLimiter, createBreaker } = require('../lib/ratelimit');
const { tempDir: scratchDir } = require('./fixtures/tmp');

const tempDir = () => scratchDir('flaude-remote-');

test('no remote.json: off, and nothing is said about it', () => {
  assert.deepEqual(readRemote(tempDir(), 4497), { on: false });
});

test('remote.json with an https origin and a free port turns it on', () => {
  const dir = tempDir();
  fs.writeFileSync(path.join(dir, 'remote.json'), JSON.stringify({ origin: 'https://desk.example.net', port: 4510 }));
  assert.deepEqual(readRemote(dir, 4497), { on: true, origin: 'https://desk.example.net', host: 'desk.example.net', port: 4510 });
});

test('a bad remote.json stays off and says why', () => {
  const dir = tempDir();
  fs.writeFileSync(path.join(dir, 'remote.json'), '{not json');
  assert.equal(readRemote(dir, 4497).on, false);
  assert.match(readRemote(dir, 4497).error, /JSON/);
  const cases = [
    [{ origin: 'http://desk.example.net', port: 4510 }, /https/],
    [{ origin: 'https://desk.example.net/flaude', port: 4510 }, /路徑/],
    [{ origin: 'nonsense', port: 4510 }, /網址/],
    [{ origin: 'https://desk.example.net', port: 4497 }, /port/],
    [{ origin: 'https://desk.example.net', port: 80 }, /port/],
    [{ origin: 'https://desk.example.net', port: '4510' }, /port/],
    [[], /origin/],
  ];
  cases.forEach(([raw, why]) => {
    const checked = checkRemote(raw, 4497);
    assert.equal(checked.on, false, JSON.stringify(raw));
    assert.match(checked.error, why);
  });
  assert.equal(checkRemote({ origin: 'https://desk.example.net/', port: 4510 }, 4497).on, true);
});

function devicesAt(dir, clock = { t: 1000 }) {
  let n = 0;
  // Different bytes each time, so codes, keys and ids differ.
  const random = (size) => { n += 1; return Buffer.alloc(size, n); };
  return { devices: createDevices({ dataDir: dir, now: () => clock.t, random }), clock };
}

test('a code pairs once; the phone gets a key and only its hash is written down', () => {
  const dir = tempDir();
  const { devices } = devicesAt(dir);
  const { code } = devices.newCode();
  assert.equal(Buffer.from(code, 'base64url').length, 16);
  const paired = devices.pair({ code, name: 'Pixel', addr: '203.0.113.9' });
  assert.equal(paired.ok, true);
  assert.equal(Buffer.from(paired.key, 'base64url').length, 32);
  const written = fs.readFileSync(path.join(dir, 'devices.json'), 'utf8');
  assert.ok(!written.includes(paired.key), 'the key itself is never written');
  assert.equal(devices.who(paired.key).id, paired.id);
  assert.equal(devices.pair({ code, name: 'again' }).ok, false, 'used once');
  assert.deepEqual(Object.keys(devices.list()[0]).sort(), ['id', 'lastAddr', 'lastSeen', 'name', 'paired', 'push']);
  assert.equal(devices.list()[0].push, false, 'whether it gets notices, never its push address');
  // Read back by a new store: the same phone is still known.
  const again = createDevices({ dataDir: dir });
  assert.equal(again.who(paired.key).name, 'Pixel');
});

test('a code dies after two minutes, after five wrong tries, and when a new one is made', () => {
  const { devices, clock } = devicesAt(tempDir());
  const late = devices.newCode().code;
  clock.t += CODE_MS;
  assert.equal(devices.pair({ code: late }).ok, false);

  const guessed = devices.newCode().code;
  for (let i = 0; i < 5; i += 1) assert.equal(devices.pair({ code: 'wrong' }).error, '配對碼不對');
  assert.equal(devices.pair({ code: guessed }).ok, false, 'void after five wrong tries');

  const first = devices.newCode().code;
  const second = devices.newCode().code;
  assert.equal(devices.pair({ code: first }).ok, false, 'one alive at a time');
  assert.equal(devices.pair({ code: second }).ok, true);
});

test('no code made: nothing pairs, whatever is sent', () => {
  const { devices } = devicesAt(tempDir());
  assert.equal(devices.pair({ code: '' }).ok, false);
  assert.equal(devices.pair({ code: undefined }).ok, false);
});

test('a key that is not one, or was signed out, belongs to nobody', () => {
  const { devices } = devicesAt(tempDir());
  const one = devices.pair({ code: devices.newCode().code, name: 'a' });
  const two = devices.pair({ code: devices.newCode().code, name: 'b' });
  assert.equal(devices.who('x'), null);
  assert.equal(devices.who(undefined), null);
  assert.equal(devices.remove(one.id), true);
  assert.equal(devices.who(one.key), null);
  assert.equal(devices.who(two.key).name, 'b');
  assert.equal(devices.remove(one.id), false);
  devices.removeAll();
  assert.equal(devices.who(two.key), null);
  assert.equal(devices.count(), 0);
});

test('lastSeen is written at most once a minute unless the address changes', () => {
  const dir = tempDir();
  const { devices, clock } = devicesAt(dir);
  const one = devices.pair({ code: devices.newCode().code, addr: 'a' });
  const file = path.join(dir, 'devices.json');
  const before = fs.readFileSync(file, 'utf8');
  clock.t += 1000;
  devices.seen(one.id, 'a');
  assert.equal(fs.readFileSync(file, 'utf8'), before);
  devices.seen(one.id, 'b');
  assert.equal(devices.list()[0].lastAddr, 'b');
  clock.t += 61000;
  devices.seen(one.id, 'b');
  assert.equal(devices.list()[0].lastSeen, clock.t);
});

test('a phone name is one short line', () => {
  assert.equal(cleanName('  my\nphone\u0007 '), 'my phone');
  assert.equal(cleanName(''), '手機');
  assert.equal(cleanName(42), '手機');
  assert.equal(cleanName('x'.repeat(100)).length, 40);
});

test('a limiter allows so many a window per address, then a new window', () => {
  let t = 0;
  const limiter = createLimiter({ limit: 3, windowMs: 1000, now: () => t });
  assert.deepEqual([1, 2, 3, 4].map(() => limiter.hit('a')), [true, true, true, false]);
  assert.equal(limiter.hit('b'), true, 'another address has its own count');
  t = 1000;
  assert.equal(limiter.hit('a'), true);
});

test('a limiter remembers at most so many addresses, the oldest forgotten first', () => {
  const limiter = createLimiter({ limit: 1, windowMs: 60000, maxKeys: 3, now: () => 0 });
  ['a', 'b', 'c'].forEach((key) => limiter.hit(key));
  assert.equal(limiter.hit('a'), false, 'a is touched again, so b is now the oldest');
  limiter.hit('d');
  assert.equal(limiter.size(), 3);
  assert.equal(limiter.hit('b'), true, 'b was forgotten');
  assert.equal(limiter.hit('a'), false, 'a was not');
});

test('a breaker pauses after so many failures from anywhere, for a while', () => {
  let t = 0;
  const breaker = createBreaker({ limit: 3, windowMs: 1000, pauseMs: 5000, now: () => t });
  breaker.fail(); breaker.fail();
  assert.equal(breaker.paused(), false);
  t = 1500;
  breaker.fail();
  assert.equal(breaker.paused(), false, 'the first two are out of the window');
  breaker.fail(); breaker.fail();
  assert.equal(breaker.paused(), true);
  t += 5000;
  assert.equal(breaker.paused(), false);
});
