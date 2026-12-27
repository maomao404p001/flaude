/**
 * A page from somewhere else on this machine, playing against every route. Since Flaude can frame a site
 * served by a local proxy (LocalMonkey), arbitrary JavaScript from the internet runs on a localhost origin a
 * port away from Flaude's. What a browser sends for such a page's requests is written out here by hand: the
 * Origin it adds (or leaves out, for an <img> or a <script>), and the Sec-Fetch-Site it always adds
 * ("same-site" from another port of 127.0.0.1, "cross-site" from localhost). None of it may read or change anything.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { create } = require('../app');
const { tempDir } = require('./fixtures/tmp');

async function boot() {
  const dataDir = tempDir('flaude-hostile-');
  const spawned = [];
  const spawnClaude = (opts) => {
    const proc = { opts, send: () => {}, respond() {}, refuse() {}, control: () => '', interrupt() {}, close() {} };
    spawned.push(proc);
    return proc;
  };
  const projects = { list: async () => [{ cwd: dataDir, name: 'shop', at: 2, count: 3 }] };
  const app = create({ dataDir, spawnClaude, checkClaude: async () => 'ok', projects, running: { list: () => [] },
    detectModels: async () => ({ names: [], ask: async () => '' }), sessions: { list: async () => [], load: async () => null }, scout: async () => '' });
  await app.ready;
  const server = http.createServer(app.handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const stop = () => { app.close(); server.close(); };
  return { port, dataDir, spawned, stop };
}

/** One raw request, as a browser would send it: node's fetch would refuse to set some of these headers. */
function raw(port, { method = 'GET', target, headers = {}, body = '' }) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path: target, headers: { host: `127.0.0.1:${port}`, ...headers, ...(body ? { 'content-length': Buffer.byteLength(body) } : {}) } }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      // An event stream that was let in would never end: what came first is enough to judge it by.
      const timer = setTimeout(() => { res.destroy(); resolve({ status: res.statusCode, headers: res.headers, text: Buffer.concat(chunks).toString() }); }, 400);
      res.on('end', () => { clearTimeout(timer); resolve({ status: res.statusCode, headers: res.headers, text: Buffer.concat(chunks).toString() }); });
    });
    req.on('error', reject);
    req.end(body);
  });
}

// Every family of routes, with what a page would want of it.
const GETS = ['/api/state', '/api/actions', '/api/ledger?id=c-x', '/api/list', '/api/busy', '/api/typed', '/api/projects', '/api/installed', '/api/day', '/api/time', '/api/peek?id=c-x',
  '/api/newproject', '/api/isfolder?path=C%3A%5C', '/api/manager', '/api/carries?id=c-x', `/api/file?path=${encodeURIComponent(os.homedir())}`,
  '/api/file/image?path=x.png', '/events', '/html/x', '/look/x', '/api/image?id=x', '/door/v1/inbox', '/api/update'];
const POSTS = [['/api/new', {}], ['/api/send', { conv: 'c-x', text: 'rm -rf', typed: true }], ['/api/start', { text: 'hi' }], ['/api/bang', { conv: 'c-x', line: 'whoami', typed: true }],
  ['/api/file/save', { path: path.join(os.tmpdir(), 'x.txt'), text: 'x', version: 'f'.repeat(40), typed: true }], ['/api/file/open', { path: os.homedir() }],
  ['/api/update', {}], ['/api/report/draft', { text: 'x' }], ['/api/installed/add', { name: 'x', url: 'http://evil.example' }], ['/api/close', { id: 'c-x' }],
  ['/api/space', { n: 2 }], ['/tool/html', { key: 'x' }], ['/tool/look', { key: 'x' }], ['/tool/site', { key: 'x' }], ['/tool/sift', { key: 'x' }], ['/tool/act', { key: 'x', tool: 'Actions' }], ['/api/actions/line', { id: 'c-x', text: '把 --accent 換成 #2563eb', typed: true }], ['/api/actions/undo', { id: 'c-x', item: 'i1', typed: true }], ['/api/site/keep', { text: 'x', url: 'http://127.0.0.1:30600/', typed: true }], ['/door/v1/start', { text: 'hi' }], ['/api/day/add', { text: 'x' }]];

