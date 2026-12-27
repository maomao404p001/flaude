/**
 * The phone's port (lib/remote.js), as a tunnel would bring requests to it: pairing from the desk's code,
 * what a paired phone may and may not do (every route the desk has, tried), and what is refused before that.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { create } = require('../app');
const { OFF_LIST, POSTS, GETS, GET_PREFIXES, PAIR_FILES } = require('../lib/remote');
const { PAGE_PATHS } = require('../lib/http');
const { PUSH_ROUTES } = require('../lib/phonepush');
const { tempDir } = require('./fixtures/tmp');

const ORIGIN = 'https://desk.example.net';
const HOST = 'desk.example.net';

async function boot({ remote = true } = {}) {
  const dataDir = tempDir('flaude-phone-');
  const project = tempDir('flaude-phone-project-');
  const spawned = [];
  // A knock on a phone never reaches a push service from a test.
  const knocks = [];
  const knock = async ({ endpoint }) => { knocks.push(endpoint); return { ok: true, gone: false, status: 201 }; };
  const spawnClaude = (opts) => {
    const proc = { opts, lines: [], send(line) { this.lines.push(line); }, respond() {}, refuse() {}, control: () => '', interrupt() {}, close() {} };
    spawned.push(proc);
    return proc;
  };
  const app = create({ dataDir, spawnClaude, checkClaude: async () => 'ok', projects: { list: async () => [{ cwd: project, name: 'shop', at: 2, count: 3 }] },
    running: { list: () => [] }, detectModels: async () => ({ names: [], ask: async () => '' }), sessions: { list: async () => [], load: async () => null }, scout: async () => '',
    remote: remote ? { on: true, origin: ORIGIN, host: HOST, port: 4510 } : undefined, knock });
  await app.ready;
  const desk = http.createServer(app.handler);
  await new Promise((resolve) => desk.listen(0, '127.0.0.1', resolve));
  const phoneServer = app.remote ? http.createServer(app.remote) : null;
  if (phoneServer) await new Promise((resolve) => phoneServer.listen(0, '127.0.0.1', resolve));
  const stop = () => { app.close(); desk.close(); if (phoneServer) { phoneServer.closeAllConnections(); phoneServer.close(); } };
  return { app, dataDir, project, spawned, knocks, deskPort: desk.address().port, phonePort: phoneServer ? phoneServer.address().port : 0, stop };
}

function raw(port, { method = 'GET', target, headers = {}, body = '', host }) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path: target, headers: { host, ...headers, ...(body ? { 'content-length': Buffer.byteLength(body) } : {}) } }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      const done = () => {
        const text = Buffer.concat(chunks).toString();
        let json = null;
        try { json = JSON.parse(text); } catch { /* not JSON */ }
        resolve({ status: res.statusCode, headers: res.headers, text, json });
      };
      const timer = setTimeout(() => { res.destroy(); done(); }, 400);
      res.on('end', () => { clearTimeout(timer); done(); });
    });
    req.on('error', reject);
    req.end(body);
  });
}

const desk = (t, method, target, body) => raw(t.deskPort, { method, target, host: `127.0.0.1:${t.deskPort}`, body: body ? JSON.stringify(body) : '',
  headers: body ? { 'content-type': 'application/json', origin: `http://127.0.0.1:${t.deskPort}`, 'x-flaude': 'page', 'sec-fetch-site': 'same-origin' } : { 'sec-fetch-site': 'same-origin' } });

/** As the phone's browser sends it through the tunnel: the tunnel's name, its origin, the page's header, the cookie. */
function phone(t, method, target, { body, cookie = t.cookie, headers = {} } = {}) {
  const base = { 'sec-fetch-site': 'same-origin', ...(cookie ? { cookie } : {}) };
  const writes = method === 'POST' ? { 'content-type': 'application/json', origin: ORIGIN, 'x-flaude': 'page' } : {};
  return raw(t.phonePort, { method, target, host: HOST, body: method === 'POST' ? JSON.stringify(body || {}) : '', headers: { ...base, ...writes, ...headers } });
}

async function paired(t, name = 'Pixel') {
  const made = await desk(t, 'POST', '/api/devices/code', { typed: true });
  assert.equal(made.status, 200, made.text);
  const code = new URL(made.json.url).hash.slice(1);
  const done = await phone(t, 'POST', '/pair', { body: { code, name }, cookie: '' });
  assert.equal(done.status, 200, done.text);
  const cookie = done.headers['set-cookie'][0].split(';')[0];
  return { ...t, cookie, made: made.json, setCookie: done.headers['set-cookie'][0] };
}

