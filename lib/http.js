/** Small HTTP helpers: JSON in/out, the fixed list of static files, input checks at the boundary. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { isUuid } = require('./claude');
const { CONV_ID } = require('./store');
const Spaces = require('../public/spaces.js');

const MAX_BODY = 1024 * 1024;
const MAX_TEXT = 100000;
const MAX_QUOTE = 20000;
const MAX_NAME = 80;
const MAX_TILES = 40;
const JS = 'text/javascript; charset=utf-8';
const STAMP_META = /<meta name="flaude-stamp" content="[^"]*">/;
const WOFF2 = 'font/woff2';
const FOREVER = 'public, max-age=31536000, immutable';
// The page's own policy: nothing from outside it, no inline script or style.
const PAGE_CSP = "default-src 'self'; style-src 'self'; script-src 'self'; img-src 'self' blob:; frame-ancestors 'none'";
// The editor frame of a file tile (public/editor.html) only: Monaco sets inline styles (its line positions, its theme), so this one
// document allows them, and runs its language workers. Scripts are still this server's own only; it shows nothing but file text.
const EDITOR_CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; worker-src 'self'; frame-ancestors 'self'";
// Monaco 0.52.2 (public/vendor/monaco, MIT): read from disk when asked, not held in memory with the page; one version under one path.
const MONACO_DIR = path.join(__dirname, '..', 'public', 'vendor', 'monaco');
const MONACO_TYPES = { '.js': JS, '.css': 'text/css; charset=utf-8', '.ttf': 'font/ttf', '.txt': 'text/plain; charset=utf-8' };
const FONTS = ['JetBrainsMono', 'IBMPlexMono'].flatMap((face) => ['Regular', 'Medium', 'SemiBold', 'Bold'].map((weight) => `${face}-${weight}.woff2`));
// path → [file under public/, content type, cache (default: never, so a changed page is seen at once)]
const STATIC = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/style.css': ['style.css', 'text/css; charset=utf-8'],
  '/prose.css': ['prose.css', 'text/css; charset=utf-8'],
  '/report.css': ['report.css', 'text/css; charset=utf-8'],
  '/sitetile.css': ['sitetile.css', 'text/css; charset=utf-8'],
  '/pairsheet.css': ['pairsheet.css', 'text/css; charset=utf-8'],
  '/fonts.css': ['fonts.css', 'text/css; charset=utf-8'],
  // The faces Flaude comes with (public/vendor/fonts, SIL OFL). Their files never change under one name.
  ...Object.fromEntries(FONTS.map((file) => [`/vendor/fonts/${file}`, [path.join('vendor', 'fonts', file), WOFF2, FOREVER]])),
  ...Object.fromEntries(['early', 'md', 'layout', 'spaces', 'keys', 'palette', 'wall', 'bar', 'unread', 'mark', 'preview', 'inbox', 'listface', 'harvestscreen', 'articlewall', 'handed', 'checkface', 'reload', 'recall', 'picclip', 'fonts', 'projects', 'day', 'dayface', 'today', 'timeface', 'time', 'welcome', 'asking', 'agents', 'offer', 'bang', 'htmlframe', 'testbar', 'ansi', 'outjson', 'toolout', 'live', 'stamp', 'still', 'answer', 'fold', 'diff', 'turnline', 'working', 'notify', 'actcard', 'picks', 'view', 'tilework', 'nod', 'jobbar', 'route', 'blockedit', 'handcard', 'tile', 'spacename', 'tiledrag', 'tiles', 'webwin', 'marks', 'kitsheet', 'sendsheet', 'kit', 'carriessheet', 'pairsheet', 'phoneface', 'phonecard', 'phonepics', 'phoneusage', 'phoneedit', 'phoneout', 'phonethread', 'phonelook', 'phonevoice', 'phone', 'phonesw', 'phonelive', 'phonepush', 'follow', 'filetext', 'filetile', 'sitetile', 'sides', 'askabout', 'list', 'fmface', 'newname', 'framecut', 'filesheet', 'pick', 'background', 'newproject', 'notice', 'tip', 'updates', 'limitbar', 'accounts', 'reportface', 'reportsheet', 'help', 'type', 'look', 'thememenu', 'favicon', 'client']
    .map((name) => [`/${name}.js`, [`${name}.js`, JS]])),
  // KaTeX, kept in the repo so formulas work with no network (public/vendor/KATEX-LICENSE).
  '/vendor/katex.min.js': [path.join('vendor', 'katex.min.js'), JS],
  '/editor.html': ['editor.html', 'text/html; charset=utf-8', 'no-store', EDITOR_CSP],
  '/editorframe.js': ['editorframe.js', JS],
  '/editorframe.css': ['editorframe.css', 'text/css; charset=utf-8'],
  // The page a phone opens from the QR code (lib/remote.js); on the desk it only says to scan.
  '/pair.html': ['pair.html', 'text/html; charset=utf-8'],
  '/pair.js': ['pair.js', JS],
  '/pair.css': ['pair.css', 'text/css; charset=utf-8'],
  // What a paired phone gets instead of the desk's page (public/phone.js).
  '/phone.html': ['phone.html', 'text/html; charset=utf-8'],
  '/phone.css': ['phone.css', 'text/css; charset=utf-8'],
};

function sendJson(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

/** Every file the page is made of, as paths under public/. */
const PAGE_FILES = Object.values(STATIC).map((entry) => entry[0]);
/** The addresses those files are served at. */
const PAGE_PATHS = Object.keys(STATIC);