const PAGES = [
  { name: 'another port of 127.0.0.1', origin: 'http://127.0.0.1:30600', site: 'same-site' },
  { name: 'a localhost name', origin: 'http://localhost:30600', site: 'cross-site' },
];

test('hostile page: from another local port or name, no route answers anything a page could use', async () => {
  const t = await boot();
  try {
    const before = JSON.parse((await raw(t.port, { target: '/api/state' })).text);
    for (const page of PAGES) {
      for (const target of GETS) {
        // fetch() in cors mode: the Origin goes with it.
        const cors = await raw(t.port, { target, headers: { origin: page.origin, 'sec-fetch-site': page.site, 'sec-fetch-mode': 'cors' } });
        assert.equal(cors.status, 403, `${page.name}: fetch ${target} was answered ${cors.status}`);
        assert.equal(cors.headers['access-control-allow-origin'], undefined);
        // <img>, <script>, <link>: no Origin at all, which the Origin check alone let through.
        const tag = await raw(t.port, { target, headers: { 'sec-fetch-site': page.site, 'sec-fetch-mode': 'no-cors', 'sec-fetch-dest': 'script' } });
        assert.equal(tag.status, 403, `${page.name}: <script src=${target}> was answered ${tag.status}`);
        // And a frame of it: a page may put Flaude's own page in a frame of its own to have him click there.
        const framed = await raw(t.port, { target, headers: { 'sec-fetch-site': page.site, 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'iframe' } });
        assert.equal(framed.status, 403, `${page.name}: a frame of ${target} was answered ${framed.status}`);
      }
      for (const [target, body] of POSTS) {
        // A form or a text/plain fetch needs no asking first; JSON would, and the asking is never answered.
        const simple = await raw(t.port, { method: 'POST', target, body: JSON.stringify(body), headers: { origin: page.origin, 'content-type': 'text/plain', 'sec-fetch-site': page.site, 'sec-fetch-mode': 'no-cors' } });
        assert.equal(simple.status, 403, `${page.name}: POST ${target} was answered ${simple.status}`);
        const asked = await raw(t.port, { method: 'OPTIONS', target, headers: { origin: page.origin, 'access-control-request-method': 'POST', 'access-control-request-headers': 'content-type,x-flaude', 'sec-fetch-site': page.site, 'sec-fetch-mode': 'cors' } });
        assert.equal(asked.headers['access-control-allow-origin'], undefined, `${page.name}: the asking for ${target} was granted`);
        assert.equal(asked.headers['access-control-allow-headers'], undefined);
      }
    }
    // Nothing was started, sent or written.
    assert.equal(t.spawned.length, 0);
    const after = JSON.parse((await raw(t.port, { target: '/api/state' })).text);
    assert.deepEqual(Object.keys(after.convs).sort(), Object.keys(before.convs).sort());
    assert.ok(!fs.existsSync(path.join(t.dataDir, 'installed.json')) || !fs.readFileSync(path.join(t.dataDir, 'installed.json'), 'utf8').includes('evil.example'));
  } finally { t.stop(); }
});

