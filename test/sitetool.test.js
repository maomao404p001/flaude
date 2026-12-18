/**
 * The Site tool (lib/sitetool.js) with LocalMonkey (lib/monkey.js): a made-up site on a loopback port, and a
 * stand-in LocalMonkey that does what the real one does for the two routes Flaude uses (it reads @match, makes
 * the site, serves it at /p/<site>/ with the script put in). No outside site and no real LocalMonkey is used.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { createMonkey, configOf, adminsOf } = require('../lib/monkey');
const { createOwnSites } = require('../lib/ownsites');
const { createSiteTool, checkSite, headerFor, bumped } = require('../lib/sitetool');
const { createOutbound } = require('../lib/outbound');
const { createLookTool } = require('../lib/looktool');
const { createHeadless, findBrowser } = require('../lib/headless');
const { createRenders } = require('../lib/renders');
const { takenOf, TAKE_MAX } = require('../public/sitetile.js');
const { tidy } = require('../lib/tidy');
const { diffOf, toolSummary } = require('../lib/rows');
const { answer } = require('../lib/htmlmcp');
const { tempDir } = require('./fixtures/tmp');

const program = findBrowser();
const real = { skip: program ? false : 'no Chrome or Edge on this machine' };
const TOKEN = 'lm-test-token';
const NEWS = '<!doctype html><html><head><meta charset="utf-8"><title>News</title></head><body><h1 class="title">Old headline</h1>'
  + '<div class="ad">Buy now</div><ul><li>One</li><li>Two</li></ul><div class="ad">Sale</div></body></html>';

const listen = (server) => new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));

function newsSite() {
  return http.createServer((req, res) => { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(NEWS); });
}

/**
 * LocalMonkey as it is now: its admin API on a port of its own (with the routes Flaude calls), and its proxy, with
 * the scripts put in, on another, where /admin is not there at all.
 */
function fakeMonkey() {
  const scripts = new Map();
  const calls = [];
  let proxyPort = 0;
  const matchOf = (source) => { const m = /@match\s+(\S+)/.exec(source); return m ? new URL(m[1].replace(/\*$/, '')).origin : ''; };
  const siteIdOf = (origin) => new URL(origin).host.replace(/[^a-z0-9]+/gi, '-');
  const sender = (res) => (status, body, type = 'application/json') => { res.writeHead(status, { 'Content-Type': type }); res.end(type === 'application/json' ? JSON.stringify(body) : body); };
  const admin = http.createServer(async (req, res) => {
    const send = sender(res);
    if (!req.url.startsWith('/admin/api/')) return send(404, { error: 'not_found' });
    if (req.headers.authorization !== `Bearer ${TOKEN}`) return send(401, { error: 'unauthorized' });
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString() || '{}');
    calls.push({ method: req.method, url: req.url, body });
    if (req.method === 'GET' && req.url === '/admin/api/settings') return send(200, { settings: { port: proxyPort, adminPort: admin.address().port } });
    const put = /^\/admin\/api\/scripts\/([\w-]+)$/.exec(req.url);
    if (req.method === 'PUT' && put && !scripts.has(put[1])) return send(404, { error: 'not_found' });
    if (!((req.method === 'POST' && req.url === '/admin/api/scripts') || (req.method === 'PUT' && put))) return send(404, { error: 'not_found' });
    const id = put ? put[1] : `scr_${scripts.size + 1}`;
    const origin = matchOf(body.source);
    scripts.set(id, { source: body.source, origin });
    return send(put ? 200 : 201, { script: { id, source: body.source }, targets: origin ? [{ targetOrigin: origin, siteId: siteIdOf(origin) }] : [], warnings: [] });
  });
  const proxy = http.createServer(async (req, res) => {
    const send = sender(res);
    const script = /^\/__lm\/script\/([\w-]+)\.js$/.exec(req.url);
    if (script && scripts.has(script[1])) return send(200, scripts.get(script[1]).source, 'application/javascript');
    const proxied = /^\/p\/([\w-]+)(\/.*)?$/.exec(req.url);
    const found = proxied && [...scripts.entries()].filter(([, one]) => siteIdOf(one.origin) === proxied[1]);
    if (!found || !found.length) return send(404, 'not here', 'text/plain');
    const page = await fetch(`${found[0][1].origin}${proxied[2] || '/'}`).then((r) => r.text());
    return send(200, page.replace('</body>', `${found.map(([id]) => `<script src="/__lm/script/${id}.js"></script>`).join('')}</body>`), 'text/html; charset=utf-8');
  });
  return {
    scripts, calls,
    /** Both listening; the admin port (what Flaude is told) and the proxy port (what LocalMonkey reports). */
    start: async () => { proxyPort = await listen(proxy); return { admin: await listen(admin), proxy: proxyPort }; },
    close: () => { admin.close(); proxy.close(); },
  };
}

