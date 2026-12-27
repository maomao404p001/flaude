/**
 * The 文章牆: every article the checks put on the technical blog, as a wall of cards, newest first (lib/articles.js).
 * Opened, the ones already seen are up at once and the ones new since pop in one by one with a chime while the count
 * at the top climbs; it keeps looking, so an article written while it is open pops in too. A card opens its article.
 * Esc shuts it; M turns the sound off and on (the same switch as the 全收 screen's).
 */
(function (root) {
  const { escapeHtml } = root.FlaudeMd;
  const POLL_MS = 8000;
  const POP_MS = 650;
  const DAY_MS = 24 * 3600 * 1000;
  const KEEP = { seen: 'flaude.wallSeen', mute: 'flaude.harvestMute' };
  const kept = (key) => { try { return localStorage.getItem(key) || ''; } catch { return ''; } };
  const keep = (key, value) => { try { localStorage.setItem(key, value); } catch { /* used now, not remembered */ } };

  /** How long ago, in a few words. */
  function agoOf(at, now) {
    const minutes = Math.max(0, Math.round((now - at) / 60000));
    if (minutes < 1) return '剛剛';
    if (minutes < 60) return `${minutes} 分鐘前`;
    const hours = Math.round(minutes / 60);
    return hours < 24 ? `${hours} 小時前` : `${Math.round(hours / 24)} 天前`;
  }

  /** One article as a card: its project, its title, what it says, and whether it is online yet. */
  function cardHtml(one, now) {
    const state = one.online ? '<span class="aw-on">線上</span>' : '<span class="aw-off">還沒推</span>';
    const kind = one.interactive ? '<span class="aw-k">能玩</span>' : '';
    return `<a class="aw-card" href="${escapeHtml(one.url)}" target="_blank" rel="noopener noreferrer" data-slug="${escapeHtml(one.slug)}">`
      + `<div class="aw-h">${one.project ? `<span class="aw-p">${escapeHtml(one.project)}</span>` : ''}${kind}${state}<span class="aw-t">${escapeHtml(agoOf(one.at, now))}</span></div>`
      + `<div class="aw-title">${escapeHtml(one.title)}</div>${one.desc ? `<div class="aw-d">${escapeHtml(one.desc)}</div>` : ''}</a>`;
  }

  /** The numbers at the top: today's articles, all of them, and how many projects wrote them. */
  function countsOf(list, now) {
    const today = list.filter((one) => now - one.at < DAY_MS).length;
    const projects = new Set(list.map((one) => one.project).filter(Boolean)).size;
    return { today, all: list.length, projects };
  }

  // A two-note chime for an article, rising a little with each in a row.
  function createChime() {
    let audio = null;
    let run = 0;
    return () => {
      try {
        audio = audio || new (root.AudioContext || root.webkitAudioContext)();
        const lift = Math.pow(2, Math.min(run, 12) / 12);
        run += 1;
        [659, 988].forEach((freq, i) => {
          const osc = audio.createOscillator();
          const vol = audio.createGain();
          osc.type = 'sine';
          osc.frequency.value = freq * lift;
          vol.gain.setValueAtTime(0.04, audio.currentTime + i * 0.09);
          vol.gain.exponentialRampToValueAtTime(0.0001, audio.currentTime + i * 0.09 + 0.4);
          osc.connect(vol).connect(audio.destination);
          osc.start(audio.currentTime + i * 0.09);
          osc.stop(audio.currentTime + i * 0.09 + 0.4);
        });
      } catch { /* no sound to be had */ }
    };
  }

  function create(doc, { get }) {
    let el = null;
    let poll = null;
    let pace = null;
    let shown = new Set();
    let waiting = [];
    let list = [];
    let mute = kept(KEEP.mute) === '1';
    const chime = createChime();
    const $ = (cls) => el.querySelector(`.${cls}`);

    function count(upTo) {
      const now = Date.now();
      const up = list.filter((one) => upTo.has(one.slug));
      const counts = countsOf(up, now);
      $('aw-today').textContent = String(counts.today);
      $('aw-all').textContent = String(counts.all);
      $('aw-proj').textContent = String(counts.projects);
    }

    function bump() {
      const box = $('aw-big');
      box.classList.remove('bump');
      void box.offsetWidth;
      box.classList.add('bump');
    }

    function put(one, fresh) {
      const grid = $('aw-grid');
      grid.insertAdjacentHTML('afterbegin', cardHtml(one, Date.now()));
      if (fresh) grid.firstElementChild.classList.add('in');
      shown = new Set([...shown, one.slug]);
    }

    function play() {
      pace = null;
      if (!el || !waiting.length) return;
      const [one, ...rest] = waiting;
      waiting = rest;
      put(one, true);
      count(shown);
      bump();
      if (!mute) chime();
      keep(KEEP.seen, String(Math.max(Number(kept(KEEP.seen)) || 0, one.at)));
      pace = setTimeout(play, Math.max(220, POP_MS - waiting.length * 40));
    }

    async function look(first) {
      if (!el) return;
      let got;
      try { got = await get('/api/checks/articles'); } catch { return; }
      if (!el || !Array.isArray(got.articles)) return;
      list = got.articles;
      $('aw-empty').hidden = list.length > 0;
      if (first) {
        const seenAt = Number(kept(KEEP.seen)) || 0;
        // Never opened here: all of it is up at once. Else what came since pops in, oldest first.
        const old = seenAt ? list.filter((one) => one.at <= seenAt) : list;
        old.slice().reverse().forEach((one) => put(one, false));
        if (!seenAt && list.length) keep(KEEP.seen, String(list[0].at));
        count(shown);
      }
      const fresh = list.filter((one) => !shown.has(one.slug) && !waiting.some((w) => w.slug === one.slug)).reverse();
      waiting = waiting.concat(fresh);
      // What changed of one already up (pushed since): its card says so.
      list.filter((one) => shown.has(one.slug)).forEach((one) => {
        const card = el.querySelector(`.aw-card[data-slug="${one.slug}"]`);
        if (card && one.online && card.querySelector('.aw-off')) card.outerHTML = cardHtml(one, Date.now());
      });
      if (waiting.length && !pace) pace = setTimeout(play, first ? 500 : 0);
    }

    function onKey(event) {
      if (!el) return;
      if (event.key === 'Escape') { event.preventDefault(); event.stopImmediatePropagation(); close(); return; }
      if ((event.key === 'm' || event.key === 'M') && !event.ctrlKey && !event.altKey && !event.metaKey) {
        event.preventDefault();
        event.stopImmediatePropagation();
        mute = !mute;
        keep(KEEP.mute, mute ? '1' : '0');
        $('aw-snd').textContent = mute ? '聲音關（M）' : '聲音開（M）';
      }
    }

    function open() {
      if (el) { look(false); return; }
      el = doc.createElement('div');
      el.className = 'aw';
      el.innerHTML = '<div class="aw-box"><div class="aw-top">'
        + '<div class="aw-big"><b class="aw-today">0</b><span>篇今天寫的</span></div>'
        + '<div class="aw-small"><b class="aw-all">0</b><span>篇這個月</span></div>'
        + '<div class="aw-small"><b class="aw-proj">0</b><span>個專案寫了</span></div>'
        + '<div class="aw-side">文章牆<br><small>點一張就打開那篇</small></div></div>'
        + '<div class="aw-empty" hidden>還沒有文章。按「寫文章」，每個專案寫一篇。</div><div class="aw-grid"></div>'
        + `<div class="aw-foot"><span>Esc 收起來</span><span class="aw-snd">${mute ? '聲音關（M）' : '聲音開（M）'}</span></div></div>`;
      doc.body.appendChild(el);
      doc.addEventListener('keydown', onKey, true);
      shown = new Set();
      waiting = [];
      look(true);
      poll = setInterval(() => look(false), POLL_MS);
    }

    function close() {
      if (!el) return;
      clearInterval(poll);
      clearTimeout(pace);
      pace = null;
      if (waiting.length) keep(KEEP.seen, String(Math.max(Number(kept(KEEP.seen)) || 0, ...waiting.map((one) => one.at))));
      waiting = [];
      doc.removeEventListener('keydown', onKey, true);
      el.remove();
      el = null;
    }

    return { open, close, isOpen: () => Boolean(el) };
  }

  const api = { create, cardHtml, countsOf, agoOf };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.FlaudeArticleWall = api;
})(typeof self !== 'undefined' ? self : globalThis);