/** @param {{stamp:string, file:(name:string)=>Buffer|null}} page what was read at the start; its stamp is written into the page itself */
function serveMonaco(res, pathname) {
  let asked;
  // A broken address (a lone %) is a page that is not there; it must never throw out of the request.
  try { asked = decodeURIComponent(pathname.slice('/vendor/monaco'.length)); } catch { sendJson(res, 404, { error: '沒有這一頁' }); return true; }
  const file = path.resolve(MONACO_DIR, `.${asked}`);
  const type = MONACO_TYPES[path.extname(file)];
  if (!type || !file.startsWith(`${MONACO_DIR}${path.sep}`)) { sendJson(res, 404, { error: '沒有這一頁' }); return true; }
  fs.readFile(file, (err, data) => {
    if (err) { sendJson(res, 404, { error: '沒有這一頁' }); return; }
    res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'public, max-age=604800', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': EDITOR_CSP });
    res.end(data);
  });
  return true;
}

/**
 * @param {string} [frameSrc] one more origin the page may frame (a configured LocalMonkey's, for a site tile);
 *   without it the page frames only itself
 */
function serveStatic(res, page, pathname, frameSrc = '') {
  if (pathname.startsWith('/vendor/monaco/')) return serveMonaco(res, pathname);
  const entry = STATIC[pathname];
  if (!entry) return false;
  const file = page.file(entry[0]);
  if (!file) { sendJson(res, 500, { error: '讀不到頁面檔案' }); return true; }
  // The desk's page and the phone's both say which front end they are, so an old one open anywhere loads itself again.
  const data = pathname === '/' || pathname === '/phone.html' ? String(file).replace(STAMP_META, `<meta name="flaude-stamp" content="${page.stamp.replace(/[^0-9a-f]/g, '')}">`) : file;
  res.writeHead(200, { 'Content-Type': entry[1], 'Cache-Control': entry[2] || 'no-store', 'X-Content-Type-Options': 'nosniff',
      // blob: is for the preview of a picture just pasted, and a picture in a file tile; nothing else on the page comes from outside it.
      'Content-Security-Policy': entry[3] || (frameSrc ? `${PAGE_CSP}; frame-src 'self' ${frameSrc}` : PAGE_CSP) });
  res.end(data);
  return true;
}

function readJson(req, maxBody = MAX_BODY) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBody) { reject(new Error('內容太大')); req.destroy(); return; }
      chunks.push(chunk);
    });
    req.on('error', reject);
    req.on('end', () => {
      let text = '';
      // Bytes that are not UTF-8 (a shell on another code page) would be kept as broken letters: they are turned away.
      try { text = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)); } catch { reject(new Error('文字不是 UTF-8 編碼，沒有收下')); return; }
      try {
        const body = JSON.parse(text || '{}');
        if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('not an object');
        resolve(body);
      } catch { reject(new Error('不是 JSON')); }
    });
  });
}

/**
 * This server drives a claude process that can run commands, so only the page it serves may call it:
 * the Host must be this machine (no DNS rebinding) and a browser Origin, when sent, must be the same host.
 * A browser leaves the Origin out of an <img>, a <script> or a frame, but it always says where a request comes
 * from in Sec-Fetch-Site: from another port of this machine (a local proxy serving some site, a dev server) that
 * is "same-site", from a localhost name "cross-site", and both are turned away, GET included. The page itself
 * says "same-origin", the address bar "none", and a program sends no such header at all.
 */
