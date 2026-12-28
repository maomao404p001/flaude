/**
 * The subscription's limits on the bar as two thin lines, one above the other: the 5-hour window on top, the
 * week below. Each fills from the left as it is used, as the baggage gauge does, and carries a small tick where
 * the clock stands in that window: fill behind the tick is fine, fill ahead of it is spending faster than the
 * window comes back, and tints the line. Figures, what is left and the reset times are in the line that shows on
 * hover or focus, and in a small sheet on click, with the other models' "out until". Known nothing yet: the two
 * lines are there, empty, so the bar does not move when the first turn reports.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.FlaudeLimitBar = api;
})(typeof self !== 'undefined' ? self : this, function () {
  const escapeText = (text) => String(text).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const HOUR = 3600000;
  const WINDOWS = [
    { key: 'five_hour', label: '5h', name: '5 小時', span: 5 * HOUR },
    { key: 'seven_day', label: '週', name: '本週', span: 7 * 24 * HOUR },
  ];
  // The same thresholds the bar used for the figures; ahead of the clock by more than this tints the line.
  const YELLOW = 75;
  const RED = 90;
  const AHEAD = 0.05;
  const STALE_MS = 10 * 60000;
  const DAYS = ['週日', '週一', '週二', '週三', '週四', '週五', '週六'];
  const two = (n) => String(n).padStart(2, '0');
  const clamp = (n) => Math.min(1, Math.max(0, n));

  /** 19:40 today, 週五 18:00 within the week, 12/24 18:00 after that: in this machine's own time. */
  function when(at, now) {
    const d = new Date(at);
    const hm = `${two(d.getHours())}:${two(d.getMinutes())}`;
    if (d.toDateString() === new Date(now).toDateString()) return hm;
    return at - now < 6 * 24 * HOUR ? `${DAYS[d.getDay()]} ${hm}` : `${d.getMonth() + 1}/${d.getDate()} ${hm}`;
  }

  /** 1:23 (hours and minutes) or 12 分 for what is left until a reset. */
  function countdown(ms) {
    const minutes = Math.max(0, Math.ceil(ms / 60000));
    return minutes < 60 ? `${minutes} 分` : `${Math.floor(minutes / 60)}:${two(minutes % 60)}`;
  }

  function ago(ms) {
    const minutes = Math.round(ms / 60000);
    if (minutes < 60) return `${Math.max(1, minutes)} 分鐘前`;
    const hours = Math.round(minutes / 60);
    return hours < 48 ? `${hours} 小時前` : `${Math.round(hours / 24)} 天前`;
  }

  /**
   * One line per window, known or not.
   * @param {null|{windows:Array<{name:string, used:number, resetsAt:number, at?:number, out?:boolean}>}} limits  @param {number} now
   */
  function linesOf(limits, now) {
    const windows = limits && Array.isArray(limits.windows) ? limits.windows : [];
    return WINDOWS.map((spec) => {
      const found = windows.find((one) => one.name === spec.key && (!one.resetsAt || one.resetsAt > now));
      if (!found) return { ...spec, known: false, fill: 0, tick: -1, level: '' };
      const out = Boolean(found.out) || found.used >= 100;
      const fill = out ? 1 : clamp(found.used / 100);
      const tick = found.resetsAt ? clamp(1 - (found.resetsAt - now) / spec.span) : -1;
      const ahead = tick >= 0 && fill > tick + AHEAD;
      const level = out ? 'out' : found.used >= RED ? 'red' : found.used >= YELLOW ? 'yellow' : ahead ? 'ahead' : '';
      return { ...spec, known: true, used: found.used, resetsAt: found.resetsAt || 0, at: found.at || 0, out, fill, tick, ahead, level };
    });
  }

  /** The newest moment a known line was said, or 0. */
  const saidAt = (lines) => Math.max(0, ...lines.filter((one) => one.known).map((one) => one.at || 0));

  /** The one line on hover or focus. */
  function tipOf(lines, now) {
    if (!lines.some((one) => one.known)) return '訂閱額度：還不知道。Claude Code 答完一個回合就會說。上面一條是 5 小時，下面一條是本週';
    const parts = lines.filter((one) => one.known).map((one) => {
      if (one.out) return `${one.name}的額度用完了${one.resetsAt ? `，${when(one.resetsAt, now)} 恢復（還有 ${countdown(one.resetsAt - now)}）` : ''}`;
      const reset = one.resetsAt ? `，${when(one.resetsAt, now)} 重算` : '';
      return `${one.name}用了 ${one.used}%，剩 ${100 - one.used}%${reset}${one.ahead ? '，用得比時間走得快' : ''}`;
    });
    const at = saidAt(lines);
    const age = at && now - at > STALE_MS ? `（${ago(now - at)}的數字）` : '';
    return `訂閱額度：${parts.join('；')}${age}。線是用掉的，小刻度是時間走到哪`;
  }

  /**
   * The two lines; a countdown after them while a window is spent. Where each fills to and where its tick stands
   * are data attributes, set as styles by place(): the page's policy allows no style written into its HTML.
   */
  // What the person keeps in mind about the subscription (lib/limits.js notesOf): a badge on the bar, and a line in its tip and sheet.
  const noteBadge = (notes) => (notes || []).map((one) => `<span class="lnote" title="${escapeText(one.note)}">⚡${escapeText(one.label)} 剩 ${one.daysLeft} 天</span>`).join('');
  const noteWords = (notes) => (notes || []).map((one) => `${one.note || one.label}，還有 ${one.daysLeft} 天`).join('；');

  function blockHtml(lines, now, notes) {
    const rows = lines.map((one) => `<span class="lim${one.level ? ` ${one.level}` : ''}${one.known ? '' : ' unknown'}"><b>${escapeText(one.label)}</b>`
      + `<span class="lw"><span class="gauge"><i data-fill="${one.fill.toFixed(3)}"></i></span>`
      + (one.tick >= 0 && !one.out ? `<s data-tick="${(one.tick * 100).toFixed(1)}"></s>` : '') + '</span></span>').join('');
    const out = lines.filter((one) => one.out && one.resetsAt).sort((a, b) => a.resetsAt - b.resetsAt)[0];
    return `${noteBadge(notes)}<span class="lims">${rows}</span>${out ? `<span class="cd">${escapeText(countdown(out.resetsAt - now))}</span>` : ''}`;
  }

  /** The sheet: each window in figures, and the other models that are out until when. */
  function sheetHtml(lines, rests, now, notes) {
    const rows = lines.map((one) => {
      const said = !one.known ? '還不知道' : one.out ? `用完了${one.resetsAt ? `，${when(one.resetsAt, now)} 恢復（還有 ${countdown(one.resetsAt - now)}）` : ''}`
        : `用了 ${one.used}%，剩 ${100 - one.used}%${one.resetsAt ? `，${when(one.resetsAt, now)} 重算` : ''}`;
      return `<div class="lrow${one.level ? ` ${one.level}` : ''}"><span class="ln">${escapeText(one.name)}</span><span>${escapeText(said)}</span></div>`;
    }).join('');
    const others = Object.entries(rests || {}).filter(([, until]) => until > now)
      .map(([name, until]) => `<div class="lrow out"><span class="ln">${escapeText(name)}</span><span>額度用完，${escapeText(when(until, now))} 恢復（還有 ${escapeText(countdown(until - now))}）</span></div>`).join('');
    const at = saidAt(lines);
    const age = at ? `<p class="dim">Claude Code ${escapeText(now - at > STALE_MS ? ago(now - at) : '剛剛')}說的。線往右填是用掉的，小刻度是這個時段走到哪；線跑在刻度前面，就是用得比額度回來得快。</p>` : '';
    const kept = (notes || []).length ? `<div class="lrow note"><span class="ln">記得</span><span>${escapeText(noteWords(notes))}</span></div>` : '';
    return kept + rows + others + age;
  }

  /** The fills and ticks blockHtml marked, put where they belong. */
  function place(el) {
    el.querySelectorAll('[data-fill]').forEach((one) => { one.style.transform = `scaleX(${one.dataset.fill})`; });
    el.querySelectorAll('[data-tick]').forEach((one) => { one.style.left = `${one.dataset.tick}%`; });
  }

  /**
   * @param {Document} doc
   * @param {{onClose:()=>void, onOpen?:()=>void, now?:()=>number}} deps
   */
  function create(doc, { onClose, onOpen = () => {}, now = Date.now }) {
    const el = doc.getElementById('limits');
    const veil = doc.getElementById('limits-sheet');
    let limits = null;
    let rests = {};

    function draw() {
      const lines = linesOf(limits, now());
      const notes = (limits && limits.notes) || [];
      // Which account this is, when there is more than one (public/accounts.js).
      const account = Number.isInteger(limits && limits.account) ? limits.account : 0;
      el.innerHTML = (account ? `<span class="acct">${account}</span>` : '') + blockHtml(lines, now(), notes);
      place(el);
      el.dataset.tipText = (account ? `現在用帳號 ${account}。` : '') + (notes.length ? `記得：${noteWords(notes)}。` : '') + tipOf(lines, now());
      const at = saidAt(lines);
      el.classList.toggle('stale', Boolean(at) && now() - at > STALE_MS);
      if (!veil.hidden) veil.querySelector('#limits-body').innerHTML = sheetHtml(lines, rests, now(), notes);
    }

    function open() {
      veil.querySelector('#limits-body').innerHTML = sheetHtml(linesOf(limits, now()), rests, now(), (limits && limits.notes) || []);
      veil.hidden = false;
      onOpen();
      veil.querySelector('.sheet').focus();
    }
    function close() { if (veil.hidden) return; veil.hidden = true; onClose(); }

    el.addEventListener('click', open);
    el.addEventListener('keydown', (event) => { if (event.key === 'Enter') { event.preventDefault(); open(); } });
    veil.addEventListener('click', (event) => { if (event.target === veil) close(); });
    // The tick moves with the clock, a countdown with the minutes.
    setInterval(draw, 30000);
    draw();
    return {
      set(next, nextRests) { limits = next || null; if (nextRests) rests = nextRests; draw(); },
      setRests(next) { rests = next || {}; draw(); },
      isOpen: () => !veil.hidden,
      onKey: (event) => { if (veil.hidden || event.key !== 'Escape') return false; close(); return true; },
    };
  }

  return { create, linesOf, tipOf, blockHtml, place, sheetHtml, countdown, when };
});
