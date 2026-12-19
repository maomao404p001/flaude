/** Knocks on a paired phone (lib/webpush.js, lib/phonepush.js, public/phonepush.js). Nothing here reaches a push service. */
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { loadVapid, publicKeyText, vapidHeader, knock, endpointProblem, VAPID_FILE } = require('../lib/webpush');
const { createPhonePush, AGAIN_MS } = require('../lib/phonepush');
const { createDevices } = require('../lib/devices');
const Page = require('../public/phonepush.js');
const { tempDir } = require('./fixtures/tmp');

const temp = () => tempDir('flaude-push-');
const FCM = 'https://fcm.googleapis.com/fcm/send/abc123';
const APPLE = 'https://web.push.apple.com/QGx-abc';

test('only a real push service is an address a phone may give', () => {
  assert.equal(endpointProblem(FCM), '');
  assert.equal(endpointProblem(APPLE), '');
  assert.equal(endpointProblem('https://updates.push.services.mozilla.com/wpush/v2/x'), '');
  assert.equal(endpointProblem('https://db5p.notify.windows.com/w/?token=x'), '');
  assert.notEqual(endpointProblem('http://fcm.googleapis.com/fcm/send/x'), '', 'not https');
  assert.notEqual(endpointProblem('https://127.0.0.1:4497/api/send'), '', 'this computer');
  assert.notEqual(endpointProblem('https://fcm.googleapis.com.evil.example/x'), '', 'a look-alike');
  assert.notEqual(endpointProblem('https://user:pw@fcm.googleapis.com/x'), '');
  assert.notEqual(endpointProblem('https://fcm.googleapis.com:8443/x'), '');
  assert.notEqual(endpointProblem(42), '');
  assert.notEqual(endpointProblem(`${FCM}${'x'.repeat(1100)}`), '');
});

test('the key pair is made once, kept private, and its token verifies with the public half', () => {
  const dir = temp();
  const keys = loadVapid(dir);
  const again = loadVapid(dir);
  assert.equal(publicKeyText(again.publicKey), publicKeyText(keys.publicKey), 'the same pair after a restart');
  if (process.platform !== 'win32') assert.equal(fs.statSync(path.join(dir, VAPID_FILE)).mode & 0o777, 0o600);
  const raw = Buffer.from(publicKeyText(keys.publicKey), 'base64url');
  assert.equal(raw.length, 65);
  assert.equal(raw[0], 4);

  const header = vapidHeader(keys, FCM, 'https://phone.example', 1000 * 1000);
  const [, token, k] = /^vapid t=([^,]+), k=(.+)$/.exec(header);
  assert.equal(k, publicKeyText(keys.publicKey));
  const [head, claims, signature] = token.split('.');
  const told = JSON.parse(Buffer.from(claims, 'base64url'));
  assert.deepEqual(told, { aud: 'https://fcm.googleapis.com', exp: 1000 + 12 * 3600, sub: 'https://phone.example' });
  assert.equal(crypto.verify('sha256', Buffer.from(`${head}.${claims}`), { key: keys.publicKey, dsaEncoding: 'ieee-p1363' }, Buffer.from(signature, 'base64url')), true);
});

test('a knock carries nothing but who sent it, and a dropped subscription is gone', async () => {
  const keys = loadVapid(temp());
  let asked = null;
  const fetch = async (url, init) => { asked = { url, init }; return { status: 201 }; };
  assert.deepEqual(await knock({ keys, endpoint: FCM, subject: 'https://phone.example', fetch }), { ok: true, gone: false, status: 201 });
  assert.equal(asked.init.body, undefined);
  assert.equal(asked.init.headers['Content-Length'], '0');
  assert.equal(asked.init.redirect, 'error');
  assert.match(asked.init.headers.Authorization, /^vapid t=/);
  assert.equal((await knock({ keys, endpoint: FCM, subject: 'x', fetch: async () => ({ status: 410 }) })).gone, true);
  assert.equal((await knock({ keys, endpoint: FCM, subject: 'x', fetch: async () => { throw new Error('offline'); } })).ok, false);
  let called = false;
  assert.equal((await knock({ keys, endpoint: 'https://example.com/x', subject: 'x', fetch: async () => { called = true; } })).ok, false);
  assert.equal(called, false, 'never a stranger address');
});