const FETCH_SITES = ['same-origin', 'none'];
// What a tunnel or a proxy adds to say who it forwarded for. This port is for this machine only: a tunnel pointed at
// it by mistake is refused even when it rewrites the Host. A phone comes in on its own port (lib/remote.js).
// ssh -L adds nothing (it pipes bytes), so it still works.
const FORWARDED = ['cf-connecting-ip', 'cf-ray', 'x-forwarded-for', 'forwarded', 'tailscale-user-login'];

/**
 * A link to Flaude clicked on another page (a chat, a note, a start page): the browser calls that cross-site, but
 * it is a person opening the page in a tab of its own. Only that is let through: a GET of the page itself, as the
 * tab's own document (never a frame, a fetch, an image or a script), which the page it came from cannot read.
 */
function isOpeningThePage(req) {
  return req.method === 'GET' && req.headers['sec-fetch-mode'] === 'navigate' && req.headers['sec-fetch-dest'] === 'document'
    && String(req.url || '').split('?')[0] === '/';
}

function isLocalRequest(req) {
  const host = String(req.headers.host || '');
  if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host)) return false;
  if (FORWARDED.some((name) => req.headers[name] !== undefined)) return false;
  const site = req.headers['sec-fetch-site'];
  if (site !== undefined && !FETCH_SITES.includes(site) && !isOpeningThePage(req)) return false;
  const origin = req.headers.origin;
  return !origin || origin === `http://${host}`;
}

/**
 * @param {object} body  @param {string[]} [models] the columns that exist; a quote may come from one of them
 * @returns {{ok:true, value:object}|{ok:false, error:string}}
 */
const MAX_FOR_ID = 60;
const SEND_KEY = /^[A-Za-z0-9_-]{8,48}$/;

function checkSend(body, models = []) {
  const text = typeof body.text === 'string' ? body.text.trim() : '';
  const quote = body.quote === undefined ? '' : body.quote;
  const source = body.source === undefined ? '' : body.source;
  // carry: the views of the other models (which model, and which of its answers) that go along; they may be all there is to say.
  const carry = body.carry;
  const chosen = (one) => one && typeof one === 'object' && models.includes(one.name) && typeof one.forId === 'string' && one.forId.length > 0 && one.forId.length <= MAX_FOR_ID;
  if (carry !== undefined && !(Array.isArray(carry) && carry.length > 0 && carry.every(chosen) && new Set(carry.map((one) => one.name)).size === carry.length)) return { ok: false, error: '帶法不對' };
  if (!text && carry === undefined) return { ok: false, error: '沒有內容' };
  if (text.length > MAX_TEXT) return { ok: false, error: '訊息太長' };
  if (typeof quote !== 'string' || quote.length > MAX_QUOTE) return { ok: false, error: '引用不對' };
  if (source !== '' && !models.includes(source)) return { ok: false, error: '來源不對' };
  // job: handed over whole (lib/job.js), from the 好，交給它做完 button.
  if (body.job !== undefined && typeof body.job !== 'boolean') return { ok: false, error: '交辦不對' };
  // key: the phone's own name for this sentence, so that one sent again is taken once (lib/conversation.js).
  if (body.key !== undefined && !(typeof body.key === 'string' && SEND_KEY.test(body.key))) return { ok: false, error: '這句的代號不對' };
  return { ok: true, value: { text, quote, source, ...(body.key ? { key: body.key } : {}), ...(carry ? { carry: carry.map((one) => ({ name: one.name, forId: one.forId })) } : {}), ...(body.job ? { job: true } : {}) } };
}

/** @returns {{ok:true, value:{act:string, index:number}}|{ok:false, error:string}} what the person does on a piece of work handed over */
function checkJobAct(body) {
  if (!['take', 'end', 'veto'].includes(body.act)) return { ok: false, error: '不知道要做什麼' };
  if (body.act === 'veto' && !(Number.isInteger(body.index) && body.index >= 0 && body.index < 1000)) return { ok: false, error: '找不到那個決定' };
  return { ok: true, value: { act: body.act, index: body.act === 'veto' ? body.index : -1 } };
}

/** @returns {{ok:true, value:string}|{ok:false, error:string}} */
function checkCwd(body) {
  if (typeof body.cwd !== 'string' || !body.cwd.trim() || body.cwd.length > 1000) return { ok: false, error: '沒有資料夾' };
  const typed = body.cwd.trim().replace(/^"|"$/g, '');
  const dir = path.resolve(typed === '~' || /^~[\\/]/.test(typed) ? path.join(os.homedir(), typed.slice(1)) : typed);
  try {
    if (!fs.statSync(dir).isDirectory()) return { ok: false, error: '那不是資料夾' };
  } catch { return { ok: false, error: '找不到這個資料夾' }; }
  return { ok: true, value: dir };
}

