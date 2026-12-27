/**
 * The 全收 screen: what 全收 does, played out as it happens. Each report taken, each commit sent and each project pushed
 * is a line that comes in from below, one after another; the numbers at the top count up with them, and each project
 * pushed links to its changes on GitHub. Lines from while the screen was shut are played fast on opening; the rest as
 * they come (lib/harvest.js feed). Esc shuts it, 全收 stays on; M turns the sound off and on.
 */
(function (root) {
  const { escapeHtml } = root.FlaudeMd;
  const POLL_MS = 1000;
  // One line this often; faster the more there are waiting, so a burst still plays as a burst.
  const PACE_MS = 110;
  const PACE_MIN_MS = 18;
  const CARD_MS = 1400;
  // Lines shown at once; the oldest go.
  const SHOWN_MAX = 400;
  // Lines already seen are put up at once on opening, this many of the last.
  const BACKLOG = 160;
  const KEEP = { seen: 'flaude.harvestSeen', mute: 'flaude.harvestMute' };
  const kept = (key) => { try { return localStorage.getItem(key) || ''; } catch { return ''; } };
  const keep = (key, value) => { try { localStorage.setItem(key, value); } catch { /* used now, not remembered */ } };

  const MARK = { start: '▶', stop: '■', take: '收', push: '↑', commit: '+', done: '✓', branch: '⑂', fail: '✗', noop: '·' };

  const owes = (card) => Boolean(root.FlaudeCheckFace && root.FlaudeCheckFace.owesTodo(card));

  /** A report taken, as its card in plain words: what changed, what anyone notices, what is the person's to do. */
  function cardHtml(line) {
    const card = line.card || {};
    const row = (word, text, cls) => (text ? `<div class="hv-cr${cls}"><i>${word}</i><span>${escapeHtml(text)}</span></div>` : '');
    return `<div class="hv-card"><div class="hv-ch"><span class="hv-n">${escapeHtml(line.name || '')}</span>${escapeHtml(line.text || '')}</div>`
      + row('改了什麼', card.what, '') + row('感覺得到', card.feel, '') + row('要你做', card.todo, owes(card) ? ' todo' : '') + '</div>';
  }

  /** What the cards asked the person to do by hand, each with a button to say it is done. */
  function todosHtml(todos) {
    if (!todos || !todos.length) return '';
    return `<div class="hv-todos"><b>要你做 ${todos.length} 件</b>${todos.map((one) => `<div class="hv-td"><span class="hv-n">${escapeHtml(one.name)}</span>`
      + `<span class="hv-t">${escapeHtml(one.todo)}</span><button type="button" data-todo="${Number(one.n)}">做好了</button></div>`).join('')}</div>`;
  }

  /** One line of the feed as markup. */
  function lineHtml(line) {
    if (line.kind === 'card') return cardHtml(line);
    const name = line.name ? `<span class="hv-n">${escapeHtml(line.name)}</span>` : '';
    const sha = line.sha ? `<span class="hv-s">${escapeHtml(line.sha)}</span>` : '';
    const link = line.url ? ` <a class="hv-u" href="${escapeHtml(line.url)}" target="_blank" rel="noopener noreferrer">看改了什麼 ↗</a>` : '';
    return `<div class="hv-l k-${escapeHtml(line.kind)}"><span class="hv-m">${MARK[line.kind] || '·'}</span>${name}${sha}<span class="hv-t">${escapeHtml(line.text || '')}</span>${link}</div>`;
  }

  /** The projects of this 全收, each a chip with where it stands. */
  function lanesHtml(items) {
    const word = { queued: '排隊', run: '推送中', ok: '推好', branch: '上分支', fail: '失敗', skip: '等一下' };
    // One waiting on the person's answer stands out: it goes nowhere until they answer.
    return (items || []).map((one) => `<span class="hv-c s-${escapeHtml(one.state === 'skip' && /等你/.test(one.note || '') ? 'ask' : one.state)}" title="${escapeHtml(one.note || '')}">`
      + `<b>${escapeHtml(one.name)}</b>${escapeHtml(one.state === 'skip' && one.note ? one.note : word[one.state] || '')}${one.commits ? ` · ${one.commits}` : ''}</span>`).join('');
  }

  // A short note, rising with each commit in a row; a chord for a project pushed. Quiet, and off with M.
  function createSound() {
    let audio = null;
    let run = 0;
    const tone = (freq, at, long, gain) => {
      const osc = audio.createOscillator();
      const vol = audio.createGain();
      osc.type = 'triangle';
      osc.frequency.value = freq;
      vol.gain.setValueAtTime(gain, audio.currentTime + at);
      vol.gain.exponentialRampToValueAtTime(0.0001, audio.currentTime + at + long);
      osc.connect(vol).connect(audio.destination);
      osc.start(audio.currentTime + at);
      osc.stop(audio.currentTime + at + long);
    };
    return (kind) => {
      if (kind !== 'commit' && kind !== 'done' && kind !== 'card') { run = 0; return; }
      try {
        audio = audio || new (root.AudioContext || root.webkitAudioContext)();
        if (kind === 'commit') { tone(520 * Math.pow(2, Math.min(run, 24) / 24), 0, 0.09, 0.025); run += 1; return; }
        if (kind === 'card') { [392, 523].forEach((freq, i) => tone(freq, i * 0.08, 0.22, 0.03)); return; }
        run = 0;
        [523, 659, 784].forEach((freq, i) => tone(freq, i * 0.06, 0.32, 0.035));
      } catch { /* no sound to be had */ }
    };
  }

  function create(doc, { get, post }) {
    let el = null;
    let poll = null;
    let pace = null;
    let waiting = [];
    let seen = Number(kept(KEEP.seen)) || 0;
    let mute = kept(KEEP.mute) === '1';
    let counted = { projects: 0, commits: 0 };
    let last = null;
    const sound = createSound();
    const $ = (cls) => el.querySelector(`.${cls}`);

    function put(line, fresh) {
      const feed = $('hv-f');
      feed.insertAdjacentHTML('beforeend', lineHtml(line));
      const added = feed.lastElementChild;
      if (fresh) added.classList.add('in');
      while (feed.children.length > SHOWN_MAX) feed.firstElementChild.remove();
      feed.scrollTop = feed.scrollHeight;
    }

    function count(line) {
      if (line.kind === 'commit') counted = { ...counted, commits: counted.commits + 1 };
      if (line.kind === 'done' || line.kind === 'branch') counted = { ...counted, projects: counted.projects + 1 };
      $('hv-pc').textContent = String(counted.projects);
      $('hv-cc').textContent = String(counted.commits);
      if (line.kind === 'commit' || line.kind === 'done') {
        const box = $(line.kind === 'commit' ? 'hv-cb' : 'hv-pb');
        box.classList.remove('bump');
        void box.offsetWidth;
        box.classList.add('bump');
      }
    }

    function play() {
      pace = null;
      if (!el || !waiting.length) return;
      const [line, ...rest] = waiting;
      waiting = rest;
      put(line, true);
      count(line);
      if (!mute) sound(line.kind);
      seen = Math.max(seen, line.n);
      keep(KEEP.seen, String(seen));
      // A card stays a moment to be read before what follows comes.
      pace = setTimeout(play, line.kind === 'card' ? CARD_MS : Math.max(PACE_MIN_MS, PACE_MS - waiting.length * 6));
    }

    function head(st) {
      const going = (st.items || []).filter((one) => one.state === 'run').length;
      const queued = (st.items || []).filter((one) => one.state === 'queued').length;
      const word = !st.watch ? '全收關著' : going ? `推送中 ${going} 個${queued ? `，排隊 ${queued}` : ''}` : '開著，等健檢做完、審過就推';
      $('hv-w').textContent = word;
      $('hv-w').classList.toggle('on', Boolean(st.watch));
      $('hv-x').textContent = st.watch ? '關掉全收' : '';
      $('hv-x').hidden = !st.watch;
      $('hv-lanes').innerHTML = lanesHtml(st.items);
      $('hv-todo').innerHTML = todosHtml(st.todos);
    }

    async function look() {
      if (!el) return;
      let st;
      try { st = await get('/api/checks/harvest'); } catch { return; }
      if (!el) return;
      head(st);
      const known = waiting.length ? waiting[waiting.length - 1].n : seen;
      const fresh = (st.feed || []).filter((line) => line.n > known);
      waiting = waiting.concat(fresh);
      // Counted the way it is played: the totals of all the feed before what is still to play.
      if (!last) counted = { projects: st.total.projects, commits: st.total.commits };
      if (!last) {
        const queuedCommits = waiting.filter((line) => line.kind === 'commit').length;
        const queuedProjects = waiting.filter((line) => line.kind === 'done' || line.kind === 'branch').length;
        counted = { projects: Math.max(0, counted.projects - queuedProjects), commits: Math.max(0, counted.commits - queuedCommits) };
        $('hv-pc').textContent = String(counted.projects);
        $('hv-cc').textContent = String(counted.commits);
      }
      last = st;
      if (waiting.length && !pace) play();
    }

    function onKey(event) {
      if (!el) return;
      if (event.key === 'Escape') { event.preventDefault(); event.stopImmediatePropagation(); close(); return; }
      if ((event.key === 'm' || event.key === 'M') && !event.ctrlKey && !event.altKey && !event.metaKey) {
        event.preventDefault();
        event.stopImmediatePropagation();
        mute = !mute;
        keep(KEEP.mute, mute ? '1' : '0');
        $('hv-snd').textContent = mute ? '聲音關（M）' : '聲音開（M）';
      }
    }

    function open() {
      if (el) { look(); return; }
      el = doc.createElement('div');
      el.className = 'hv';
      el.innerHTML = '<div class="hv-box"><div class="hv-top"><div class="hv-big hv-pb"><b class="hv-pc">0</b><span>個專案推上去</span></div>'
        + '<div class="hv-big hv-cb"><b class="hv-cc">0</b><span>個 commit</span></div>'
        + '<div class="hv-side"><span class="hv-w"></span><button type="button" class="hv-x"></button></div></div>'
        + '<div class="hv-todo"></div><div class="hv-lanes"></div><div class="hv-f"></div>'
        + `<div class="hv-foot"><span>Esc 收起來，全收照樣開著</span><span class="hv-snd">${mute ? '聲音關（M）' : '聲音開（M）'}</span></div></div>`;
      doc.body.appendChild(el);
      $('hv-x').addEventListener('click', async () => { try { await post('/api/checks/harvest', { watch: false }); } catch { /* said on the next look */ } look(); });
      $('hv-todo').addEventListener('click', async (event) => {
        const button = event.target.closest && event.target.closest('[data-todo]');
        if (!button) return;
        try { await post('/api/checks/harvest', { todoDone: Number(button.dataset.todo) }); } catch { /* said on the next look */ }
        look();
      });
      doc.addEventListener('keydown', onKey, true);
      last = null;
      // What was already seen goes up at once; what came while shut plays.
      get('/api/checks/harvest').then((st) => {
        if (!el) return;
        const newest = (st.feed || []).reduce((most, line) => Math.max(most, line.n), 0);
        // Never opened here, or the feed begun anew: what is there is put up at once, not played.
        if (!kept(KEEP.seen) || newest < seen) { seen = newest; keep(KEEP.seen, String(seen)); }
        (st.feed || []).filter((line) => line.n <= seen).slice(-BACKLOG).forEach((line) => put(line, false));
      }).catch(() => undefined).then(look);
      poll = setInterval(look, POLL_MS);
    }

    function close() {
      if (!el) return;
      clearInterval(poll);
      clearTimeout(pace);
      pace = null;
      // What had not played yet is seen now: the next opening starts from here.
      if (waiting.length) { seen = Math.max(seen, waiting[waiting.length - 1].n); keep(KEEP.seen, String(seen)); }
      waiting = [];
      doc.removeEventListener('keydown', onKey, true);
      el.remove();
      el = null;
    }

    return { open, close, isOpen: () => Boolean(el) };
  }

  const api = { create, lineHtml, lanesHtml, todosHtml };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.FlaudeHarvestScreen = api;
})(typeof self !== 'undefined' ? self : globalThis);