test('off by default: no remote.json, no phone port, and the desk says how to turn it on', async () => {
  const t = await boot({ remote: false });
  try {
    assert.equal(t.app.remote, null);
    const view = await desk(t, 'GET', '/api/devices');
    assert.equal(view.json.on, false);
    assert.match(view.json.off, /remote\.json/);
    assert.equal((await desk(t, 'POST', '/api/devices/code', { typed: true })).status, 409);
  } finally { t.stop(); }
});

test('pairing: a code only on his press, a QR of the address, a cookie the page cannot read', async () => {
  const t = await boot();
  try {
    assert.equal((await desk(t, 'POST', '/api/devices/code', {})).status, 403, 'not without his own press');
    const p = await paired(t);
    assert.match(p.made.url, /^https:\/\/desk\.example\.net\/pair#[A-Za-z0-9_-]{22}$/);
    assert.ok(p.made.rows.length >= 21 && p.made.rows.every((row) => /^[01]+$/.test(row) && row.length === p.made.rows.length));
    assert.match(p.setCookie, /^__Host-flaude=[A-Za-z0-9_-]{43}; Path=\/; Secure; HttpOnly; SameSite=Strict; Max-Age=\d+$/);
    const home = await phone(p, 'GET', '/');
    assert.equal(home.status, 200);
    assert.match(home.text, /phone\.js/, 'a paired phone gets the phone page, not the desk\'s');
    const state = await phone(p, 'GET', '/api/state');
    assert.equal(state.status, 200);
    assert.equal(state.json.paired, 1);
    assert.equal(state.headers['strict-transport-security'], 'max-age=31536000');
    const listed = (await desk(t, 'GET', '/api/devices')).json.devices;
    assert.deepEqual(listed.map((one) => one.name), ['Pixel']);
    assert.equal(JSON.stringify(listed).includes(p.cookie.split('=')[1]), false, 'the key is never shown');
    // The desk's pairing routes are not the phone's.
    assert.equal((await phone(p, 'GET', '/api/devices')).json.error, OFF_LIST);
    assert.equal((await phone(p, 'POST', '/api/devices/code', { body: { typed: true } })).json.error, OFF_LIST);
    assert.equal((await phone(p, 'POST', '/api/devices/remove', { body: { all: true } })).json.error, OFF_LIST);
  } finally { t.stop(); }
});

test('not paired: only the pairing page answers; the rest sends it there or says no', async () => {
  const t = await boot();
  try {
    assert.equal((await phone(t, 'GET', '/pair', { cookie: '' })).status, 200);
    assert.equal((await phone(t, 'GET', '/pair.js', { cookie: '' })).status, 200);
    const home = await phone(t, 'GET', '/', { cookie: '' });
    assert.equal(home.status, 303);
    assert.equal(home.headers.location, '/pair');
    assert.equal((await phone(t, 'GET', '/api/state', { cookie: '' })).status, 401);
    assert.equal((await phone(t, 'GET', '/events', { cookie: '' })).status, 401);
    assert.equal((await phone(t, 'GET', '/api/state', { cookie: `__Host-flaude=${'A'.repeat(43)}` })).status, 401);
    assert.equal((await phone(t, 'POST', '/api/send', { cookie: '', body: { conv: 'c-x', text: 'hi' } })).status, 401);
  } finally { t.stop(); }
});

test('refused before anything: another name, another site, a write without the origin or the page header', async () => {
  const t = await paired(await boot());
  try {
    const wrong = await raw(t.phonePort, { target: '/api/state', host: `127.0.0.1:${t.phonePort}`, headers: { cookie: t.cookie } });
    assert.equal(wrong.status, 403, 'Host is not the tunnel name');
    // Said in words on the phone, both sides, so a tunnel that rewrites the name is found at once.
    assert.equal(wrong.json.error, `這個位址跟設定的不一樣：127.0.0.1:${t.phonePort} / ${HOST}`);
    const odd = await raw(t.phonePort, { target: '/api/state', host: `a${'b'.repeat(300)}` });
    assert.ok(odd.json.error.length < 200, 'a long name is cut');
    assert.equal((await phone(t, 'GET', '/api/state', { headers: { 'sec-fetch-site': 'cross-site' } })).status, 403);
    assert.equal((await phone(t, 'GET', '/api/state', { headers: { 'sec-fetch-site': 'same-site' } })).status, 403);
    assert.equal((await phone(t, 'POST', '/api/read', { body: { id: 'c-x' }, headers: { origin: 'https://evil.example' } })).status, 403);
    assert.equal((await phone(t, 'POST', '/api/read', { body: { id: 'c-x' }, headers: { 'x-flaude': '' } })).status, 403);
    assert.equal((await phone(t, 'POST', '/pair', { cookie: '', body: { code: 'x' }, headers: { origin: 'https://evil.example' } })).status, 403);
    assert.equal((await phone(t, 'POST', '/api/read', { body: { id: 'c-x' }, headers: { 'content-type': 'text/plain' } })).status, 415);
  } finally { t.stop(); }
});

/** Every route the desk has, read out of its source: what the phone gets for it is the route table. */
function everyRoute() {
  const root = path.join(__dirname, '..');
  const files = ['app.js', ...fs.readdirSync(path.join(root, 'lib')).filter((name) => name.endsWith('.js')).map((name) => path.join('lib', name))];
  const found = new Set(['/events', '/html/x', '/look/x', '/vendor/monaco/vs/loader.js', '/', ...Object.keys(require('../lib/appmanifest').appFiles()), '/favicon.ico']);
  files.forEach((file) => {
    const text = fs.readFileSync(path.join(root, file), 'utf8');
    (text.match(/'\/(api|tool|door\/v1)\/[a-z0-9/_-]*'/g) || []).forEach((one) => found.add(one.slice(1, -1).replace(/\/$/, '')));
  });
  return [...found].filter((one) => one && !one.endsWith('/v1')).sort();
}

test('the route table: every route of the desk, tried from a paired phone; only the short list gets past the gate', async () => {
  const t = await paired(await boot());
  try {
    const table = [];
    for (const route of everyRoute()) {
      for (const method of ['GET', 'POST']) {
        const answer = await phone(t, method, route, method === 'POST' ? { body: {} } : {});
        const passed = answer.json === null || answer.json.error !== OFF_LIST;
        const listed = PUSH_ROUTES[method].includes(route) || (method === 'POST' ? Boolean(POSTS[route]) : GETS.includes(route) || PAGE_PATHS.includes(route) || PAIR_FILES.includes(route) || GET_PREFIXES.some((prefix) => route.startsWith(prefix)));
        assert.equal(passed, listed, `${method} ${route}: ${answer.status} ${answer.text.slice(0, 80)}`);
        if (passed) table.push(`${method} ${route}`);
      }
    }
    // What a phone must never reach, named, in case a route is ever added to the list by mistake.
    ['/api/manager', '/api/permission', '/api/takeover', '/api/file/save', '/api/file/open', '/api/installed', '/api/installed/add', '/api/update',
      '/api/report/draft', '/api/newproject', '/api/isfolder', '/api/start', '/api/fork', '/tool/html', '/tool/site', '/door/v1/say',
      '/api/day', '/api/time', '/api/typed', '/api/rest', '/api/layout', '/api/saveanswer', '/api/site/keep', '/api/devices'].forEach((never) => {
      assert.ok(!table.includes(`GET ${never}`) && !table.includes(`POST ${never}`), never);
    });
    if (process.env.FLAUDE_ROUTE_TABLE) fs.writeFileSync(process.env.FLAUDE_ROUTE_TABLE, `${table.join('\n')}\n`);
  } finally { t.stop(); }
});

test('a paired phone closes a conversation as Alt+X does: it is kept among the closed ones; a file tile it cannot close', async () => {
  const t = await paired(await boot());
  try {
    const conv = (await desk(t, 'POST', '/api/new', {})).json.id;
    await desk(t, 'POST', '/api/send', { conv, text: '看一下測試', typed: true });
    assert.equal((await phone(t, 'POST', '/api/close', { body: { id: conv } })).status, 200);
    const row = (await phone(t, 'GET', '/api/list')).json.rows.find((one) => one.id === conv);
    assert.ok(row, 'still there, among the closed ones');
    assert.equal(row.open, false);
    const refused = await phone(t, 'POST', '/api/close', { body: { id: 'f-0123456789ab' } });
    assert.notEqual(refused.status, 200);
  } finally { t.stop(); }
});

test('a paired phone that asked for notices is knocked on when a conversation is done, and reads why', async () => {
  const t = await paired(await boot());
  try {
    const key = await phone(t, 'GET', '/api/push/key');
    assert.equal(Buffer.from(key.json.key, 'base64url').length, 65);
    assert.equal(key.json.on, false);
    assert.equal((await phone(t, 'POST', '/api/push/on', { body: { endpoint: 'https://127.0.0.1/x' } })).status, 400);
    assert.equal((await phone(t, 'POST', '/api/push/on', { body: { endpoint: 'https://fcm.googleapis.com/fcm/send/abc' } })).status, 200);
    const conv = (await desk(t, 'POST', '/api/new', {})).json.id;
    await desk(t, 'POST', '/api/send', { conv, text: '看一下測試', typed: true });
    const proc = t.spawned[t.spawned.length - 1];
    proc.opts.onRow({ type: 'system', subtype: 'init', session_id: 's-1' });
    proc.opts.onRow({ type: 'result', is_error: false, result: '好了' });
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.deepEqual(t.knocks, ['https://fcm.googleapis.com/fcm/send/abc']);
    const latest = await phone(t, 'GET', '/api/push/latest');
    assert.equal(latest.json.note.title, '做完了');
    assert.equal(latest.json.note.conv, conv);
    // The desk never sees the phone's push address, and the key pair is a secret file.
    assert.ok(!JSON.stringify((await desk(t, 'GET', '/api/devices')).json).includes('fcm.googleapis.com'));
    assert.equal((await phone(t, 'GET', `/api/file?path=${encodeURIComponent(path.join(t.dataDir, 'vapid.json'))}`)).json.text, undefined);
  } finally { t.stop(); }
});

test('a paired phone: says things to a conversation, marked as from the phone, but runs no `!` line', async () => {
  const t = await paired(await boot());
  try {
    const conv = (await desk(t, 'POST', '/api/new', {})).json.id;
    const said = await phone(t, 'POST', '/api/send', { body: { conv, text: '看一下測試', typed: true } });
    assert.equal(said.status, 202, said.text);
    const peek = (await desk(t, 'GET', `/api/peek?id=${conv}`)).json;
    const items = peek.items || peek.conv?.items || [];
    assert.ok(items.some((item) => item.kind === 'user' && item.phone === true), JSON.stringify(peek).slice(0, 300));
    const shell = await phone(t, 'POST', '/api/send', { body: { conv, text: '!whoami', typed: true } });
    assert.equal(shell.status, 403);
    assert.match(shell.json.error, /不跑 ! 指令/);
    // A session outside Flaude (by its uuid) is not the phone's to reach.
    assert.equal((await phone(t, 'POST', '/api/send', { body: { conv: '123e4567-e89b-42d3-a456-426614174000', text: 'hi' } })).status, 403);
    // The desk's own page can never make a sentence look like the phone's.
    await desk(t, 'POST', '/api/send', { conv, text: 'desk', fromPhone: true });
    const after = (await desk(t, 'GET', `/api/peek?id=${conv}`)).json;
    const deskSaid = (after.items || after.conv?.items || []).find((item) => item.kind === 'user' && /desk/.test(item.text));
    assert.ok(deskSaid && !deskSaid.phone);
  } finally { t.stop(); }
});

test('a paired phone sends pictures alone, named as the phone page names them, and they reach Claude', async () => {
  const t = await paired(await boot());
  try {
    const { withMarks, picsBody } = require('../public/phoneface.js');
    const conv = (await desk(t, 'POST', '/api/new', {})).json.id;
    // Over the 1 MB other requests are held to: a picture has the send route's own room.
    const data = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(2 * 1024 * 1024)]).toString('base64');
    const pics = [{ n: 1, type: 'image/jpeg', data, url: 'blob:x' }];
    const said = await phone(t, 'POST', '/api/send', { body: { conv, text: withMarks('', 1), typed: true, ...picsBody(pics) } });
    assert.equal(said.status, 202, said.text);
    const items = (await phone(t, 'GET', `/api/peek?id=${conv}`)).json.items;
    const shown = items.find((item) => item.kind === 'user');
    assert.equal(shown.images.length, 1);
    assert.equal((await phone(t, 'GET', `/api/image?id=${shown.images[0].id}`)).status, 200, 'and the phone shows it in the thread');
  } finally { t.stop(); }
});

