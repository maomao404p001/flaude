/**
 * Flaude's own new versions on the page (lib/updater.js is the server's side). A quiet mark on the bar when
 * main has a newer one; pressing it, or Alt+R, updates now. After an update the next page says it once, and
 * the mark becomes 已更新: pressed, it opens a sheet of what changed. Also tells the server whether anything
 * is typed and not sent in this page, so it never restarts under his hands.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.FlaudeUpdates = api;
})(typeof self !== 'undefined' ? self : this, function () {
  const escapeText = (text) => String(text).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const AGAIN_MS = 6000;
  const TYPING_MS = 1500;

  /** "2026-12-15T10:00:00+08:00" → "12 月 15 日"; '' for anything else. */
  function dayOf(iso) {
    const at = new Date(iso);
    return Number.isNaN(at.getTime()) ? '' : `${at.getMonth() + 1} 月 ${at.getDate()} 日`;
  }

  /**
   * What the mark says and explains, from the server's view; null when there is nothing to show.
   * @param {null|{on:boolean, available?:boolean, applying?:boolean, canApply?:boolean, why?:string, news?:object, failed?:object, trouble?:string}} update
   * @param {boolean} arrived this page has an update to tell of
   */
  function markOf(update, arrived) {
    if (!update || !update.on) return arrived ? { text: '已更新', tip: '按一下看改了什麼', tone: '' } : null;
    if (update.applying) return { text: '更新中…', tip: '正在換新版，一下就回來', tone: '' };
    const failed = update.trouble || (update.failed && update.failed.why);
    if (failed) return { text: '更新沒成功', tip: `${failed}。按一下或 Alt+R 再試一次；Alt+Z 回報這個問題`, tone: 'bad' };
    if (update.available && update.canApply) return { text: '有新版', tip: 'Flaude 有新版。沒在做事、也沒有打到一半的字時，會自己換好重開；按一下或 Alt+R 現在就換', tone: '' };
    return arrived ? { text: '已更新', tip: '按一下看改了什麼', tone: '' } : null;
  }

  /** The one line after an update. */
  const newsLine = (news) => `已更新到 ${dayOf(news.date) || '最新'}的版本 · 按列上的「已更新」看改了什麼`;

  /** The sheet's list: what changed, newest first, as the commits say. */
  function sheetHtml(news) {
    const items = (news.subjects || []).map((one) => `<li>${escapeText(one)}</li>`).join('');
    return `<p class="dim">${escapeText(dayOf(news.date) ? `${dayOf(news.date)}的版本` : '最新的版本')}</p>`
      + (items ? `<ul>${items}</ul>` : '<p class="dim">這一次沒有記下改了什麼。</p>');
  }

  /**
   * @param {Document} doc
   * @param {{post:Function, notice:(text:string, how?:any)=>void, drafts:()=>Array<{text:string}>, onClose:()=>void}} deps
   */
  function create(doc, { post, notice, drafts, listDrafts = () => ({}), onClose }) {
    const $ = (id) => doc.getElementById(id);
    const mark = $('newer');
    const veil = $('updated');
    const pageId = Math.random().toString(36).slice(2, 12).padEnd(8, '0');
    let update = null;
    let news = null;
    let restarting = false;
    let askedAt = 0;
    let typing = null;
    let saidFailed = '';

    function draw() {
      const shown = markOf(update, Boolean(news));
      mark.hidden = !shown;
      if (!shown) return;
      mark.textContent = shown.text;
      mark.dataset.tipText = shown.tip;
      mark.classList.toggle('bad', shown.tone === 'bad');
    }

    /** What the server says, in the snapshot and in its 'update' events. */
    function set(next) {
      update = next || null;
      // The server may be a new one: what is typed is said to it again, once the page has put its lines back.
      typing = null;
      setTimeout(tellTyping, 0);
      if (update && update.restarting) { restarting = true; notice('正在換新版，一下就回來', 'stay'); }
      // An update that did not take is said once as trouble, so 回報這個 is beside it.
      const failed = update && (update.trouble || (update.failed && update.failed.why));
      if (failed && failed !== saidFailed) notice(`更新沒成功：${failed}`);
      saidFailed = failed || '';
      if (update && update.news && !news) {
        news = update.news;
        notice(newsLine(news), true);
        // Said once: the server forgets it, this page keeps the mark until it goes.
        post('/api/update/seen', {}).catch(() => undefined);
      }
      draw();
    }

    function openSheet() {
      $('updated-body').innerHTML = sheetHtml(news);
      veil.hidden = false;
      veil.querySelector('.sheet').focus();
    }
    function close() { if (veil.hidden) return; veil.hidden = true; onClose(); }

    /** The mark, Alt+R: what changed after an update, else update now (a second press does it under work too). */
    function press() {
      if (news && !(update && update.available)) { openSheet(); return; }
      const force = Date.now() - askedAt < AGAIN_MS;
      askedAt = Date.now();
      post('/api/update', { force }).then((said) => { if (said && said.already) notice('已經是最新版', true); },
        (err) => notice(err.message, true, { tip: update && update.why ? `不會自己更新的原因：${update.why}` : '' }));
    }

    // Whether anything stands typed in a line: said to the server only when it changes.
    function tellTyping() {
      const open = drafts();
      const now = open.some((one) => one.text.trim());
      // Which conversations hold something unsent, in a tile or in the list's line: 巡航 leaves those alone (lib/cruise.js).
      const listed = listDrafts();
      const convs = [...new Set(open.filter((one) => one.text.trim() || one.quote || one.pics > 0).map((one) => one.id)
        .concat(Object.keys(listed).filter((id) => String(listed[id] || '').trim())))].sort();
      const said = JSON.stringify([now, convs]);
      if (said === typing) return;
      typing = said;
      post('/api/typing', { page: pageId, typing: now, convs }).catch(() => { typing = null; });
    }
    setInterval(tellTyping, TYPING_MS);

    mark.addEventListener('click', press);
    veil.addEventListener('click', (event) => { if (event.target === veil) close(); });
    return { set, press, pageId, close, isOpen: () => !veil.hidden, restarting: () => restarting,
      wanted: () => Boolean(update && (update.available || update.trouble)) || Boolean(news),
      onKey: (event) => { if (veil.hidden || event.key !== 'Escape') return false; close(); return true; } };
  }

  return { create, markOf, newsLine, sheetHtml, dayOf };
});
