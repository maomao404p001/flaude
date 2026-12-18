/**
 * Flaude on a paired phone (lib/remote.js serves this page there instead of the desk's): one thing at a time.
 * The list is home; a conversation fills the screen; a tab bar at the bottom goes between the list, the
 * conversation, the files open on the desk, and more. A swipe to the right goes back to the list.
 */
(function (root) {
  const doc = root.document;
  const Face = root.FlaudePhoneFace;
  const { arrange, lay } = root.FlaudeInbox;
  const { underline, faceOf, tagOf, whereOf, atWork } = root.FlaudePreview;
  const { hueOf } = root.FlaudePalette;
  const $ = (id) => doc.getElementById(id);
  const escapeText = (text) => String(text).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const PAGE = { 'X-Flaude': 'page' };

  // The theme follows the phone's own light or dark.
  const dark = root.matchMedia('(prefers-color-scheme: dark)');
  const theme = () => { doc.documentElement.dataset.theme = dark.matches ? 'tokyo-night' : 'catppuccin-latte'; };
  theme();
  dark.addEventListener('change', theme);

  async function call(url, options = {}) {
    const res = await fetch(url, { ...options, headers: { ...PAGE, ...(options.headers || {}) } });
    // Signed out on the desk, or never paired: the page that says how to pair.
    if (res.status === 401) { root.location.replace('/pair'); throw new Error('這支手機沒有配對'); }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || '沒有成功');
    return data;
  }
  const get = (url) => call(url);
  const post = (url, body) => call(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

  let notice = 0;
  function onNotice(text) {
    $('notice').textContent = text;
    $('notice').hidden = !text;
    clearTimeout(notice);
    if (text) notice = setTimeout(() => { $('notice').hidden = true; }, 4000);
  }

  let rows = [];
  let convs = {};
  let items = {};
  let files = {};
  let view = 'list';
  const rowOf = (id) => convs[id] || rows.find((one) => one.id === id) || null;

  const card = root.FlaudePhoneCard.createCard(doc);
  const talk = root.FlaudePhoneThread.create(doc, { get, post, card, onNotice, rowOf });

  function show(next) {
    view = next;
    Face.TABS.forEach((tab) => { $(`view-${tab}`).hidden = tab !== next; });
    doc.querySelectorAll('#tabs button').forEach((button) => button.classList.toggle('on', button.dataset.tab === next));
    $('tab-thread').disabled = !talk.current();
    if (next === 'files') drawFiles();
  }

  // The list as the desk's Alt+U list draws it (public/listface.js): the same trays in the same order
  // (public/inbox.js: at work, then unread, then read, the newest first in each), the same face, name,
  // first words of the answer and lamp. Swiped to the left, a row shows what can be done to it.
  let withClosed = false;
  let shown = [];

  function rowHtml(row, n, now) {
    const unread = row.unreadAt > 0;
    const busy = atWork(row);
    // On the phone the time says more than the workspace: the tag is as when every tile is on one workspace.
    const tag = tagOf({ ...row, oneSpace: true }, now);
    const where = whereOf(row);
    const lamp = unread ? `<span class="ago">${escapeText(tag)}</span><i class="dot"></i>` : `<span class="ago dim">${escapeText(tag)}</span>`;
    const side = where ? `<span class="rr-col"><span class="rr-tag">${lamp}</span><span class="rw">${escapeText(where)}</span></span>` : lamp;
    const there = row.kind === 'conv' ? row.open || row.kept : row.live;
    const quiet = !there && !unread && !busy;
    const square = row.kind === 'conv' && !row.open && !quiet;
    const acts = row.kind === 'conv'
      ? `<span class="acts"><button type="button" class="act read" data-act="read"${unread ? '' : ' disabled'}>標為已讀</button>`
        + `<button type="button" class="act close" data-act="close"${row.open || row.kept ? '' : ' disabled'}>關掉</button></span>`
      : '';
    return `<div class="prow${acts ? ' swipes' : ''}" data-n="${n}">${acts}`
      + `<div class="row${unread ? ' unread' : ''}${busy ? ' busy' : ''}" role="button" tabindex="0">`
      + `<span class="face${quiet ? ' plain' : ''}${square ? ' sq' : ''}${row.kind === 'session' && row.live ? ' term' : ''}">${escapeText(faceOf(row.name || ''))}</span>`
      + `<div class="rb"><div class="rn">${escapeText(row.name || '')}</div><div class="ru">${escapeText(underline(row))}</div></div>`
      + `<div class="rr">${side}</div></div></div>`;
  }

  function drawList() {
    const now = Date.now();
    const all = rows.map((row) => ({ ...row, ...(convs[row.id] || {}) }));
    const trays = lay(arrange(all), all, { withClosed });
    shown = trays.flatMap((tray) => tray.rows);
    let n = 0;
    const parts = trays.map((tray) => `<div class="tray">${escapeText(tray.title)} <b>${tray.rows.length}</b></div>`
      + tray.rows.map((row) => { n += 1; return rowHtml(row, n - 1, now); }).join(''));
    const more = trays.hidden ? `<button type="button" id="show-closed" class="more-closed">顯示已關閉的對話（${trays.hidden}）</button>`
      : withClosed ? '<button type="button" id="show-closed" class="more-closed">收起已關閉的對話</button>' : '';
    $('rows').innerHTML = all.length ? parts.join('') + more : '<p class="none">還沒有對話。按右下角的 + 在一個專案裡開一格。</p>';
    // A face takes its conversation's colour, as on the desk.
    $('rows').querySelectorAll('.prow').forEach((el) => {
      const row = shown[Number(el.dataset.n)];
      if (row && row.kind === 'conv') el.querySelector('.row').style.setProperty('--h', hueOf(row.slot).toFixed(1));
    });
    openRow = null;
  }

  // Swiping a row to the left uncovers its buttons; one row open at a time; a tap elsewhere closes it.
  const ACTS_PX = 184;
  let openRow = null;
  function slide(el, px, animate) {
    const body = el.querySelector('.row');
    body.style.transition = animate ? 'transform var(--t-mid, .2s) ease-out' : 'none';
    body.style.transform = px ? `translateX(${px}px)` : '';
  }
  function shut() { if (openRow) { slide(openRow, 0, true); openRow = null; } }
  let touch = null;
  $('rows').addEventListener('touchstart', (event) => {
    const el = event.target.closest('.prow.swipes');
    if (!el || event.target.closest('.act')) { touch = null; return; }
    const t = event.touches[0];
    touch = { el, x: t.clientX, y: t.clientY, from: el === openRow ? -ACTS_PX : 0, way: '' };
  }, { passive: true });
  $('rows').addEventListener('touchmove', (event) => {
    if (!touch) return;
    const t = event.touches[0];
    const dx = t.clientX - touch.x;
    const dy = t.clientY - touch.y;
    if (!touch.way && Math.hypot(dx, dy) > 10) touch.way = Math.abs(dx) > Math.abs(dy) ? 'across' : 'down';
    if (touch.way !== 'across') return;
    if (openRow && openRow !== touch.el) shut();
    slide(touch.el, Math.max(-ACTS_PX - 24, Math.min(0, touch.from + dx)), false);
  }, { passive: true });
  $('rows').addEventListener('touchend', (event) => {
    if (!touch) return;
    const { el, way, from, x } = touch;
    touch = null;
    if (way !== 'across') return;
    const at = from + (event.changedTouches[0].clientX - x);
    const open = at < -ACTS_PX / 3;
    slide(el, open ? -ACTS_PX : 0, true);
    openRow = open ? el : null;
    // The tap that a swipe ends in is not a tap on the row.
    el.dataset.swiped = String(Date.now());
  });

  async function act(name, row) {
    shut();
    try {
      if (name === 'read') await post('/api/read', { id: row.id });
      if (name === 'close') { await post('/api/close', { id: row.id }); onNotice(`「${row.name}」收起來了，在「顯示已關閉的對話」裡找得到`); }
      await loadList();
    } catch (err) { onNotice(err.message); }
  }

  async function loadList() {
    try { rows = (await get('/api/list')).rows || []; drawList(); } catch (err) { onNotice(err.message); }
  }

  function openConv(id) {
    talk.open(id);
    show('thread');
  }

  /**
   * His own projects only: a folder nobody has worked in that sits inside a hidden folder (~/.local/share/fcitx5,
   * ~/.config/…) is a program's settings, listed only because it stands beside one he did use. The list comes
   * most recently used first (lib/projects.js).
   */
  const mine = (one) => one.count > 0 || one.home || !String(one.cwd).split(/[\\/]/).some((part) => part.startsWith('.'));

  /** + : a work tile in one of his projects (on the desk too), then into it. */
  async function newWork() {
    try {
      const found = ((await get('/api/projects')).projects || []).filter(mine);
      if (!found.length) { onNotice('這台電腦上還沒有專案'); return; }
      card.open({ title: '在哪個專案做事', actions: found.slice(0, 12).map((one) => ({ label: one.name, run: () => pickSpace(one) })) });
    } catch (err) { onNotice(err.message); }
  }

  /** Then which of Flaude's workspaces (1 to 9) it goes on; none chosen, the one on show on the desk. */
  function pickSpace(project) {
    const make = (space) => post('/api/new', space ? { cwd: project.cwd, space } : { cwd: project.cwd })
      .then((made) => { loadList(); openConv(made.id); }, (err) => onNotice(err.message));
    // The card has closed before an action runs (public/phonecard.js): this one opens in its place.
    card.open({
      title: `放在 Flaude 的哪個工作區（${project.name}）`,
      actions: [{ label: '目前的工作區（預設）', run: () => make(0) }]
        .concat([1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => ({ label: `工作區 ${n}`, run: () => make(n) }))),
    });
  }

  function drawFiles() {
    const found = Face.filesOf(files);
    $('file-rows').innerHTML = found.length ? found.map((one, n) => `<button type="button" class="prow" data-n="${n}"><span class="row-top"><b>${escapeText(one.name)}</b></span><span class="row-bottom"><span class="row-said">${escapeText(one.path)}</span></span></button>`).join('')
      : '<p class="none">電腦上沒有開著的檔案。在電腦上打開的檔案會列在這裡，可以在手機上讀。</p>';
    $('file-rows').hidden = false;
    $('file-view').hidden = true;
  }

  async function openFile(file) {
    try {
      const got = await get(`/api/file?path=${encodeURIComponent(file.path)}`);
      $('file-name').textContent = file.name;
      $('file-body').innerHTML = '';
      if (got.kind === 'image') {
        const res = await fetch(`/api/file/image?path=${encodeURIComponent(file.path)}`, { headers: PAGE });
        const img = doc.createElement('img');
        img.alt = file.name;
        img.src = URL.createObjectURL(await res.blob());
        $('file-body').appendChild(img);
      } else if (typeof got.text === 'string' && /\.md$/i.test(file.path)) {
        $('file-body').innerHTML = `<div class="msg text">${root.FlaudeMd.render(got.text, {}).html}</div>`;
      } else if (typeof got.text === 'string') {
        const pre = doc.createElement('pre');
        pre.textContent = got.text;
        $('file-body').appendChild(pre);
      } else { $('file-body').textContent = got.error || '這個檔案在手機上讀不了'; }
      $('file-rows').hidden = true;
      $('file-view').hidden = false;
    } catch (err) { onNotice(err.message); }
  }

  const handlers = {
    snapshot(data) {
      convs = data.convs || {}; items = data.items || {}; files = data.files || {}; drawList(); loadList();
      // A conversation opened before the snapshot came (from a notice): its whole thread, if the desk has it open.
      const open = talk.current();
      if (open && items[open]) talk.onItems(open, items[open]);
    },
    workspace(data) { if (data.files) files = data.files; },
    conv(summary) { if (!summary) return; convs = { ...convs, [summary.id]: summary }; drawList(); talk.onConv(summary); },
    items(data) { items = { ...items, [data.conv]: data.items }; talk.onItems(data.conv, data.items); },
    item(data) { if (items[data.conv]) items = { ...items, [data.conv]: Face.withItem(items[data.conv], data.item) }; talk.onItem(data.conv, data.item); },
    delta(data) { if (items[data.conv]) items = { ...items, [data.conv]: Face.withDelta(items[data.conv], data.id, data.text) }; talk.onDelta(data.conv, data.id, data.text); },
  };

  function connect() {
    const source = new EventSource('/events');
    Object.keys(handlers).forEach((type) => source.addEventListener(type, (event) => handlers[type](JSON.parse(event.data))));
    source.onopen = () => onNotice('');
    source.onerror = () => onNotice('連不到電腦上的 Flaude，會自己再試');
  }

  $('rows').addEventListener('click', (event) => {
    if (event.target.closest('#show-closed')) { withClosed = !withClosed; drawList(); return; }
    const el = event.target.closest('.prow');
    if (!el) { shut(); return; }
    const row = shown[Number(el.dataset.n)];
    const button = event.target.closest('.act');
    if (button) { if (row && !button.disabled) act(button.dataset.act, row); return; }
    if (Date.now() - Number(el.dataset.swiped || 0) < 400) return;
    if (openRow) { shut(); return; }
    if (row) openConv(row.id);
  });
  $('file-rows').addEventListener('click', (event) => { const el = event.target.closest('.prow'); if (el) openFile(Face.filesOf(files)[Number(el.dataset.n)]); });
  $('file-back').addEventListener('click', drawFiles);
  $('new-work').addEventListener('click', newWork);
  $('tabs').addEventListener('click', (event) => { const button = event.target.closest('button[data-tab]'); if (button && !button.disabled) show(button.dataset.tab); });
  root.FlaudePhoneCard.onSwipe($('view-thread'), (way) => { if (way === 'back') show('list'); });
  root.FlaudePhoneCard.onSwipe($('file-view'), (way) => { if (way === 'back') drawFiles(); });

  // The keyboard takes the bottom of the screen: the page is made as tall as what is left, so the line
  // stays above the keyboard (iPhone's Safari does not do this by itself; Chrome on Android already does).
  const viewport = root.visualViewport;
  if (viewport) {
    const fit = () => { doc.body.style.height = `${Math.round(viewport.height)}px`; if (viewport.offsetTop > 0) root.scrollTo(0, 0); };
    viewport.addEventListener('resize', fit);
    viewport.addEventListener('scroll', fit);
    fit();
  }

  // The desk's items of a conversation open in a tile there: the whole thread, not only its last exchange.
  root.FlaudePhone = { itemsOf: (id) => items[id] || null };
  root.FlaudePhonePush.create(doc, { get, post, onNotice, onOpen: openConv });
  // Opened by a tap on a notice (public/phonesw.js): straight into that conversation.
  const fromNotice = root.FlaudePhonePush.convFromHash(root.location, root.history);
  if (fromNotice) openConv(fromNotice); else show('list');
  root.addEventListener('hashchange', () => { const conv = root.FlaudePhonePush.convFromHash(root.location, root.history); if (conv) openConv(conv); });
  connect();
})(self);