async function setup({ withLook = false, monkeyPort = 0, token = true } = {}) {
  const dataDir = tempDir('flaude-site-');
  const projects = tempDir('flaude-site-projects-');
  if (monkeyPort) {
    fs.writeFileSync(path.join(dataDir, 'installed.json'), JSON.stringify({ things: [], localmonkey: { admin: `http://127.0.0.1:${monkeyPort}`, ...(token ? { token: '{secret:LOCALMONKEY_TOKEN}' } : {}) } }));
    fs.writeFileSync(path.join(dataDir, 'installed-secrets.json'), JSON.stringify({ LOCALMONKEY_TOKEN: TOKEN }));
  }
  const emitted = [];
  const opened = [];
  const attached = [];
  const headless = withLook ? createHeadless({ program, profileDir: path.join(dataDir, 'browser'), startMs: 60000 }) : null;
  const lookTool = withLook ? createLookTool({ headless, shots: createRenders({ dir: path.join(dataDir, 'shots'), ext: 'shot' }), ownPort: 4497,
    convOf: (key) => (key === 'k' ? 'c1' : undefined), attach: () => {} }) : null;
  const look = lookTool ? (call) => lookTool.call(call) : async () => ({ status: 200, result: { content: [{ type: 'text', text: 'looked' }] } });
  const tool = createSiteTool({ monkey: createMonkey({ dataDir, outbound: createOutbound(dataDir) }), ownSites: createOwnSites(dataDir), scriptsRoot: async () => projects,
    look, openSite: (conv, file, site) => opened.push({ conv, file, site }), attach: (conv, id, fields) => attached.push(fields),
    convOf: (key) => (key === 'k' ? 'c1' : undefined), emit: (type, data) => emitted.push({ type, data }), ownPort: 4497 });
  return { dataDir, projects, tool, emitted, opened, attached, stop: async () => { if (headless) await headless.stop(); } };
}

test('site tool: a sentence becomes a script file of its own folder, LocalMonkey serves the site with it, and Look sees the change', real, async () => {
  const site = newsSite();
  const sitePort = await listen(site);
  const lm = fakeMonkey();
  const ports = await lm.start();
  const t = await setup({ withLook: true, monkeyPort: ports.admin });
  try {
    const url = `http://127.0.0.1:${sitePort}/`;
    const source = "document.querySelectorAll('.ad').forEach((ad) => ad.remove());\ndocument.querySelector('.title').textContent = 'New headline';\n";
    const out = await t.tool.call({ key: 'k', toolUseId: 'tu1', args: { url, name: 'news-clean', source, read: ['.ad', 'h1'] } });
    const text = out.result.content.map((part) => part.text || '').join('\n');
    assert.equal(out.result.isError, false, text);
    const file = path.join(t.projects, 'tampermonkey-news-clean', 'news-clean.user.js');
    const written = fs.readFileSync(file, 'utf8');
    assert.match(written, /^\/\/ ==UserScript==\n\/\/ @name {9}news-clean\n\/\/ @version {6}0\.1\.0\n\/\/ @match {8}http:\/\/127\.0\.0\.1:\d+\/\*\n/);
    assert.ok(written.endsWith(source));
    // Shown at the proxy's address, which LocalMonkey's own settings gave: never the admin's.
    const proxied = `http://127.0.0.1:${ports.proxy}/p/127-0-0-1-${sitePort}/`;
    assert.match(text, new RegExp(`at ${proxied.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}`));
    // What Look read on the proxied page is the page as the script left it.
    assert.match(text, /Text of \.ad: nothing matches\./);
    assert.match(text, /Text of h1 \(1 matched\):\n {2}1\. New headline/);
    assert.ok(out.result.content.some((part) => part.type === 'image'));
    assert.deepEqual(t.opened, [{ conv: 'c1', file, site: proxied }]);
    assert.deepEqual(t.emitted, [{ type: 'site', data: { path: file } }]);
    assert.deepEqual(lm.calls.map((one) => `${one.method} ${one.url}`), ['GET /admin/api/settings', 'POST /admin/api/scripts']);

    // A change to it is an edit of the same script, sent to LocalMonkey in place of the old.
    const again = await t.tool.call({ key: 'k', toolUseId: 'tu2', args: { url, name: 'news-clean', old_string: "'New headline'", new_string: "'Newer headline'", read: ['h1'] } });
    const said = again.result.content.map((part) => part.text || '').join('\n');
    assert.match(said, /1\. Newer headline/);
    assert.match(fs.readFileSync(file, 'utf8'), /@version {6}0\.1\.1\n/, 'raised, so a Tampermonkey that has it takes the change');
    assert.deepEqual(lm.calls.map((one) => `${one.method} ${one.url}`), ['GET /admin/api/settings', 'POST /admin/api/scripts', 'PUT /admin/api/scripts/scr_1'], 'found once, then used');

    // His own save of the file reaches LocalMonkey too, and the tile is told to reload; the same text twice is sent once.
    fs.writeFileSync(file, `${fs.readFileSync(file, 'utf8')}// his line\n`);
    await t.tool.changed(file);
    await t.tool.changed(file);
    assert.equal(lm.calls.length, 4);
    assert.match(lm.calls[3].body.source, /his line/);
    assert.deepEqual(t.emitted.slice(-1), [{ type: 'site', data: { path: file } }]);
  } finally {
    await t.stop();
    site.close();
    lm.close();
  }
});

