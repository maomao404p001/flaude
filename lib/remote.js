/**
 * The phone's port: a second listener on 127.0.0.1, only when <data>/remote.json is there (lib/remoteconfig.js),
 * which a tunnel (cloudflared, Tailscale Serve) points at. Everything here is refused unless it is on the short
 * list below; a paired phone can read conversations and files and say things to Claude, which runs things on
 * this computer, so what it can do is kept to what a phone in a pocket needs.
 *
 * Every request must come to the tunnel's own name (Host), and a browser's must say it comes from this origin
 * (Sec-Fetch-Site); a write must also carry the Origin and the page's X-Flaude header, which another site's
 * page cannot send without asking first. A paired phone is known by its cookie (__Host-flaude: HttpOnly,
 * Secure, SameSite=Strict); without one only the pairing page answers.
 */
const { sendJson, readJson, isConvId, PAGE_PATHS } = require('./http');
const { createLimiter, createBreaker } = require('./ratelimit');

const COOKIE = '__Host-flaude';
// A browser keeps a cookie at most 400 days; a phone used now and then is asked to pair again after that.
const COOKIE_DAYS = 400;
const MINUTE = 60 * 1000;
const FETCH_SITES = ['same-origin', 'none'];
const PAIR_FILES = ['/pair', '/pair.js', '/pair.css', '/favicon.svg', '/favicon.ico'];

// What a paired phone may read. Not here: the whole disk's project list (/api/manager), installed sites and their
// secrets, settings, the day and time records, the draft of a report, anything of the door or of Claude's tools.
const GETS = ['/events', '/api/state', '/api/busy', '/api/list', '/api/peek', '/api/commands', '/api/files', '/api/file', '/api/file/image',
  '/api/image', '/api/projects', '/api/themes', '/api/bar', '/api/wallpaper', '/manifest.webmanifest', '/icons/192.png', '/icons/512.png',
  '/icons/maskable-512.png', '/themes.css'];
const GET_PREFIXES = ['/html/', '/look/', '/vendor/monaco/'];

// A Claude Code session's own id: one running in a terminal, marked read from the phone as from the desk's list.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SHELL = '手機上不跑 ! 指令，要跑請在電腦上打';
const NOT_HERE = '手機上不能做這個';
// Anything not on the lists below, the same answer whether or not the desk has such a route.
const OFF_LIST = '手機上沒有這個';

/**
 * What a paired phone may ask to change, each with the check its body must pass first. Not here: the `!` shell,
 * saving files, making folders, starting from a folder that is not one of his projects, a permission mode, an
 * "always allow", taking over a terminal's session, updating Flaude, Alt+S, closing a file tile, moving his tiles.
 * @type {Object<string, (body:object, ctx:{projects:string[]})=>string>} '' when it may go on, else why not
 */
