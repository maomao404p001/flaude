/**
 * When a tab loads itself again. The server says which page it is serving now (a stamp); a tab that was
 * loaded with another one is behind and would draw new things with old code. It catches up by itself,
 * but never under the person's hands: not while a key was just pressed (a pause of a second and a half is
 * enough), an input method is open, a pasted picture is waiting, or a sheet is up. Until it has, the bar says so. What is typed is carried across. Runs in the page and in tests.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.FlaudeReload = api;
})(typeof self !== 'undefined' ? self : this, function () {
  // A pause this long without a key is enough: what is typed, and where the tiles stand, go across.
  const QUIET_MS = 1500;
  const DRAFT_MAX = 200000;

  /** Whether this tab runs another page than the server serves now. It says so in the bar for as long as it does. */
  const isBehind = (loaded, current) => Boolean(loaded && current && loaded !== current);

  /**
   * @param {{loaded:string, current:string, reloadedFor:string, pics:number, composing:boolean, sheetOpen:boolean, idleMs:number, asked?:boolean}} now
   *   loaded: the stamp this tab came with; current: the server's; reloadedFor: the stamp this tab last
   *   reloaded for (so a page that cannot catch up does not reload for ever); idleMs: since the last key
   */
  function shouldReload(now) {
    if (!isBehind(now.loaded, now.current) || now.composing) return false;
    // Asked for by the person (the bar's item, Alt+R): at once.
    if (now.asked) return true;
    if (now.reloadedFor === now.current) return false;
    if (now.pics > 0 || now.sheetOpen) return false;
    return now.idleMs >= QUIET_MS;
  }

  const cleanQuote = (quote) => (quote && typeof quote === 'object' && typeof quote.text === 'string'
    ? { text: quote.text, source: typeof quote.source === 'string' ? quote.source : '' } : null);

  /** @param {Array<{id:string, text:string, quote:object|null}>} drafts every tile's line  @returns {string} '' when nothing is typed anywhere */
  function packDrafts(drafts) {
    const kept = drafts.filter((draft) => draft.text.trim() || draft.quote)
      .map((draft) => ({ id: draft.id, text: draft.text, quote: cleanQuote(draft.quote) }));
    return kept.length ? JSON.stringify(kept) : '';
  }

  /** What packDrafts wrote, read back; anything that is not that is dropped. */
  function readDrafts(packed) {
    let list = [];
    try { list = JSON.parse(packed || '[]'); } catch { return []; }
    if (!Array.isArray(list)) return [];
    return list.filter((draft) => draft && typeof draft.id === 'string' && typeof draft.text === 'string' && draft.text.length <= DRAFT_MAX)
      .map((draft) => ({ id: draft.id, text: draft.text, quote: cleanQuote(draft.quote) }));
  }

  const HELD_MAX = 20;
  const isHeld = (one) => one && typeof one.key === 'string' && typeof one.id === 'string' && typeof one.text === 'string' && one.text.length <= DRAFT_MAX;

  /**
   * Sentences on their way to the server, as kept in the browser's storage: remembered from Enter until the
   * server answers, so a page that goes away in between does not take one along.
   * @returns {Array<{key:string, id:string, text:string, at:number}>}
   */
  function readHeld(packed) {
    let list = [];
    try { list = JSON.parse(packed || '[]'); } catch { return []; }
    return Array.isArray(list) ? list.filter(isHeld).map((one) => ({ key: one.key, id: one.id, text: one.text, at: Number(one.at) || 0 })) : [];
  }

  /** @returns {string} the storage with one more sentence on its way */
  const holdSentence = (packed, entry) => JSON.stringify(readHeld(packed).filter((one) => one.key !== entry.key).concat(entry).slice(-HELD_MAX));

  /** @returns {string} the storage without it: the server has answered, whatever it said */
  function dropSentence(packed, key) {
    const left = readHeld(packed).filter((one) => one.key !== key);
    return left.length ? JSON.stringify(left) : '';
  }

  const SAID_SHOWN = 100;
  const flat = (text) => String(text || '').replace(/\s+/g, ' ').trim();

  /**
   * Did the server get it after all? `said` is the conversation's last sentence as the list shows it: all of
   * a short one, the beginning of a long one. In doubt it has not arrived: offered twice is better than lost.
   */
  function arrived(entry, said) {
    const typed = flat(entry.text);
    const shown = flat(said).replace(/…$/, '');
    if (!typed || !shown) return false;
    return typed === shown || (shown.length >= SAID_SHOWN && typed.startsWith(shown));
  }

  /** Which line a sentence on its way belongs back in: the conversation it was said to, or the list's new one. */
  const heldTarget = (url, body) => (/^\/api\/(send|takeover)$/.test(url) ? String(body.conv || body.id || 'draft') : 'draft');

  /**
   * Where each sentence a page left behind goes: a tile's line, or the list's line for that row. One that is
   * already typed over is put above what is there; none is dropped.
   * @param {Array<{id:string, text:string}>} left  @param {Array<{id:string, text:string, quote:object|null}>} tileDrafts every open tile's line
   * @param {Object<string,string>} listDrafts  @param {Object<string,string>} saidBy conversation → its last sentence as shown
   * @returns {{tiles:Array, list:Object<string,string>, count:number}} the tile lines and list lines to set
   */
  function putBack(left, tileDrafts, listDrafts, saidBy) {
    const back = left.filter((one) => !arrived(one, saidBy[one.id]));
    const above = (text, under) => (under ? `${text}\n${under}` : text);
    const tiles = back.map((one) => ({ one, tile: tileDrafts.find((draft) => draft.id === one.id) })).filter(({ tile }) => tile)
      .map(({ one, tile }) => ({ id: one.id, text: above(one.text, tile.text), quote: tile.quote || null }));
    const list = Object.fromEntries(back.filter((one) => !tileDrafts.some((draft) => draft.id === one.id))
      .map((one) => [one.id, above(one.text, listDrafts[one.id] || '')]));
    return { tiles, list, count: back.length };
  }

  // A restart takes a second or two: away for less than this is not worth a word.
  const AWAY_MS = 6000;

  /**
   * What the page says while the server is away. A restart it was told of is a quiet word; trouble is said once,
   * and only when the server has stayed away, however often the stream tries again meanwhile.
   * @param {{quiet:()=>void, trouble:()=>void, later?:Function, cancel?:Function}} deps
   */
  function createAway({ quiet, trouble, later = (fn, ms) => setTimeout(fn, ms), cancel = (timer) => clearTimeout(timer) }) {
    let timer = null;
    let gone = false;
    const lost = () => {
      if (gone) return;
      gone = true;
      timer = later(trouble, AWAY_MS);
    };
    const back = () => {
      if (timer !== null) cancel(timer);
      timer = null;
      gone = false;
    };
    return { resting: quiet, lost, back };
  }

  return { createAway, AWAY_MS, shouldReload, isBehind, packDrafts, readDrafts, readHeld, holdSentence, dropSentence, arrived, heldTarget, putBack, QUIET_MS };
});