test('site tool: nothing is written when LocalMonkey is not set up or refuses, and the way to set it up is said in one line', async () => {
  const none = await setup();
  const out = await none.tool.call({ key: 'k', toolUseId: 'tu', args: { url: 'https://news.example.com/', name: 'x', source: 'alert(1)' } });
  assert.equal(out.result.isError, true);
  assert.match(out.result.content[0].text, /還沒設定 LocalMonkey.*installed-secrets\.json.*LOCALMONKEY_TOKEN.*Nothing was written\./s);
  assert.deepEqual(fs.readdirSync(none.projects), []);

  const lm = fakeMonkey();
  const wrong = await setup({ monkeyPort: (await lm.start()).admin });
  fs.writeFileSync(path.join(wrong.dataDir, 'installed-secrets.json'), JSON.stringify({ LOCALMONKEY_TOKEN: 'not-it' }));
  try {
    const refused = await wrong.tool.call({ key: 'k', toolUseId: 'tu', args: { url: 'https://news.example.com/', name: 'x', source: 'alert(1)' } });
    assert.match(refused.result.content[0].text, /找不到 LocalMonkey 的後台：http:\/\/127\.0\.0\.1:\d+（對方回了 401.*另一個瀏覽器設定檔.*Nothing was written\./);
    assert.ok(!refused.result.content[0].text.includes(TOKEN));
    assert.deepEqual(fs.readdirSync(wrong.projects), []);
    // A key no conversation holds is turned away before anything.
    assert.equal((await wrong.tool.call({ key: 'nope', args: {} })).status, 403);
  } finally { lm.close(); }
});