test('a paired phone: a new work tile only in one of his projects; answers only once, never "always"', async () => {
  const t = await paired(await boot());
  try {
    assert.equal((await phone(t, 'POST', '/api/new', { body: { cwd: t.project } })).status, 200);
    assert.equal((await phone(t, 'POST', '/api/new', { body: { cwd: os.tmpdir() } })).status, 403);
    assert.equal((await phone(t, 'POST', '/api/new', { body: {} })).status, 200, 'a chat: no folder, nothing changed');
    assert.equal((await phone(t, 'POST', '/api/new', { body: { work: true } })).status, 403, 'work only in a named project');
    // A terminal's session marked read, as from the desk's list; anything else that is no id stays refused.
    assert.notEqual((await phone(t, 'POST', '/api/read', { body: { id: '22222222-2222-4222-8222-222222222222' } })).status, 403);
    assert.equal((await phone(t, 'POST', '/api/read', { body: { id: '../x' } })).status, 403);
    // A chat carried to work: into one of his projects, never a folder made from the phone.
    assert.equal((await phone(t, 'POST', '/api/handoff', { body: { id: 'c-x', create: 'x', typed: true } })).status, 403);
    assert.equal((await phone(t, 'POST', '/api/handoff', { body: { id: 'c-x', cwd: os.tmpdir() } })).status, 403);
    assert.equal((await phone(t, 'POST', '/api/new', { body: { cwd: t.project, create: 'x', typed: true } })).status, 403);
    const always = await phone(t, 'POST', '/api/answer', { body: { conv: 'c-x', ask: 'a', choice: 'always' } });
    assert.equal(always.status, 403);
    const once = await phone(t, 'POST', '/api/answer', { body: { conv: 'c-x', ask: 'a', choice: 'allow' } });
    assert.notEqual(once.json.error, OFF_LIST, 'allow once gets to the question, which must be on screen');
    assert.equal((await phone(t, 'POST', '/api/permission', { body: { id: 'c-x', mode: 'bypassPermissions' } })).json.error, OFF_LIST);
  } finally { t.stop(); }
});