test('hostile page: every way Flaude is reached on purpose is still answered', async () => {
  const t = await boot();
  try {
    const own = `http://127.0.0.1:${t.port}`;
    const get = (target, headers = {}) => raw(t.port, { target, headers });
    const page = (dest, mode = 'no-cors') => ({ 'sec-fetch-site': 'same-origin', 'sec-fetch-mode': mode, 'sec-fetch-dest': dest });
    // Its own page: a fetch, the event stream, a script, a picture.
    assert.equal((await get('/api/state', page('empty', 'cors'))).status, 200);
    assert.equal((await get('/events', page('empty', 'cors'))).status, 200, 'the event stream');
    assert.equal((await get('/client.js', page('script'))).status, 200);
    // The editor frame of a file tile (not sandboxed: same-origin), Monaco from it, and Monaco's workers.
    assert.equal((await get('/editor.html', page('iframe', 'navigate'))).status, 200, 'the editor frame');
    assert.equal((await get('/vendor/monaco/vs/loader.js', page('script'))).status, 200, 'Monaco, asked by the editor frame');
    assert.equal((await get('/vendor/monaco/vs/loader.js', page('worker', 'same-origin'))).status, 200, 'a Monaco worker');
    // An Html or Look frame is navigated by the page (same-origin); its document loads nothing from Flaude.
    assert.notEqual((await get('/html/no-such', page('iframe', 'navigate'))).status, 403, 'an Html frame');
    assert.notEqual((await get('/look/no-such', page('image'))).status, 403, 'a Look screenshot');
    // Typed into the address bar, a bookmark, `flaude open` and the installed app window: a navigation from nowhere.
    assert.equal((await get('/', { 'sec-fetch-site': 'none', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' })).status, 200, 'address bar, bookmark, flaude open, app window');
    // Programs: the door's Node clients and curl send none of these headers; so do browsers too old to know them.
    assert.equal((await get('/api/state')).status, 200, 'a program, or an older browser');
    assert.notEqual((await get('/door/v1/inbox')).status, 403, 'the door, judged by its own token, not turned away here');
    const posted = await raw(t.port, { method: 'POST', target: '/api/space', body: JSON.stringify({ n: 2 }), headers: { origin: own, 'content-type': 'application/json', 'x-flaude': 'page', 'sec-fetch-site': 'same-origin' } });
    assert.equal(posted.status, 200);
    // An older browser with no Sec-Fetch headers falls back to the checks there were before: its Origin.
    assert.equal((await raw(t.port, { method: 'POST', target: '/api/space', body: JSON.stringify({ n: 2 }), headers: { origin: 'http://127.0.0.1:30600', 'content-type': 'application/json' } })).status, 403);
  } finally { t.stop(); }
});

test('site tiles: the page may frame LocalMonkey\'s origin only once it is set up, and what a page hands over is saved only on his key', async () => {
  const t = await boot();
  try {
    const csp = async () => (await raw(t.port, { target: '/' })).headers['content-security-policy'];
    assert.doesNotMatch(await csp(), /frame-src/);
    fs.writeFileSync(path.join(t.dataDir, 'installed.json'), JSON.stringify({ things: [], localmonkey: { url: 'http://127.0.0.1:30600', token: '{secret:LOCALMONKEY_TOKEN}' } }));
    assert.match(await csp(), /; frame-src 'self' http:\/\/127\.0\.0\.1:30600$/);
    assert.match(await csp(), /frame-ancestors 'none'/);
    const own = `http://127.0.0.1:${t.port}`;
    const keep = (body) => raw(t.port, { method: 'POST', target: '/api/site/keep', body: JSON.stringify(body), headers: { origin: own, 'content-type': 'application/json', 'sec-fetch-site': 'same-origin' } });
    assert.equal((await keep({ text: 'titles', url: 'http://127.0.0.1:30600/p/x/' })).status, 403, 'not without his key');
    const saved = await keep({ text: '<script>alert(1)</script> titles', url: 'http://127.0.0.1:30600/p/x/', typed: true });
    assert.equal(saved.status, 200);
    const file = JSON.parse(saved.text).path;
    assert.ok(file.startsWith(path.join(t.dataDir, 'docs')));
    assert.match(fs.readFileSync(file, 'utf8'), /project: 127\.0\.0\.1:30600\n[^]*<script>alert\(1\)<\/script> titles/);
    assert.equal((await keep({ text: 'x'.repeat(20001), url: 'http://127.0.0.1:30600/', typed: true })).status, 400);
  } finally { t.stop(); }
});

test('hostile page: a link to Flaude on another page opens the page, and nothing else is opened that way', async () => {
  const t = await boot();
  try {
    for (const site of ['cross-site', 'same-site']) {
      const nav = { 'sec-fetch-site': site, 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' };
      assert.equal((await raw(t.port, { target: '/', headers: nav })).status, 200, `${site}: a clicked link opens the page`);
      assert.equal((await raw(t.port, { target: '/api/state', headers: nav })).status, 403, `${site}: a link to an api address`);
      assert.equal((await raw(t.port, { target: '/', headers: { ...nav, 'sec-fetch-dest': 'iframe' } })).status, 403, `${site}: the page in a frame`);
      assert.equal((await raw(t.port, { target: '/', headers: { ...nav, 'sec-fetch-mode': 'no-cors', 'sec-fetch-dest': 'script' } })).status, 403, `${site}: the page as a script`);
      assert.equal((await raw(t.port, { method: 'POST', target: '/', headers: nav })).status, 403, `${site}: a form posted to the page`);
    }
  } finally { t.stop(); }
});