function rig() {
  let clock = 1000000;
  const dir = temp();
  const devices = createDevices({ dataDir: dir, now: () => clock });
  const { code } = devices.newCode();
  const phone = devices.pair({ code, name: 'iPhone', addr: '1.2.3.4' });
  const knocks = [];
  let answer = 201;
  const keys = loadVapid(dir);
  const push = createPhonePush({ devices, keys: () => keys, subject: 'https://phone.example', now: () => clock,
    knock: async ({ endpoint }) => { knocks.push(endpoint); return { ok: answer < 300, gone: answer === 410, status: answer }; } });
  return { devices, push, knocks, device: devices.list()[0], id: phone.id, tick: (ms) => { clock += ms; }, answerWith: (status) => { answer = status; } };
}

test('a notice says how the answer reads under the name, to read without opening Flaude', async () => {
  const r = rig();
  r.push.onEvent('conv', { id: 'c-2', name: '首頁很慢', mode: 'chat', asking: 0 });
  r.push.onEvent('conv', { id: 'c-2', name: '首頁很慢', mode: 'idle', asking: 0, reply: '我看一下', gist: '快取加好了。\n· 首頁 0.4 秒' });
  await r.push.idle();
  assert.equal(r.push.handle('GET', '/api/push/latest', {}, r.device).body.note.body, '首頁很慢\n快取加好了。\n· 首頁 0.4 秒');
});

test('a phone that asked is knocked on when a conversation waits for an answer or is done, not on first sight', async () => {
  const r = rig();
  assert.equal(r.push.handle('POST', '/api/push/on', { endpoint: FCM }, r.device).status, 200);
  assert.equal(r.devices.list()[0].push, true);
  r.push.onEvent('conv', { id: 'c-1', name: '首頁很慢', mode: 'chat', asking: 1 });
  await r.push.idle();
  assert.equal(r.knocks.length, 0, 'first sight: a restart knocks on nothing');
  r.push.onEvent('conv', { id: 'c-1', name: '首頁很慢', mode: 'idle', asking: 0 });
  await r.push.idle();
  assert.deepEqual(r.knocks, [FCM]);
  assert.deepEqual(r.push.handle('GET', '/api/push/latest', {}, r.device).body.note, { conv: 'c-1', title: '做完了', body: '首頁很慢', at: 1000000 });
  r.push.onEvent('conv', { id: 'c-1', name: '首頁很慢', mode: 'chat', asking: 0 });
  r.push.onEvent('conv', { id: 'c-1', name: '首頁很慢', mode: 'chat', asking: 1 });
  await r.push.idle();
  assert.equal(r.push.handle('GET', '/api/push/latest', {}, r.device).body.note.title, '在等你回答');
  r.push.onEvent('conv', { id: 'c-1', mode: 'chat', asking: 0 });
  r.push.onEvent('conv', { id: 'c-1', mode: 'chat', asking: 1 });
  r.push.onEvent('day', { id: 'c-1', asking: 0 });
  await r.push.idle();
  assert.equal(r.knocks.length, 2, 'the same question again within seconds is one knock');
  r.tick(AGAIN_MS + 1);
  r.push.onEvent('conv', { id: 'c-1', mode: 'chat', asking: 0 });
  r.push.onEvent('conv', { id: 'c-1', mode: 'chat', asking: 1 });
  await r.push.idle();
  assert.equal(r.knocks.length, 3);
});

