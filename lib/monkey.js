/**
 * LocalMonkey, as Flaude uses it: a userscript manager of his own that serves any site from his own address
 * (http://127.0.0.1:30600/p/<site>/) with his scripts put in. It is installed, not built in: Flaude neither
 * ships nor starts it. Where it is and its admin token are in <data>/installed.json:
 *
 *   "localmonkey": { "admin": "http://127.0.0.1:30601", "proxy": "http://127.0.0.1:30600", "token": "{secret:LOCALMONKEY_TOKEN}" }
 *
 * with the token itself in installed-secrets.json (lib/outbound.js puts it in at the moment a request goes,
 * and it is never answered, logged or sent to the page). Both addresses may be left out: the proxy is then
 * 30600, and the admin is looked for on the proxy's port + 1 (LocalMonkey keeps its admin on a port of its own,
 * so a proxied page cannot reach it) and then on the proxy's own port (an older LocalMonkey). The proxy address
 * LocalMonkey itself reports (its settings) wins over the guess. `url` (one address for both) is still read.
 *
 * Only the Bearer token is used, from here, never a browser session, and its admin is never shown in a tile or a
 * frame. Three of its admin routes are used: GET /settings (to find it), POST /scripts and PUT /scripts/:id with
 * the script's whole source (LocalMonkey reads @match, makes the site, and answers where it serves it). Nothing
 * else of LocalMonkey's is changed: not its settings, not its rules, and not delivery to other devices, which
 * stays his own action in LocalMonkey.
 */
const fs = require('fs');
const path = require('path');

const DEFAULT_PROXY = 'http://127.0.0.1:30600';
const MAP = 'monkey.json';
const SCRIPT_ID = /^[A-Za-z0-9_-]{1,80}$/;
const SITE_ID = /^[A-Za-z0-9_-]{1,120}$/;
const SECRET_REF = /^\{secret:[A-Za-z0-9_]{1,60}\}$/;
const HOW = 'LocalMonkey 要先自己跑起來，並把它的後台 token 給 Flaude：installed-secrets.json 放 "LOCALMONKEY_TOKEN": "<token>"，'
  + 'installed.json 加 "localmonkey": { "token": "{secret:LOCALMONKEY_TOKEN}" }（token 在 LocalMonkey 的 data/admin-token.txt；'
  + '位址不是預設的 30600 和 30601 時再加 "proxy" 和 "admin"）。LocalMonkey 的後台請用另一個瀏覽器設定檔開，'
  + '不要跟你看代理網站的是同一個：這樣代理裡的網站碰不到你後台的登入。';

/** An http(s) origin from installed.json, or why not; '' when it is not there. */
function originOf(raw, name) {
  if (raw === undefined || raw === '') return { origin: '' };
  let url;
  try { url = new URL(String(raw)); } catch { return { error: `installed.json 的 localmonkey.${name} 不是網址` }; }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return { error: `localmonkey.${name} 要是 http 或 https` };
  if (url.username || url.password) return { error: `localmonkey.${name} 不要帶帳號密碼；token 寫在 token` };
  return { origin: url.origin };
}

/** @returns {{admin:string, proxy:string, token:string}|{error:string}} what installed.json says; '' for what it leaves out */
function configOf(dataDir) {
  let raw = null;
  try { raw = JSON.parse(fs.readFileSync(path.join(dataDir, 'installed.json'), 'utf8')); } catch { raw = null; }
  const entry = raw && typeof raw === 'object' && raw.localmonkey && typeof raw.localmonkey === 'object' ? raw.localmonkey : {};
  const admin = originOf(entry.admin, 'admin');
  const proxy = originOf(entry.proxy !== undefined ? entry.proxy : entry.url, entry.proxy !== undefined ? 'proxy' : 'url');
  const bad = [admin, proxy].find((one) => one.error);
  if (bad) return bad;
  // The token is only ever named here, never written: a plain value would be one more copy of a secret.
  if (entry.token !== undefined && !(typeof entry.token === 'string' && SECRET_REF.test(entry.token))) return { error: 'localmonkey.token 要寫成 {secret:名字}，token 本身放 installed-secrets.json' };
  return { admin: admin.origin, proxy: proxy.origin, token: entry.token || '' };
}

/** Where to look for the admin: as written, else the proxy's port + 1, then the proxy's own port (an older LocalMonkey). */
function adminsOf(config) {
  if (config.admin) return [config.admin];
  const proxy = new URL(config.proxy || DEFAULT_PROXY);
  const next = new URL(proxy.origin);
  next.port = String(Number(proxy.port || (proxy.protocol === 'https:' ? 443 : 80)) + 1);
  return [next.origin, proxy.origin];
}

/** The proxy's origin as LocalMonkey's settings give it (its host, the proxy port), else as written, else the admin's own. */
function proxyFrom(config, admin, settings) {
  if (config.proxy) return config.proxy;
  const port = settings && Number.isInteger(settings.port) && settings.port > 0 && settings.port < 65536 ? settings.port : null;
  if (!port) return admin;
  const url = new URL(admin);
  url.port = String(port);
  return url.origin;
}