const POSTS = {
  '/api/send': (body) => {
    if (!isConvId(body.conv)) return NOT_HERE;
    return typeof body.text === 'string' && body.text.trim().startsWith('!') ? SHELL : '';
  },
  // A conversation running in a terminal: typed into it there, as at the desk (lib/termsay.js). No `!` either.
  '/api/termsay': (body) => {
    if (!isConvId(body.id) && !UUID.test(String(body.id))) return NOT_HERE;
    return typeof body.text === 'string' && body.text.trim().startsWith('!') ? SHELL : '';
  },
  '/api/termstop': (body) => (isConvId(body.id) || UUID.test(String(body.id)) ? '' : NOT_HERE),
  '/api/resend': (body) => (isConvId(body.conv) ? '' : NOT_HERE),
  // A new work tile in a folder that is already one of his projects; nothing new is made on the disk.
  // Or a chat, which has no folder and changes nothing.
  '/api/new': (body, ctx) => {
    if (body.create !== undefined) return '只能在已經有的專案裡開';
    if (body.cwd === undefined && body.work === undefined) return '';
    return typeof body.cwd === 'string' && ctx.projects.includes(foldKey(body.cwd)) ? '' : '只能在已經有的專案裡開';
  },
  // A chat's conclusion carried to work in one of his projects (its 帶去做事 button), or back to the work it came
  // from. Never into a folder made now: that is the desk's, on his own Enter.
  '/api/handoff': (body, ctx) => {
    if (!isConvId(body.id) || body.create !== undefined) return NOT_HERE;
    if (body.back === true || typeof body.project === 'string') return '';
    return typeof body.cwd === 'string' && ctx.projects.includes(foldKey(body.cwd)) ? '' : '只能帶到已經有的專案';
  },
  // Only the question on screen, and only this once: "always" would change what Claude may do from now on.
  '/api/answer': (body) => (body.choice === 'always' ? '手機上只能允許這一次，不能一律允許' : ''),
  '/api/stop': (body) => (isConvId(body.id) ? '' : NOT_HERE),
  '/api/read': (body) => (isConvId(body.id) || UUID.test(String(body.id)) ? '' : NOT_HERE),
  // A conversation's tile put away, as Alt+X on the desk does: the conversation stays and is found again
  // among the closed ones. Only a conversation: a file tile, or anything else, is still the desk's to close.
  '/api/close': (body) => (isConvId(body.id) ? '' : NOT_HERE),
  // A conversation of Flaude's own given a new name, as the desk's rename does.
  '/api/rename': (body) => (isConvId(body.id) ? '' : NOT_HERE),
  // A file or picture to talk about, kept in Flaude's data folder under a name made safe there (app.js).
  '/api/upload': (body) => (typeof body.name === 'string' && typeof body.data === 'string' ? '' : '要有檔名和內容'),
  // A recording to be turned into words (lib/voice.js); only the words come back, nothing is said to Claude by it.
  '/api/voice': (body) => (typeof body.type === 'string' && typeof body.data === 'string' ? '' : '要有錄音'),
  // The theme menu's last two rows: a picture added to a theme's wallpapers, a theme copied to be changed. Both only
  // add a file of their own to Flaude's data folder, under a name made there (lib/themes.js); nothing is replaced.
  '/api/wallpaper': (body) => (typeof body.theme === 'string' && typeof body.data === 'string' ? '' : '要有配色和圖片'),
  '/api/theme/copy': (body) => (typeof body.name === 'string' ? '' : '要有配色的名字'),
};

const foldKey = (dir) => (process.platform === 'win32' ? String(dir).toLowerCase() : String(dir)).replace(/[\\/]+$/, '');

function cookieOf(req) {
  const found = String(req.headers.cookie || '').split(';').map((part) => part.trim()).find((part) => part.startsWith(`${COOKIE}=`));
  return found ? found.slice(COOKIE.length + 1) : '';
}

/** Behind cloudflared every request comes from 127.0.0.1; the phone's own address is in the header it adds. */
function addressOf(req) {
  const told = req.headers['cf-connecting-ip'];
  return typeof told === 'string' && /^[0-9a-fA-F:.]{2,45}$/.test(told) ? told : String(req.socket.remoteAddress || '');
}

/** A header as it may be shown back: printable, one line, short. */
const shown = (text) => String(text === undefined ? '（沒有）' : text).replace(/[^\x20-\x7e]/g, '?').slice(0, 100);

/** @returns {string} why the request is refused before anything is looked at, or '' */
function refusedFor(req, config) {
  // Both names, in words: a tunnel that rewrites the name (or a remote.json with a typo) is seen at once on the phone.
  if (req.headers.host !== config.host) return `這個位址跟設定的不一樣：${shown(req.headers.host)} / ${config.host}`;
  const site = req.headers['sec-fetch-site'];
  if (site !== undefined && !FETCH_SITES.includes(site)) return '只收 Flaude 自己頁面的請求';
  if (req.method !== 'POST') return '';
  if (req.headers.origin !== config.origin || req.headers['x-flaude'] !== 'page') return '只收 Flaude 自己頁面的請求';
  return '';
}

/**
 * @param {object} deps
 * @param {{origin:string, host:string, port:number}} deps.config
 * @param {ReturnType<import('./devices').createDevices>} deps.devices
 * @param {()=>Promise<Array<{cwd:string}>>} deps.projects
 * @param {(req, res, url:URL, phone:{body?:object})=>void} deps.dispatch the desk's own routes, a phone's body already read and checked
 * @param {(res, pathname:string)=>boolean} deps.page serves one of the page's own files
 * @param {(pathname:string)=>number|undefined} deps.bodyCap
 * @param {()=>void} deps.onPaired a phone was paired
 * @param {{handle:Function}} [deps.push] the /api/push/* routes (lib/phonepush.js)
 */