test('a paired phone: a new work tile on the Flaude workspace chosen, or the one on show; only 1 to 9', async () => {
  const t = await paired(await boot());
  try {
    const made = await phone(t, 'POST', '/api/new', { body: { cwd: t.project, space: 4 } });
    assert.equal(made.status, 200);
    const state = (await desk(t, 'GET', '/api/state')).json;
    assert.ok(((state.spaces['4'] || {}).tiles || []).includes(made.json.id), JSON.stringify(state.spaces));
    assert.equal((await phone(t, 'POST', '/api/new', { body: { cwd: t.project, space: 12 } })).status, 400);
    assert.equal((await phone(t, 'POST', '/api/new', { body: { cwd: t.project } })).status, 200);
  } finally { t.stop(); }
});

test('a paired phone copies a theme and adds a wallpaper; a name that is a path, or what is not a picture, is refused', async () => {
  const t = await paired(await boot());
  try {
    const copied = await phone(t, 'POST', '/api/theme/copy', { body: { name: 'nord' } });
    assert.equal(copied.status, 200, copied.text);
    assert.equal(copied.json.name, 'nord-mine');
    const data = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    const added = await phone(t, 'POST', '/api/wallpaper', { body: { theme: 'nord', type: 'image/png', data } });
    assert.equal(added.status, 200, added.text);
    const listed = (await phone(t, 'GET', '/api/themes')).json.themes;
    assert.ok(listed.some((one) => one.name === 'nord-mine' && one.own));
    assert.ok(listed.find((one) => one.name === 'nord').walls.includes(added.json.file));
    assert.equal((await phone(t, 'GET', `/api/wallpaper?theme=nord&file=${added.json.file}`)).status, 200);
    assert.equal((await phone(t, 'POST', '/api/theme/copy', { body: { name: '../../x' } })).status, 400);
    assert.equal((await phone(t, 'POST', '/api/wallpaper', { body: { theme: '../x', type: 'image/png', data } })).status, 400);
    assert.equal((await phone(t, 'POST', '/api/wallpaper', { body: { theme: 'nord', type: 'text/html', data } })).status, 400);
    assert.equal((await phone(t, 'POST', '/api/wallpaper', { body: { theme: 'nord' } })).status, 403);
  } finally { t.stop(); }
});

