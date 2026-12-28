/**
 * The subscription's limits on the phone, at the top of 更多: the 5-hour window and the week, each a line that fills
 * as it is used with a tick where the clock stands in that window (the desk's bar, public/limitbar.js, read the
 * same way), its figure, what is left and when it comes back. Under them, other models that are out, and how old
 * the figures are. They come with the snapshot and with every `limits` event, as on the desk.
 */
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.FlaudePhoneUsage = api;
})(typeof self !== 'undefined' ? self : this, function (root) {
  const Bar = (typeof module === 'object' && module.exports) ? require('./limitbar.js') : root.FlaudeLimitBar;
  const escapeText = (text) => String(text).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const STALE_MS = 10 * 60000;

  function ago(ms) {
    const minutes = Math.round(ms / 60000);
    if (minutes < 1) return '剛剛';
    if (minutes < 60) return `${minutes} 分鐘前`;
    const hours = Math.round(minutes / 60);
    return hours < 48 ? `${hours} 小時前` : `${Math.round(hours / 24)} 天前`;
  }

  /** What a window says under its line. */
  function saysOf(one, now) {
    if (!one.known) return 'Claude 答完一次就會知道';
    if (one.out) return `用完了${one.resetsAt ? `，${Bar.when(one.resetsAt, now)} 恢復（還有 ${Bar.countdown(one.resetsAt - now)}）` : ''}`;
    return `剩 ${100 - one.used}%${one.resetsAt ? ` · ${Bar.when(one.resetsAt, now)} 重算` : ''}${one.ahead ? ' · 用得比時間快' : ''}`;
  }

  /**
   * The whole block. Fills and ticks are data attributes, set as styles by Bar.place: the page allows no style in its markup.
   * @param {null|{windows:Array, account?:number, notes?:Array}} limits @param {Object<string,number>} rests @param {number} now
   */
  function usageHtml(limits, rests, now) {
    const lines = Bar.linesOf(limits, now);
    const account = limits && Number.isInteger(limits.account) && limits.account ? `<span class="uacct">帳號 ${limits.account}</span>` : '';
    const rows = lines.map((one) => `<div class="urow${one.level ? ` ${one.level}` : ''}${one.known ? '' : ' unknown'}">`
      + `<div class="uhead"><b>${escapeText(one.name)}</b><span class="upct">${one.known ? `${one.used}%` : '—'}</span></div>`
      + `<div class="ubar"><i data-fill="${one.fill.toFixed(3)}"></i>${one.tick >= 0 && !one.out ? `<s data-tick="${(one.tick * 100).toFixed(1)}"></s>` : ''}</div>`
      + `<div class="usub">${escapeText(saysOf(one, now))}</div></div>`).join('');
    const notes = ((limits && limits.notes) || []).map((one) => `<div class="unote">⚡ ${escapeText(one.note || one.label)}，還有 ${escapeText(one.daysLeft)} 天</div>`).join('');
    const others = Object.entries(rests || {}).filter(([, until]) => until > now)
      .map(([name, until]) => `<div class="unote out">${escapeText(name)} 額度用完，${escapeText(Bar.when(until, now))} 恢復</div>`).join('');
    const at = Math.max(0, ...lines.filter((one) => one.known).map((one) => one.at || 0));
    const age = at ? `<p class="uage${now - at > STALE_MS ? ' stale' : ''}">${escapeText(ago(now - at))}的數字 · 小刻度是時間走到哪</p>` : '';
    return `<div class="utitle"><span>用量</span>${account}</div>${rows}${notes}${others}${age}`;
  }

  /** @param {Document} doc @param {{now?:()=>number}} [deps] */
  function create(doc, { now = Date.now } = {}) {
    const el = doc.getElementById('usage');
    let limits = null;
    let rests = {};
    function draw() {
      if (!el || !Bar) return;
      el.innerHTML = usageHtml(limits, rests, now());
      Bar.place(el);
    }
    // The tick moves with the clock, a countdown with the minutes.
    setInterval(() => { if (!doc.hidden) draw(); }, 30000);
    draw();
    return {
      set(next, nextRests) { limits = next || null; if (nextRests) rests = nextRests; draw(); },
      setRests(next) { rests = next || {}; draw(); },
    };
  }

  return { create, usageHtml, saysOf };
});