function createRemote({ config, devices, projects, dispatch, page, bodyCap, onPaired = () => {}, push = null, now = Date.now }) {
  const pairsPerAddress = createLimiter({ limit: 5, windowMs: MINUTE, now });
  const pairFails = createBreaker({ limit: 20, windowMs: MINUTE, pauseMs: 5 * MINUTE, now });
  const strangers = createLimiter({ limit: 30, windowMs: MINUTE, now });
  // Each phone's open event streams, closed when it is signed out.
  let streams = [];

  function headers(res) {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000');
    res.setHeader('Referrer-Policy', 'no-referrer');
  }

  async function pair(req, res, addr) {
    if (pairFails.paused() || !pairsPerAddress.hit(addr)) return sendJson(res, 429, { error: '試太多次了，等幾分鐘再掃一次' });
    const body = await readJson(req, 4096);
    const done = devices.pair({ code: body.code, name: body.name, addr });
    if (!done.ok) { pairFails.fail(); return sendJson(res, 403, { error: done.error }); }
    res.setHeader('Set-Cookie', `${COOKIE}=${done.key}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=${COOKIE_DAYS * 86400}`);
    onPaired();
    return sendJson(res, 200, { ok: true, name: done.name });
  }

  const allowedGet = (pathname) => GETS.includes(pathname) || PAGE_PATHS.includes(pathname) || GET_PREFIXES.some((prefix) => pathname.startsWith(prefix));

  async function post(req, res, url) {
    const check = POSTS[url.pathname];
    if (!check) return sendJson(res, 404, { error: OFF_LIST });
    if (!String(req.headers['content-type'] || '').startsWith('application/json')) return sendJson(res, 415, { error: '只收 JSON' });
    const body = await readJson(req, bodyCap(url.pathname));
    const known = url.pathname === '/api/new' || url.pathname === '/api/handoff' ? (await projects().catch(() => [])).map((one) => foldKey(one.cwd)) : [];
    const why = check(body, { projects: known });
    if (why) return sendJson(res, 403, { error: why });
    // Marked as the phone's, past anything the body said: the desk shows it was said from the phone.
    return dispatch(req, res, url, { body: { ...body, fromPhone: true } });
  }

  /** A phone turning its own knocks on or off, or asking what the last one was about. */
  async function pushRoute(req, res, url, device) {
    const body = req.method === 'POST' ? await readJson(req, 4096) : {};
    const got = push ? push.handle(req.method, url.pathname, body, device) : null;
    return got ? sendJson(res, got.status, got.body) : sendJson(res, 404, { error: OFF_LIST });
  }

  function watchStream(res, id) {
    streams = streams.concat({ res, id });
    res.on('close', () => { streams = streams.filter((one) => one.res !== res); });
  }

  async function handle(req, res) {
    headers(res);
    const why = refusedFor(req, config);
    if (why) return sendJson(res, 403, { error: why });
    const url = new URL(req.url, config.origin);
    const addr = addressOf(req);
    if (req.method === 'POST' && url.pathname === '/pair') return pair(req, res, addr);
    if (req.method === 'GET' && url.pathname === '/pair') return page(res, '/pair.html');
    if (req.method === 'GET' && PAIR_FILES.includes(url.pathname)) return dispatch(req, res, url, {});
    const device = devices.who(cookieOf(req));
    if (!device) {
      if (!strangers.hit(addr)) return sendJson(res, 429, { error: '太多次了' });
      // A phone that is not paired (or was signed out) opening the address: sent to the page that says how to pair.
      if (req.method === 'GET' && !url.pathname.startsWith('/api/') && url.pathname !== '/events') { res.writeHead(303, { Location: '/pair', 'Cache-Control': 'no-store' }); return res.end(); }
      return sendJson(res, 401, { error: '這支手機還沒配對，或已經登出' });
    }
    devices.seen(device.id, addr);
    if (url.pathname.startsWith('/api/push/')) return pushRoute(req, res, url, device);
    if (req.method === 'POST') return post(req, res, url);
    if (req.method !== 'GET' || !allowedGet(url.pathname)) return sendJson(res, 404, { error: OFF_LIST });
    if (url.pathname === '/events') watchStream(res, device.id);
    // A phone gets its own page, one thing at a time (public/phone.js), not the desk's tiles.
    if (url.pathname === '/') return page(res, '/phone.html');
    return dispatch(req, res, url, {});
  }

  function handler(req, res) {
    handle(req, res).catch((err) => { if (!res.headersSent) sendJson(res, 400, { error: err.message }); });
  }

  /** A phone signed out on the desk: whatever it has open now ends. */
  function closeStreams(id) {
    streams.filter((one) => id === undefined || one.id === id).forEach((one) => one.res.destroy());
  }

  return { handler, closeStreams };
}

module.exports = { createRemote, COOKIE, POSTS, GETS, GET_PREFIXES, PAIR_FILES, OFF_LIST };
