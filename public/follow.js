/**
 * Where a tile's thread stands while Claude writes. The thread does not chase the answer:
 *
 * - When he sends, his sentence goes to the top of the view and stays there ('pin'); the answer is
 *   written below it and runs past the bottom without the view moving. Room under the thread makes
 *   that possible while the answer is still short.
 * - While the end is out of sight a pill says so (`↓ 還在寫`, or `↓ 寫完了`); pressing it goes to
 *   the end and keeps up with it ('end'), as does scrolling down to the end himself.
 * - His own scroll (up, or reading on down) ends following ('free'): from then on nothing that is
 *   drawn, folded or loaded moves the row he is reading.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.FlaudeFollow = api;
})(typeof self !== 'undefined' ? self : this, function () {
  // How far below the top of the view his sentence stands.
  const MARGIN = 12;
  // Within this of the end counts as at the end.
  const NEAR = 8;

  /** @param {Array<{id:string, top:number, height:number}>} rows @returns {{id:string, offset:number}|null} */
  function anchorOf(rows, top) {
    const row = rows.find((one) => one.top + one.height > top);
    return row ? { id: row.id, offset: row.top - top } : null;
  }

  // Rows kept as stand-ins after the one being read, for when that one folds away.
  const STANDINS = 6;

  /**
   * The row he reads: the one across a line `line` px down the view (a third of it: the eye is rarely on the
   * row half cut off at the top), and the few after it, each with how far down the view it starts.
   */
  function anchorsOf(rows, top, line) {
    const at = rows.findIndex((one) => one.top + one.height > top + line);
    return at < 0 ? [] : rows.slice(at, at + STANDINS).map((one) => ({ id: one.id, offset: one.top - top }));
  }

  /** Where the view has to be for the anchored row (or the first stand-in still there) to stand where it stood; null when none is. */
  function topFor(anchor, rows) {
    const list = Array.isArray(anchor) ? anchor : [anchor];
    for (const one of list) {
      const row = one && rows.find((candidate) => candidate.id === one.id);
      if (row) return row.top - one.offset;
    }
    return null;
  }

  const roomFor = ({ view, sentenceTop, contentEnd }) => Math.max(0, Math.round(view - (contentEnd - sentenceTop) - MARGIN));

  /**
   * What is below the view, not counting the empty room: the pill's words, or '' when the end is in sight.
   * thinking: Claude has written nothing since his sentence, so there is nothing below to go to.
   */
  function pillOf({ busy, thinking = false, top, view, height, room }) {
    if (busy && thinking) return '';
    if (height - room - top - view <= NEAR) return '';
    return busy ? '↓ 還在寫' : '↓ 到最新';
  }

  /** A key that moves the thread up: he wants to read above, and following ends at once. */
  const upward = (event) => !event.altKey && !event.ctrlKey && !event.metaKey && ['PageUp', 'ArrowUp', 'Home'].includes(event.key);

  /** The view went up only because it cannot go as far as before (the view got taller, the thread shorter). */
  const isClamp = ({ top, was, view, height }) => top < was && Math.abs(top - (height - view)) <= 1;

  /** @returns {'end'|'free'} the mode after a scroll that was his, not the page's, whatever it was before */
  function modeAfterScroll(_mode, { top, view, height, room }) {
    if (room === 0 && height - top - view <= NEAR) return 'end';
    return 'free';
  }

  /**
   * @param {HTMLElement} scroller @param {HTMLElement} thread its rows are the children with a data-id
   * @param {{room:HTMLElement, pill:HTMLElement, busy:()=>boolean, thinking?:()=>boolean}} parts thinking: nothing written since his sentence
   */
  function create(scroller, thread, { room, pill, busy, thinking = () => false }) {
    let mode = 'end';
    let pinId = '';
    let waitingAfter = null;
    let anchor = null;
    let ours = -1;

    // Where a row is laid out, in the scroller's own coordinates: offsets, not the box on screen, so a row that is
    // still rising into place (a transform) is measured where it will stand.
    function layoutTop(node) {
      let top = 0;
      let at = node;
      while (at && at !== scroller) { top += at.offsetTop; at = at.offsetParent; }
      return top;
    }

    function rows() {
      // Older rows drawn later sit one level down, in the block they were loaded with (public/view.js).
      return [...thread.querySelectorAll(':scope > [data-id], :scope > :not([data-id]) > [data-id]')].map((node) => {
        return { id: node.dataset.id, top: layoutTop(node), height: node.offsetHeight, user: node.classList.contains('msg') && node.classList.contains('user') };
      }).filter((row) => row.height > 0);
    }

    const roomNow = () => room.offsetHeight;
    const shape = () => ({ top: scroller.scrollTop, view: scroller.clientHeight, height: scroller.scrollHeight, room: roomNow() });

    function setTop(top) {
      scroller.scrollTop = top;
      ours = scroller.scrollTop;
    }

    function drawPill() {
      const words = pillOf({ ...shape(), busy: busy(), thinking: thinking() });
      pill.hidden = !words;
      if (pill.textContent !== words) pill.textContent = words;
      // Drawn as a small round ↓ (style.css): its words go to the pointer and to a screen reader.
      const said = words.replace(/^↓\s*/, '');
      if (pill.title !== said) { pill.title = said; pill.setAttribute('aria-label', said); }
      pill.classList.toggle('writing', words === '↓ 還在寫');
    }

    /** A scroll the page did not make is his: it decides the mode before anything is drawn over it. */
    function noticeHim() {
      if (ours < 0 || Math.abs(scroller.scrollTop - ours) <= 1) return;
      if (!isClamp({ ...shape(), was: ours })) mode = modeAfterScroll(mode, shape());
      ours = scroller.scrollTop;
      anchor = anchorsOf(rows(), scroller.scrollTop, scroller.clientHeight / 3);
    }

    function pinNewSentence(all) {
      if (waitingAfter === null) return false;
      const users = all.filter((row) => row.user);
      const last = users[users.length - 1];
      if (!last || last.id === waitingAfter) return false;
      waitingAfter = null;
      pinId = last.id;
      mode = 'pin';
      return true;
    }

    /**
     * His sentence going up to the top: the view moves at once (so nothing measured is in between) and what is
     * in it slides the same distance, short and eased, on transform only; nothing with movement off.
     */
    function glide(by) {
      const col = scroller.querySelector('.col');
      const doc = scroller.ownerDocument;
      if (!col || !col.animate || Math.abs(by) < 2 || doc.documentElement.dataset.motion === 'off') return;
      const ms = parseFloat(getComputedStyle(doc.documentElement).getPropertyValue('--t-mid')) * 1000 || 320;
      const ease = getComputedStyle(doc.documentElement).getPropertyValue('--ease-out').trim() || 'ease-out';
      col.animate([{ transform: `translateY(${by}px)` }, { transform: 'none' }], { duration: ms, easing: ease });
    }

    /** After anything was drawn, folded, loaded or resized: put the view where the mode says. */
    function settle() {
      if (!scroller.clientHeight) return;
      noticeHim();
      let all = rows();
      const justSent = pinNewSentence(all);
      const before = scroller.scrollTop;
      const pinned = all.find((row) => row.id === pinId);
      const end = all.length ? Math.max(...all.map((row) => row.top + row.height)) : 0;
      const roomPx = pinned && mode !== 'end' ? roomFor({ view: scroller.clientHeight, sentenceTop: pinned.top, contentEnd: end }) : 0;
      if (roomNow() !== roomPx) { room.style.height = `${roomPx}px`; all = rows(); }
      if (mode === 'end') setTop(scroller.scrollHeight);
      else if (mode === 'pin' && pinned) { setTop(all.find((row) => row.id === pinId).top - MARGIN); if (justSent) glide(scroller.scrollTop - before); }
      else { const top = topFor(anchor, all); if (top !== null && Math.abs(top - scroller.scrollTop) > 0.5) setTop(top); }
      ours = scroller.scrollTop;
      anchor = anchorsOf(all, scroller.scrollTop, scroller.clientHeight / 3);
      drawPill();
    }

    /** He is sending: the sentence that comes after `lastUserId` goes to the top when it is drawn. */
    function sent(lastUserId) { waitingAfter = lastUserId || ''; }

    function leave() {
      if (mode === 'free') return;
      mode = 'free';
      anchor = anchorsOf(rows(), scroller.scrollTop, scroller.clientHeight / 3);
    }

    function toEnd() {
      mode = 'end';
      pinId = '';
      settle();
    }

    scroller.addEventListener('scroll', () => { noticeHim(); drawPill(); }, { passive: true });
    // A wheel turned up leaves the pin at once, before a frame of the answer can put the view back.
    scroller.addEventListener('wheel', (event) => { if (event.deltaY < 0) leave(); }, { passive: true });
    scroller.addEventListener('keydown', (event) => {
      if (upward(event)) leave();
      else if (event.key === 'End' && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) toEnd();
    });
    scroller.addEventListener('touchmove', leave, { passive: true });
    pill.addEventListener('click', toEnd);
    if (typeof ResizeObserver === 'function') {
      const watcher = new ResizeObserver(() => settle());
      watcher.observe(thread);
      watcher.observe(scroller);
    }

    return { settle, sent, toEnd, mode: () => mode };
  }

  return { create, anchorOf, anchorsOf, topFor, roomFor, pillOf, modeAfterScroll, isClamp, upward, MARGIN };
});