test('no knock without asking for it; a refused address is refused; a phone that dropped it is forgotten', async () => {
  const r = rig();
  r.push.onEvent('conv', { id: 'c-1', mode: 'chat', asking: 0 });
  r.push.onEvent('conv', { id: 'c-1', mode: 'idle', asking: 0 });
  await r.push.idle();
  assert.equal(r.knocks.length, 0);
  assert.equal(r.push.handle('POST', '/api/push/on', { endpoint: 'https://127.0.0.1/x' }, r.device).status, 400);
  assert.equal(r.devices.pushes().length, 0);
  r.push.handle('POST', '/api/push/on', { endpoint: APPLE }, r.device);
  assert.equal(r.push.handle('GET', '/api/push/key', {}, r.device).body.on, true);
  r.answerWith(410);
  r.push.onEvent('conv', { id: 'c-2', mode: 'chat', asking: 0 });
  r.push.onEvent('conv', { id: 'c-2', mode: 'idle', asking: 0 });
  await r.push.idle();
  assert.equal(r.knocks.length, 1);
  assert.equal(r.devices.pushes().length, 0);
  r.push.handle('POST', '/api/push/on', { endpoint: APPLE }, r.device);
  r.push.handle('POST', '/api/push/off', {}, r.device);
  assert.equal(r.devices.pushes().length, 0);
  assert.equal(r.push.handle('GET', '/api/push/other', {}, r.device), null);
  assert.equal(r.devices.remove(r.id), true, 'signing the phone out takes its address too');
});

test('the page: what the phone can do, and the conversation a notice opened', () => {
  const win = (extra) => ({ PushManager: 1, Notification: { permission: 'default' }, matchMedia: () => ({ matches: false }), ...extra });
  assert.equal(Page.canNotify({ serviceWorker: 1, userAgent: 'Android' }, win()), 'ready');
  assert.equal(Page.canNotify({ serviceWorker: 1, userAgent: 'Android' }, win({ Notification: { permission: 'denied' } })), 'denied');
  assert.equal(Page.canNotify({ userAgent: 'iPhone' }, { matchMedia: () => ({ matches: false }) }), 'install', 'Safari in a tab');
  assert.equal(Page.canNotify({ userAgent: 'Firefox' }, { matchMedia: () => ({ matches: false }) }), 'none');
  let replaced = 0;
  const hist = { replaceState: () => { replaced += 1; } };
  assert.equal(Page.convFromHash({ hash: '#c=c-6808520aaafb' }, hist), 'c-6808520aaafb');
  assert.equal(replaced, 1);
  assert.equal(Page.convFromHash({ hash: '#c=<b>' }, hist), '');
  assert.equal(Page.convFromHash({ hash: '' }, hist), '');
  assert.deepEqual([...Page.fromText('BAE')], [4, 1]);
});

test('a session in a terminal or a Claude app that finishes knocks too, with how its answer reads', async () => {
  const r = rig();
  r.push.onEvent('outside', { id: 'aaaaaaaa-0000-4000-8000-000000000001', kind: 'session', name: '溫度面板', mode: 'chat', asking: 0 });
  r.push.onEvent('outside', { id: 'aaaaaaaa-0000-4000-8000-000000000001', kind: 'session', name: '溫度面板', mode: 'idle', asking: 0, gist: '改好了' });
  await r.push.idle();
  assert.deepEqual(r.push.handle('GET', '/api/push/latest', {}, r.device).body.note.body, '溫度面板\n改好了');
});

test('a Claude App session\'s notice carries its link there; anything but a claude.ai session link is dropped', async () => {
  const r = rig();
  const id = 'aaaaaaaa-0000-4000-8000-000000000002';
  r.push.onEvent('outside', { id, kind: 'session', name: 'App', mode: 'chat', asking: 0 });
  r.push.onEvent('outside', { id, kind: 'session', name: 'App', mode: 'idle', asking: 0, app: 'https://claude.ai/code/session_016KF7tEfEQx' });
  await r.push.idle();
  assert.equal(r.push.handle('GET', '/api/push/latest', {}, r.device).body.note.app, 'https://claude.ai/code/session_016KF7tEfEQx');
  const other = 'aaaaaaaa-0000-4000-8000-000000000003';
  r.push.onEvent('outside', { id: other, kind: 'session', name: 'X', mode: 'chat', asking: 0 });
  r.push.onEvent('outside', { id: other, kind: 'session', name: 'X', mode: 'idle', asking: 0, app: 'https://evil.example/x' });
  await r.push.idle();
  assert.equal(r.push.handle('GET', '/api/push/latest', {}, r.device).body.note.app, undefined);
});
