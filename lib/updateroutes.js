/**
 * The page's side of updating itself: which open pages have something typed and not sent (each page says so
 * when that changes), whether now is a moment nobody would notice a restart, and the routes of the bar's mark.
 */
const { createUpdater } = require('./updater');

// A conversation's id (lib/store.js CONV_ID), said here so that updating itself needs no more files than it has.
const CONV = /^c-[0-9a-z]{1,24}$/;
const DRAFTS_MAX = 200;
const PAGE_ID = /^[a-z0-9]{6,32}$/;

/**
 * @param {object} deps
 * @param {object|null} deps.update what server.js said about updating, or null when it is off
 * @param {string} deps.dataDir  @param {Function} deps.emit
 * @param {()=>{convs:object[], resting:boolean}} deps.busy the count `flaude status` uses
 */
function createUpdateRoutes({ update, dataDir, emit, busy }) {
  let typing = new Map();
  // Which conversations hold something unsent, by page. A page that went away left its words in the browser, so its
  // list stands until a page says anew; before any page has said, nobody knows.
  let drafts = new Map();
  let left = null;
  const idle = () => {
    const now = busy();
    if (now.convs.length > 0) return { quiet: false, why: `有 ${now.convs.length} 個對話在做事` };
    if (now.resting) return { quiet: false, why: 'Flaude 正要重新啟動' };
    if ([...typing.values()].some(Boolean)) return { quiet: false, why: '有打到一半還沒送出的字' };
    return { quiet: true, why: '' };
  };
  const updater = update ? (update.make || createUpdater)({ ...update, dataDir, emit, idle }) : null;
  if (updater) updater.start();

  /** A page's events stream opened or closed: what it had typed goes with it. */
  const pageGone = (id) => {
    if (drafts.has(id)) { left = (left || []).concat(drafts.get(id)); drafts = new Map([...drafts].filter(([key]) => key !== id)); }
    if (typing.has(id)) { typing = new Map([...typing].filter(([key]) => key !== id)); }
  };

  /** @returns {null|Promise<{status:number, json:object}>|{status:number, json:object}} null when the request is not about this */
  function post(pathname, body) {
    if (pathname === '/api/typing') {
      if (!PAGE_ID.test(String(body.page))) return { status: 400, json: { error: '頁面代號不對' } };
      typing = new Map([...typing, [body.page, body.typing === true]]);
      drafts = new Map([...drafts, [body.page, (Array.isArray(body.convs) ? body.convs : []).filter((id) => CONV.test(String(id))).slice(0, DRAFTS_MAX)]]);
      left = null;
      return { status: 200, json: { ok: true } };
    }
    if (pathname === '/api/update') return updater ? updater.now(body) : { status: 409, json: { error: '自動更新關著（FLAUDE_NO_UPDATE）' } };
    if (pathname === '/api/update/seen') { if (updater) updater.seen(); return { status: 200, json: { ok: true } }; }
    return null;
  }

  /** Whether something stands typed for this conversation and not sent; as long as no page has said, it may. */
  const drafted = (id) => (drafts.size === 0 && !left) || [...drafts.values(), left || []].some((ids) => ids.includes(id));

  return { post, pageGone, idle, drafted, view: () => (updater ? { on: true, ...updater.view() } : { on: false }), close: () => { if (updater) updater.close(); } };
}

module.exports = { createUpdateRoutes, PAGE_ID };