test('site tool: a site of his own is answered with its project folder, and nothing is written', async () => {
  const t = await setup();
  const folder = path.join(os.tmpdir(), 'his-shop');
  createOwnSites(t.dataDir).ensure();
  fs.writeFileSync(path.join(t.dataDir, 'sites.json'), JSON.stringify({ sites: [{ host: 'shop.example.com', folder, dev: 'http://localhost:3000/' }] }));
  const out = await t.tool.call({ key: 'k', toolUseId: 'tu', args: { url: 'https://shop.example.com/cart', name: 'shop-fix', source: 'x()' } });
  assert.equal(out.result.isError, false);
  assert.match(out.result.content[0].text, new RegExp(`his own site: its project is at ${folder.replace(/\\/g, '\\\\')}\\. Change the source there`));
  assert.match(out.result.content[0].text, /check it with Look at its development address http:\/\/localhost:3000\//);
  // The page frames one origin besides its own, LocalMonkey's: his development address is looked at, not framed.
  assert.deepEqual(t.opened, []);
  assert.deepEqual(fs.readdirSync(t.projects), []);
});

test('site tool: what a call may ask is held to its shapes', () => {
  assert.equal(checkSite({ url: 'https://a.example/', name: 'ok-name', source: 'x' }, 4497).ok, true);
  assert.match(checkSite({ url: 'file:///C:/x', name: 'a', source: 'x' }, 4497).error, /http or https/);
  assert.match(checkSite({ url: 'https://u:p@a.example/', name: 'a', source: 'x' }, 4497).error, /no logins/);
  assert.match(checkSite({ url: 'http://127.0.0.1:4497/', name: 'a', source: 'x' }, 4497).error, /Flaude itself/);
  // The name is a folder: nothing that climbs out of the projects folder, nothing but letters, digits and dashes.
  ['../x', 'A', 'a/b', 'a b', ''].forEach((name) => assert.match(checkSite({ url: 'https://a.example/', name, source: 'x' }, 4497).error, /name/));
  assert.match(checkSite({ url: 'https://a.example/', name: 'a' }, 4497).error, /either/);
  assert.match(checkSite({ url: 'https://a.example/', name: 'a', source: 'x', old_string: 'a', new_string: 'b' }, 4497).error, /either/);
});

test('site tool: LocalMonkey\'s token is only ever named in installed.json, never written there', () => {
  const dir = tempDir('flaude-lmconf-');
  assert.deepEqual(configOf(dir), { admin: '', proxy: '', token: '' });
  fs.writeFileSync(path.join(dir, 'installed.json'), JSON.stringify({ localmonkey: { url: 'http://127.0.0.1:30600', token: 'plain-token' } }));
  assert.match(configOf(dir).error, /secret/);
  fs.writeFileSync(path.join(dir, 'installed.json'), JSON.stringify({ localmonkey: { url: 'http://me:pw@127.0.0.1:30600' } }));
  assert.match(configOf(dir).error, /帳號密碼/);
  // What goes into the page's CSP is the parsed origin only: nothing written there can add a directive.
  fs.writeFileSync(path.join(dir, 'installed.json'), JSON.stringify({ localmonkey: { url: "http://127.0.0.1:30600/x; script-src 'unsafe-inline'" } }));
  assert.equal(configOf(dir).proxy, 'http://127.0.0.1:30600', 'url, the one address of an older setting, is the proxy');
  fs.writeFileSync(path.join(dir, 'installed.json'), JSON.stringify({ localmonkey: { url: "http://a b; script-src *" } }));
  assert.match(configOf(dir).error, /不是網址/);
});

test('site tile: a page may hand over only plain text, only from its own frame and LocalMonkey\'s origin, cut to size', () => {
  const frame = {};
  const origin = 'http://127.0.0.1:30600';
  const ok = (data, over = {}) => takenOf({ source: frame, origin, data, ...over }, frame, origin);
  assert.deepEqual(ok({ flaude: 'take', text: '  a\r\nb  ' }), { text: 'a\nb', cut: false });
  assert.equal(ok({ flaude: 'take', text: 'x' }, { origin: 'http://127.0.0.1:4497' }), null, 'Flaude itself, or any other origin');
  assert.equal(ok({ flaude: 'take', text: 'x' }, { origin: 'http://localhost:30600' }), null);
  assert.equal(ok({ flaude: 'take', text: 'x' }, { source: {} }), null, 'another frame on the same origin');
  assert.equal(ok({ flaude: 'take', text: { html: '<b>' } }), null);
  assert.equal(ok({ flaude: 'run', text: 'rm -rf' }), null);
  assert.equal(ok('just a string'), null);
  assert.equal(ok({ flaude: 'take', text: '   ' }), null);
  const long = ok({ flaude: 'take', text: 'x'.repeat(TAKE_MAX + 5) });
  assert.deepEqual([long.text.length, long.cut], [TAKE_MAX, true]);
});

test('site tile: kept across a restart with its address; a Site call shows as the change it makes', async () => {
  const kept = tidy({ spaces: { 1: { tiles: ['f-0123456789ab', 'f-0123456789ac', 'f-0123456789ad'], focus: 'f-0123456789ab' } },
    files: { 'f-0123456789ab': { path: 'C:\\p\\tampermonkey-a\\a.user.js', site: 'http://127.0.0.1:30600/p/x/' }, 'f-0123456789ac': { path: '', site: 'http://localhost:3000/' },
      'f-0123456789ad': { path: '', site: 'javascript:alert(1)' } } }, os.homedir()).files;
  assert.deepEqual(Object.keys(kept), ['f-0123456789ab', 'f-0123456789ac']);
  assert.equal(kept['f-0123456789ab'].site, 'http://127.0.0.1:30600/p/x/');
  assert.deepEqual(diffOf('mcp__flaude__Site', { name: 'a', source: 'x()' }), { file: 'tampermonkey-a/a.user.js', del: '', add: 'x()' });
  assert.deepEqual(diffOf('mcp__flaude__Site', { name: 'a', old_string: 'x', new_string: 'y' }), { file: 'tampermonkey-a/a.user.js', del: 'x', add: 'y' });
  assert.equal(toolSummary({ name: 'ptt-no-ads', url: 'https://www.ptt.cc/bbs/' }, 'mcp__flaude__Site'), 'ptt-no-ads · www.ptt.cc');
  const listed = await answer({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, { FLAUDE_TOOL_URL: 'x', FLAUDE_LOOK_URL: 'y', FLAUDE_SITE_URL: 'z' });
  assert.deepEqual(listed.result.tools.map((one) => one.name), ['Html', 'Look', 'Site']);
});

test('site tool: a new script starts at @version 0.1.0, and each change Claude makes raises it, so Tampermonkey takes it', () => {
  assert.match(headerFor('a', 'https://a.example'), /\/\/ @version {6}0\.1\.0\n/);
  const old = '// ==UserScript==\n// @name a\n// @version      1.2.9\n// ==/UserScript==\nx();\n';
  assert.equal(bumped(old, old.replace('x();', 'y();')), old.replace('x();', 'y();').replace('1.2.9', '1.2.10'));
  const raised = old.replace('1.2.9', '2.0.0');
  assert.equal(bumped(old, raised), raised, 'a version Claude set itself is kept');
  assert.equal(bumped(null, old), old, 'a new script keeps what it says');
  assert.equal(bumped(old, 'no header any more'), 'no header any more');
  assert.equal(bumped(old, old), old, 'no change, no new version');
});

test('LocalMonkey: its admin is looked for on the proxy port + 1, then on the proxy port (an older one); the proxy is what it reports', async () => {
  assert.deepEqual(adminsOf({ admin: '', proxy: '' }), ['http://127.0.0.1:30601', 'http://127.0.0.1:30600']);
  assert.deepEqual(adminsOf({ admin: '', proxy: 'http://127.0.0.1:4000' }), ['http://127.0.0.1:4001', 'http://127.0.0.1:4000']);
  assert.deepEqual(adminsOf({ admin: 'http://127.0.0.1:9', proxy: '' }), ['http://127.0.0.1:9'], 'as written, nothing else tried');
  const found = async (up) => {
    const dir = tempDir('flaude-lmfind-');
    fs.writeFileSync(path.join(dir, 'installed.json'), JSON.stringify({ localmonkey: { token: '{secret:LOCALMONKEY_TOKEN}' } }));
    const asked = [];
    const outbound = { request: async ({ url, headers }) => {
      asked.push(url);
      assert.equal(headers.Authorization, 'Bearer {secret:LOCALMONKEY_TOKEN}', 'the token by name only: lib/outbound.js puts it in');
      const at = Object.keys(up).find((origin) => url.startsWith(origin));
      return at ? { ok: true, status: 200, json: { settings: { port: up[at] } } } : { ok: false, error: '連不上：ECONNREFUSED' };
    } };
    const monkey = createMonkey({ dataDir: dir, outbound });
    assert.equal(monkey.frameOrigin(), 'http://127.0.0.1:30600', 'the default before it is found');
    return { where: await monkey.where(), asked, frame: monkey.frameOrigin() };
  };
  const now = await found({ 'http://127.0.0.1:30601': 30600 });
  assert.deepEqual([now.where.admin, now.where.proxy, now.asked.length], ['http://127.0.0.1:30601', 'http://127.0.0.1:30600', 1]);
  const old = await found({ 'http://127.0.0.1:30600': 30600 });
  assert.deepEqual([old.where.admin, old.where.proxy, old.asked], ['http://127.0.0.1:30600', 'http://127.0.0.1:30600', ['http://127.0.0.1:30601/admin/api/settings', 'http://127.0.0.1:30600/admin/api/settings']]);
  const moved = await found({ 'http://127.0.0.1:30601': 31000 });
  assert.equal(moved.frame, 'http://127.0.0.1:31000', 'the page frames the proxy LocalMonkey reports, never its admin');
  const none = await found({});
  assert.match(none.where.error, /找不到 LocalMonkey 的後台：http:\/\/127\.0\.0\.1:30601（連不上：ECONNREFUSED）、http:\/\/127\.0\.0\.1:30600/);
});