test('a paired phone reads files through the same wall, and never the secrets or the pairing files', async () => {
  const t = await paired(await boot());
  try {
    const page = { 'x-flaude': 'page' };
    for (const secret of ['devices.json', 'remote.json', 'door.token']) {
      fs.writeFileSync(path.join(t.dataDir, secret), '{}');
      const read = await phone(t, 'GET', `/api/file?path=${encodeURIComponent(path.join(t.dataDir, secret))}`, { headers: page });
      assert.equal(read.status, 403, secret);
    }
  } finally { t.stop(); }
});

test('signing a phone out ends what it has open, and its cookie opens nothing after', async () => {
  const t = await paired(await boot());
  try {
    const id = (await desk(t, 'GET', '/api/devices')).json.devices[0].id;
    const ended = new Promise((resolve) => {
      const req = http.request({ host: '127.0.0.1', port: t.phonePort, path: '/events', headers: { host: HOST, cookie: t.cookie, 'sec-fetch-site': 'same-origin' } }, (res) => {
        res.on('data', () => {});
        res.on('close', () => resolve(res.statusCode));
        res.on('error', () => resolve(res.statusCode));
        setTimeout(() => desk(t, 'POST', '/api/devices/remove', { id }), 100);
      });
      req.on('error', () => resolve('closed'));
      req.end();
    });
    assert.equal(await ended, 200, 'the stream was open, then ended');
    assert.equal((await phone(t, 'GET', '/api/state')).status, 401);
    assert.equal((await desk(t, 'GET', '/api/state')).json.paired, 0);
  } finally { t.stop(); }
});

