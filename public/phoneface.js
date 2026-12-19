/**
 * The phone page's sums, with no DOM (public/phone.js draws): what a row of the list says about its
 * conversation, how items change as they stream in, when a swipe is a swipe, how tall the line grows.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.FlaudePhoneFace = api;
})(typeof self !== 'undefined' ? self : this, function () {
  const TABS = ['list', 'thread', 'files', 'more'];
  const TAB_NAMES = { list: '清單', thread: '對話', files: '檔案', more: '更多' };
  // A swipe: this far across, and mostly across rather than down.
  const SWIPE_PX = 70;
  const SWIPE_SLOPE = 0.6;
  // A long press: held this long without moving more than this.
  const HOLD_MS = 480;
  const HOLD_SLOP = 10;
  // The line grows up to this many lines, then scrolls.
  const MAX_LINES = 6;

  /** What a row of the list says beside its name, in the order it matters to someone away from the desk. */
  function rowState(row) {
    if (!row) return { word: '', tone: '' };
    if (row.asking > 0 || row.waiting) return { word: '在等你回答', tone: 'ask' };
    if (row.outside) return { word: '在終端機', tone: 'dim' };
    if (row.mode && row.mode !== 'idle') return { word: '在做', tone: 'busy' };
    if (row.unreadAt > 0) return { word: '有新回覆', tone: 'new' };
    return { word: '', tone: '' };
  }

  /** A conversation running in a terminal right now: what is said goes into that terminal (lib/termsay.js). */
  const inTerminal = (row) => Boolean(row) && ((row.kind === 'session' && Boolean(row.live)) || Boolean(row.outside));
  /** Flaude's own conversations, and those running in a terminal; a session no terminal has open is read only. */
  // One a Claude app opened (row.app) is answered in that app: the page offers the way there instead.
  const canSay = (row) => Boolean(row) && !row.app && (row.kind !== 'session' || inTerminal(row));

  function when(at, now) {
    if (!at) return '';
    const minutes = Math.floor((now - at) / 60000);
    if (minutes < 1) return '剛剛';
    if (minutes < 60) return `${minutes} 分`;
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return `${hours} 小時`;
    return `${Math.floor(hours / 24)} 天`;
  }

  /** An item that came in: replaces the one with its id, or comes after the rest. */
  const withItem = (items, item) => (items.some((one) => one.id === item.id) ? items.map((one) => (one.id === item.id ? item : one)) : items.concat(item));
  const withDelta = (items, id, text) => items.map((one) => (one.id === id ? { ...one, text: `${one.text || ''}${text}` } : one));

  /** @returns {''|'back'|'forward'} what a finger's move from start to end was */
  function swipeOf(start, end) {
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    if (Math.abs(dx) < SWIPE_PX || Math.abs(dy) > Math.abs(dx) * SWIPE_SLOPE) return '';
    return dx > 0 ? 'back' : 'forward';
  }

  const movedTooFar = (start, now) => Math.hypot(now.x - start.x, now.y - start.y) > HOLD_SLOP;

  /** The line's height for what it holds: one line at least, MAX_LINES at most. */
  function lineHeightFor(contentPx, linePx, padPx) {
    const lines = Math.max(1, Math.min(MAX_LINES, Math.ceil((contentPx - padPx) / linePx)));
    return { px: lines * linePx + padPx, scrolls: contentPx - padPx > MAX_LINES * linePx };
  }

  /** The files there are to read from the phone: those open in tiles on the desk, by name. */
  function filesOf(files) {
    return Object.values(files || {}).filter((one) => one && typeof one.path === 'string')
      .map((one) => ({ path: one.path, name: one.path.split(/[\\/]/).pop() || one.path }))
      .filter((one, i, all) => all.findIndex((other) => other.path === one.path) === i);
  }

  /** A permission question on the phone: once, or not; "always" is the desk's to say. */
  function phoneChoices(ask) {
    if (!ask || ask.form === 'question') return [];
    return ask.form === 'plan' ? [{ choice: 'allow', says: '照這個做' }, { choice: 'deny', says: '還不行' }] : [{ choice: 'allow', says: '允許這一次' }, { choice: 'deny', says: '不允許' }];
  }

  /**
   * A short yes to a chat's question whether to take it to work (要, 好, 可以, ok, 帶去…): the phone carries the
   * chat's conclusion there by itself instead of sending the word to the chat. Anything longer is said to the chat.
   */
  const YES = /^(要|要啊|要喔|好|好啊|好的|好喔|可以|可|行|ok|okay|yes|y|go|嗯|對|帶|帶去|帶過去|去|走|開|開吧|做|去做|開工)[\s!！。.~～]*$/i;
  const saysYes = (text) => YES.test(String(text || '').trim());

  return { saysYes, TABS, TAB_NAMES, HOLD_MS, MAX_LINES, rowState, canSay, inTerminal, when, withItem, withDelta, swipeOf, movedTooFar, lineHeightFor, filesOf, phoneChoices };
});