/** @returns {{ok:true, value:string}|{ok:false, error:string}} */
function checkSessionId(body) {
  return isUuid(body.id) ? { ok: true, value: body.id } : { ok: false, error: '對話代號不對' };
}

const isConvId = (value) => typeof value === 'string' && CONV_ID.test(value);
// A tile on the page: a conversation, or a file (lib/tidy.js FILE_ID).
const isTileId = (value) => isConvId(value) || (typeof value === 'string' && /^f-[0-9a-f]{12}$/.test(value));

/** One of Flaude's conversations, or a Claude Code session by its uuid. `key` is where the body carries it. */
function checkTarget(body, key = 'id') {
  const value = body[key];
  return isConvId(value) || isUuid(value) ? { ok: true, value } : { ok: false, error: '對話代號不對' };
}

/** @returns {{ok:true, value:{id:string, cwd:string}}|{ok:false, error:string}} a chat of Flaude's and the folder to take it to */
function checkCarry(body) {
  if (!isConvId(body.id)) return { ok: false, error: '對話代號不對' };
  // Back to the work it came from, or from work to a chat: there is no folder to choose.
  if (body.back === true || body.cwd === undefined) return { ok: true, value: { id: body.id, cwd: '', back: body.back === true } };
  const dir = checkCwd(body);
  return dir.ok ? { ok: true, value: { id: body.id, cwd: dir.value, back: false } } : dir;
}

/** @returns {{ok:true, value:{id:string, name:string}}|{ok:false, error:string}} */
function checkName(body) {
  if (!isConvId(body.id)) return { ok: false, error: '對話代號不對' };
  if (typeof body.name !== 'string' || body.name.length > MAX_NAME) return { ok: false, error: '名字不對' };
  return { ok: true, value: { id: body.id, name: body.name.trim() } };
}

/** @returns {{ok:true, value:{tiles:string[], focus:string, full:boolean, visible:boolean}}|{ok:false, error:string}} */
const isSpaceNumber = (n) => Number.isInteger(n) && n >= 1 && n <= 9;

/** The page's layout of one workspace (space 0: the one being looked at). An empty workspace has no focus. */
function checkLayout(body) {
  const { tiles, focus } = body;
  const space = body.space === undefined ? 0 : body.space;
  const shaped = Array.isArray(tiles) && tiles.length <= MAX_TILES && tiles.every(isTileId) && (space === 0 || isSpaceNumber(space));
  if (!shaped || (tiles.length === 0 ? focus !== '' : !isTileId(focus))) return { ok: false, error: '版面不對' };
  return { ok: true, value: { space, tiles: tiles.slice(), focus, full: body.full === true, visible: body.visible === true } };
}

/** @returns {{ok:true, value:{n:number, layout?:string, cols?:number}}|{ok:false, error:string}} n 0 is the workspace being looked at */
function checkMode(body) {
  const n = body.n === undefined ? 0 : body.n;
  const { layout, cols } = body;
  const named = layout !== undefined || cols !== undefined;
  const fine = named && (n === 0 || isSpaceNumber(n)) && (layout === undefined || Spaces.isLayout(layout)) && (cols === undefined || Spaces.isCols(cols));
  if (!fine) return { ok: false, error: '排法不對' };
  return { ok: true, value: { n, ...(layout === undefined ? {} : { layout }), ...(cols === undefined ? {} : { cols }) } };
}

/** @returns {{ok:true, value:{n:number, layout:string, shares:object}}|{ok:false, error:string}} a workspace's tile sizes, whole */
function checkSizes(body) {
  const { n, layout, shares } = body;
  const fine = isSpaceNumber(n) && Spaces.isLayout(layout) && shares && typeof shares === 'object' && !Array.isArray(shares) && Object.keys(shares).length <= 64
    && Object.values(shares).every((value) => Number.isFinite(value));
  return fine ? { ok: true, value: { n, layout, shares: { ...shares } } } : { ok: false, error: '大小不對' };
}

/** @returns {{ok:true, value:number}|{ok:false, error:string}} a workspace number, 1 to 9 */
function checkSpace(body) {
  return isSpaceNumber(body.n) ? { ok: true, value: body.n } : { ok: false, error: '工作區是 1 到 9' };
}

module.exports = { sendJson, serveStatic, PAGE_FILES, PAGE_PATHS, readJson, isLocalRequest, checkSend, checkCwd, checkSessionId, checkTarget, checkName, checkLayout, checkSpace, checkMode, checkSizes, checkCarry, checkJobAct, isConvId, MAX_TEXT };