test('counting: wrong cookies, pairing tries per address, and failures from everywhere pause pairing', async () => {
  const t = await boot();
  try {
    const stranger = { cookie: '__Host-flaude=nope', headers: { 'cf-connecting-ip': '198.51.100.1' } };
    const statuses = [];
    for (let i = 0; i < 31; i += 1) statuses.push((await phone(t, 'GET', '/api/state', stranger)).status);
    assert.equal(statuses[29], 401);
    assert.equal(statuses[30], 429);
    assert.equal((await phone(t, 'GET', '/api/state', { cookie: 'x', headers: { 'cf-connecting-ip': '198.51.100.2' } })).status, 401, 'another address has its own count');

    await desk(t, 'POST', '/api/devices/code', { typed: true });
    const tries = [];
    for (let i = 0; i < 6; i += 1) tries.push((await phone(t, 'POST', '/pair', { cookie: '', body: { code: 'wrong' }, headers: { 'cf-connecting-ip': '203.0.113.5' } })).status);
    assert.deepEqual(tries, [403, 403, 403, 403, 403, 429]);
    // Twenty failures in a minute, from twenty addresses: pairing stops for everyone for a while.
    for (let i = 0; i < 20; i += 1) await phone(t, 'POST', '/pair', { cookie: '', body: { code: 'wrong' }, headers: { 'cf-connecting-ip': `203.0.113.${100 + i}` } });
    const made = await desk(t, 'POST', '/api/devices/code', { typed: true });
    const right = await phone(t, 'POST', '/pair', { cookie: '', body: { code: new URL(made.json.url).hash.slice(1) }, headers: { 'cf-connecting-ip': '192.0.2.77' } });
    assert.equal(right.status, 429, 'even the right code waits out the pause');
  } finally { t.stop(); }
});

test('through a tunnel: the phone port answers what the tunnel brings; the desk port refuses the same', async () => {
  const t = await paired(await boot());
  // A stand-in for cloudflared: it rewrites the Host to the tunnel name and adds who it forwarded for.
  const tunnelTo = (port) => http.createServer((req, res) => {
    const out = http.request({ host: '127.0.0.1', port, method: req.method, path: req.url,
      headers: { ...req.headers, host: HOST, 'cf-connecting-ip': '198.51.100.44', 'cf-ray': '8a1b2c3d4e5f-TPE', 'x-forwarded-for': '198.51.100.44', 'x-forwarded-proto': 'https' } }, (back) => {
      res.writeHead(back.statusCode, back.headers);
      back.pipe(res);
    });
    req.pipe(out);
  });
  const right = tunnelTo(t.phonePort);
  const wrong = tunnelTo(t.deskPort);
  await new Promise((resolve) => right.listen(0, '127.0.0.1', resolve));
  await new Promise((resolve) => wrong.listen(0, '127.0.0.1', resolve));
  try {
    const headers = { cookie: t.cookie, 'sec-fetch-site': 'same-origin' };
    assert.equal((await raw(right.address().port, { target: '/api/state', host: 'anything', headers })).status, 200);
    assert.equal((await raw(wrong.address().port, { target: '/api/state', host: 'anything', headers })).status, 403, 'a tunnel pointed at the desk port by mistake');
    const listed = (await desk(t, 'GET', '/api/devices')).json.devices[0];
    assert.equal(listed.lastAddr, '198.51.100.44', 'the phone\'s own address, from the tunnel\'s header');
  } finally { right.close(); wrong.close(); t.stop(); }
});