/**
 * @param {{dataDir:string, outbound:{request:Function}}} deps
 */
function createMonkey({ dataDir, outbound }) {
  const mapFile = path.join(dataDir, MAP);
  // Where LocalMonkey was last found: asked again when a request to it fails.
  let found = null;

  function readMap() {
    try {
      const held = JSON.parse(fs.readFileSync(mapFile, 'utf8'));
      return held && typeof held.scripts === 'object' && held.scripts ? held.scripts : {};
    } catch { return {}; }
  }

  function writeMap(scripts) {
    fs.mkdirSync(dataDir, { recursive: true });
    const temp = `${mapFile}.${process.pid}.tmp`;
    fs.writeFileSync(temp, `${JSON.stringify({ scripts }, null, 2)}\n`);
    fs.renameSync(temp, mapFile);
  }

  const keyOf = (file) => (process.platform === 'win32' ? file.toLowerCase() : file);
  const call = (at, method, route, body) => outbound.request({ method, url: `${at.admin}/admin/api${route}`, headers: { Authorization: `Bearer ${at.token}` }, body });

  /** @returns {Promise<{ok:true, admin:string, proxy:string, token:string}|{ok:false, error:string}>} */
  async function where() {
    const config = configOf(dataDir);
    if (config.error) return { ok: false, error: config.error };
    if (!config.token) return { ok: false, error: `還沒設定 LocalMonkey。${HOW}` };
    const tried = [];
    for (const admin of adminsOf(config)) {
      const answer = await call({ admin, token: config.token }, 'GET', '/settings');
      if (answer.ok && answer.json && answer.json.settings) {
        found = { ok: true, admin, proxy: proxyFrom(config, admin, answer.json.settings), token: config.token };
        return found;
      }
      tried.push(`${admin}（${answer.ok ? '回答不像 LocalMonkey 的後台' : answer.error}）`);
    }
    return { ok: false, error: `找不到 LocalMonkey 的後台：${tried.join('、')}。${HOW}` };
  }

  /**
   * The script's whole source to LocalMonkey: new, or in place of what it had for this file.
   * @returns {Promise<{ok:true, scriptId:string, targets:Array<{origin:string, siteId:string}>, warnings:string[], origin:string}|{ok:false, error:string}>}
   * origin: the proxy's, where the site is shown
   */
  async function deploy(file, source, again = false) {
    const at = found || await where();
    if (!at.ok) return at;
    const known = readMap()[keyOf(file)];
    let answer = known && SCRIPT_ID.test(known) ? await call(at, 'PUT', `/scripts/${known}`, { source }) : null;
    // One LocalMonkey no longer has (deleted there by him) is made again.
    if (!answer || (!answer.ok && /404/.test(answer.error))) answer = await call(at, 'POST', '/scripts', { source });
    // Gone from where it was (restarted on other ports, say): looked for once more, the next call goes there.
    if (!answer.ok && !again && !/對方回了/.test(answer.error)) { found = null; return deploy(file, source, true); }
    if (!answer.ok) return { ok: false, error: `LocalMonkey 不收：${answer.error}` };
    const script = answer.json && answer.json.script;
    if (!script || !SCRIPT_ID.test(String(script.id))) return { ok: false, error: 'LocalMonkey 的回答裡沒有腳本代號' };
    writeMap({ ...readMap(), [keyOf(file)]: script.id });
    const targets = (Array.isArray(answer.json.targets) ? answer.json.targets : [])
      .filter((one) => one && SITE_ID.test(String(one.siteId)) && typeof one.targetOrigin === 'string')
      .map((one) => ({ origin: one.targetOrigin, siteId: one.siteId }));
    const warnings = (Array.isArray(answer.json.warnings) ? answer.json.warnings : []).filter((one) => typeof one === 'string').map((one) => one.slice(0, 400));
    return { ok: true, scriptId: script.id, targets, warnings, origin: at.proxy };
  }

  /** Whether a file is one of the scripts Flaude gave LocalMonkey. */
  const knows = (file) => Boolean(readMap()[keyOf(file)]);

  /** The address LocalMonkey shows a page of a site at: the proxy's origin, /p/<site>, and the page's path. */
  function proxied(origin, siteId, url) {
    const page = new URL(url);
    return `${origin}/p/${siteId}${page.pathname}${page.search}`;
  }

  /**
   * The one origin the page may frame, for site tiles: the proxy's, never the admin's; '' while LocalMonkey is not
   * set up. Known without asking LocalMonkey: as written, as last found, or the default.
   */
  function frameOrigin() {
    const config = configOf(dataDir);
    if (config.error || !config.token) return '';
    return config.proxy || (found && found.proxy) || DEFAULT_PROXY;
  }

  return { where, deploy, knows, proxied, frameOrigin };
}

module.exports = { createMonkey, configOf, adminsOf, DEFAULT_PROXY, HOW };
