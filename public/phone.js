/**
 * Flaude on a paired phone (lib/remote.js serves this page there instead of the desk's): one thing at a time.
 * The list is home; a conversation fills the screen; a tab bar at the bottom goes between the list, the
 * conversation, the files open on the desk, and more. A swipe to the right goes back to the list.
 */
(function (root) {
  const doc = root.document;
  const Face = root.FlaudePhoneFace;
  const { arrange, lay } = root.FlaudeInbox;
  const { underline, faceOf, tagOf, atWork } = root.FlaudePreview;
  const { hueOf } = root.FlaudePalette;
  const $ = (id) => doc.getElementById(id);
  const escapeText = (text) => String(text).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const PAGE = { 'X-Flaude': 'page' };

  // The theme: one picked on this phone (kept in its own browser, as the desk keeps its own), or, until one
  // is picked, the phone's own light or dark.
  const THEME_KEY = 'flaude.phone.theme';
  const dark = root.matchMedia('(prefers-color-scheme: dark)');
  const picked = () => { try { return localStorage.getItem(THEME_KEY) || ''; } catch { return ''; } };
  const systemTheme = () => (dark.matches ? 'tokyo-night' : 'catppuccin-latte');
  let themeList = [];
  function theme() {
    const mine = picked();
    const name = mine && (!themeList.length || themeList.some((one) => one.name === mine)) ? mine : systemTheme();
    doc.documentElement.dataset.theme = name;
    const found = themeList.find((one) => one.name === name);
    const meta = doc.querySelector('meta[name="theme-color"]');
    if (meta && found && found.vars && found.vars.bg) meta.setAttribute('content', found.vars.bg);
    drawWall(found || { name });
    showPicture(found);
  }

  // A theme with pictures of its own shows its first one over the drawing, filling the screen.
  function showPicture(found) {
    const pic = $('phone-pic');
    if (!pic) return;
    const file = found && Array.isArray(found.walls) ? found.walls[0] || '' : '';
    const src = file ? `/api/wallpaper?theme=${encodeURIComponent(found.name)}&file=${encodeURIComponent(file)}` : '';
    if (pic.dataset.src !== src) { pic.dataset.src = src; if (src) pic.src = src; }
    pic.hidden = !src;
    doc.body.classList.toggle('pictured', Boolean(src));
  }

  // The theme's own wallpaper (public/wall.js, the drawing the desk shows) behind the list.
  const WALL_VARS = ['desk', 'bg', 'soft', 'line', 'faint', 'fg', 'mid', 'dim', 'accent', 'ask', 'red', 'yellow', 'green'];
  function drawWall(found) {
    const canvas = $('phone-wall');
    if (!canvas || !root.FlaudeWall) return;
    const seen = root.getComputedStyle(doc.documentElement);
    const vars = Object.fromEntries(WALL_VARS.map((key) => [key, seen.getPropertyValue(`--${key}`).trim()]));
    const w = root.innerWidth;
    const h = root.innerHeight;
    const scale = Math.min(2, root.devicePixelRatio || 1);
    canvas.width = Math.round(w * scale);
    canvas.height = Math.round(h * scale);
    const ctx = canvas.getContext('2d');
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    const isDark = found.dark === undefined ? seen.colorScheme !== 'light' : found.dark;
    root.FlaudeWall.paint(ctx, root.FlaudeWall.styleFor(found), vars, isDark, w, h);
  }
  let wallTimer = 0;
  root.addEventListener('resize', () => { clearTimeout(wallTimer); wallTimer = setTimeout(theme, 150); });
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
  const talk = root.FlaudePhoneThread.create(doc, { get, post, card, onNotice, rowOf, carry: (chatId, name) => carryToWork(chatId, name) });

  function show(next) {
    view = next;
    Face.TABS.forEach((tab) => { $(`view-${tab}`).hidden = tab !== next; });
    // 對話 at the bottom is the list, the home page; it stays lit while one conversation is open from it.
    const lit = next === 'thread' ? 'list' : next;
    doc.querySelectorAll('#tabs button').forEach((button) => button.classList.toggle('on', button.dataset.tab === lit));
    if (next === 'files') drawFiles();
  }

  // The list as the desk's Alt+U list draws it (public/listface.js): the same trays in the same order
  // (public/inbox.js: at work, then unread, then read, the newest first in each), the same face, name,
  // first words of the answer and lamp. Swiped to the left, a row shows what can be done to it.
  let shown = [];

  /*
   * The phone's own sorting, kept on this phone (localStorage), as a chat app's folders:
   *   folders: [{id, name}]       his own categories          of: {rowId: [folderId]}   which rows are in which
   *   closed: {rowId: at}         put away on the phone (a conversation is also closed on the desk)
   *   deleted: {rowId: at}        taken off the lists; found again under 已刪除. Nothing on the computer is deleted.
   * A row put away that gets a new answer after that comes back by itself, as the desk's closed tray does.
   */
  const SORT_KEY = 'flaude.phone.sort';
  const FILTER_KEY = 'flaude.phone.filter';
  const readSort = () => {
    try { const got = JSON.parse(localStorage.getItem(SORT_KEY) || '{}'); return { folders: got.folders || [], of: got.of || {}, closed: got.closed || {}, deleted: got.deleted || {}, pinned: got.pinned || {}, names: got.names || {} }; } catch { return { folders: [], of: {}, closed: {}, deleted: {}, pinned: {}, names: {} }; }
  };
  let sort = readSort();
  const saveSort = () => { try { localStorage.setItem(SORT_KEY, JSON.stringify(sort)); } catch { /* this visit only */ } };
  let filter = (() => { try { return localStorage.getItem(FILTER_KEY) || 'all'; } catch { return 'all'; } })();
  // 選取: several rows chosen at once, to put back, close or delete together. Null when not choosing.
  let chosen = null;
  const setFilter = (key) => { filter = key; chosen = null; try { localStorage.setItem(FILTER_KEY, key); } catch { /* this visit only */ } drawList(); };

  const isDeleted = (row) => Boolean(sort.deleted[row.id]);
  /** Closed: put away here, or a conversation closed on the desk, unless something new came since. */
  function isClosed(row, trayNow) {
    const at = sort.closed[row.id];
    if (at) return !(row.unreadAt > at) && !atWork(row);
    return trayNow === 'closed';
  }
  const foldersOf = (row) => (sort.of[row.id] || []).filter((id) => sort.folders.some((one) => one.id === id));

  /** The categories in the title's menu: the fixed ones, then his own. */
  function categories() {
    const fixed = [
      { key: 'all', label: '全部', keep: (row, closed) => !closed },
      { key: 'unread', label: '沒讀的', keep: (row, closed) => !closed && row.unreadAt > 0 },
      { key: 'busy', label: '在做事', keep: (row) => atWork(row) },
      { key: 'app', label: 'Claude App 的對話', keep: (row, closed) => !closed && Boolean(row.app) },
    ];
    const own = sort.folders.map((one) => ({ key: `f:${one.id}`, label: one.name, folder: one, keep: (row) => foldersOf(row).includes(one.id) }));
    const after = [
      { key: 'closed', label: '已關閉', keep: (row, closed) => closed },
      { key: 'deleted', label: '已刪除', keep: () => true, deleted: true },
    ];
    return fixed.concat(own, after);
  }
  const categoryOf = () => categories().find((one) => one.key === filter) || categories()[0];

  function pickFilter(all) {
    const count = (one) => all.filter((row) => (one.deleted ? isDeleted(row) : !isDeleted(row) && one.keep(row, row.closedHere))).length;
    const here = categoryOf();
    const actions = categories().map((one) => ({ label: `${one.key === filter ? '✓ ' : ''}${one.folder ? '📁 ' : ''}${one.label}（${count(one)}）`, run: () => setFilter(one.key) }))
      .concat([{ label: '＋ 新增分類…', run: () => { const made = newFolder(); if (made) setFilter(`f:${made.id}`); } }]);
    if (here.folder) actions.push({ label: `刪除「${here.folder.name}」這個分類`, run: () => dropFolder(here.folder) });
    actions.push({ label: '＋ 在指定的專案開新對話…', run: () => pickProject() });
    card.open({ title: '分類', actions });
  }

  function newFolder() {
    const name = (root.prompt('新分類的名字') || '').trim().slice(0, 30);
    if (!name) return null;
    const made = { id: Date.now().toString(36), name };
    sort = { ...sort, folders: sort.folders.concat(made) };
    saveSort();
    return made;
  }

  function dropFolder(folder) {
    if (!root.confirm(`刪除「${folder.name}」這個分類？裡面的對話不會刪掉，回到全部。`)) return;
    const of = Object.fromEntries(Object.entries(sort.of).map(([id, list]) => [id, list.filter((one) => one !== folder.id)]));
    sort = { ...sort, folders: sort.folders.filter((one) => one.id !== folder.id), of };
    saveSort();
    setFilter('all');
  }

  /** 其他: read or unread, and which of his categories it is in. */
  function moreFor(row) {
    const inIt = foldersOf(row);
    const toggle = (folder) => {
      const list = inIt.includes(folder.id) ? inIt.filter((one) => one !== folder.id) : inIt.concat(folder.id);
      sort = { ...sort, of: { ...sort.of, [row.id]: list } };
      saveSort();
      drawList();
      onNotice(list.includes(folder.id) ? `加進「${folder.name}」了` : `從「${folder.name}」拿掉了`);
    };
    const actions = sort.folders.map((one) => ({ label: `${inIt.includes(one.id) ? '✓ ' : ''}📁 ${one.name}`, run: () => toggle(one) }))
      .concat([{ label: '＋ 新增分類並加進去…', run: () => { const made = newFolder(); if (made) toggle(made); } }]);
    if (row.unreadAt > 0) actions.push({ label: '標為已讀', run: () => post('/api/read', { id: row.id }).then(loadList, (err) => onNotice(err.message)) });
    card.open({ title: `「${row.name}」加入分類`, actions });
  }

  /** One row as a chat app draws it: face, name and time on top, the last words and the unread mark below. */
  function rowHtml(row, n, now) {
    const unread = row.unreadAt > 0;
    const busy = atWork(row);
    // A row at work already says so in its 做事中 badge; the corner does not say it twice.
    const told = tagOf({ ...row, oneSpace: true }, now);
    const tag = told === '在跑' ? '' : told;
    const there = row.kind === 'conv' ? row.open || row.kept : row.live;
    const quiet = !there && !unread && !busy;
    const square = row.kind === 'conv' && !row.open && !quiet;
    const pinned = Boolean(sort.pinned[row.id]);
    // Swiped to the right: 釘選. To the left: 已讀, 其他, 關閉, 刪除.
    const left = `<span class="lacts"><button type="button" class="act pin" data-act="${pinned ? 'unpin' : 'pin'}">${pinned ? '取消釘選' : '釘選'}</button></span>`;
    const acts = left + (row.deletedHere
      ? '<span class="acts two"><button type="button" class="act back" data-act="restore">放回來</button><button type="button" class="act more" data-act="more">其他</button></span>'
      : `<span class="acts"><button type="button" class="act read" data-act="read"${unread ? '' : ' disabled'}>已讀</button><button type="button" class="act more" data-act="more">其他</button>`
        + `<button type="button" class="act close" data-act="${row.closedHere ? 'reopen' : 'close'}">${row.closedHere ? '放回' : '關閉'}</button>`
        + '<button type="button" class="act del" data-act="delete">刪除</button></span>');
    const mark = busy ? '<i class="state busy">做事中</i>' : unread ? '<i class="badge"></i>' : row.app ? '<i class="state app">App</i>' : row.chat ? '<i class="state chat">聊天</i>'
      // Flaude's own work, not carried from a chat (that one says so in its name): it changes files right where it is.
      : row.kind === 'conv' && !/（做事/.test(row.name || '') ? '<i class="state work">做事</i>' : '';
    return `<div class="prow swipes" data-n="${n}">${acts}`
      + `<div class="row${unread ? ' unread' : ''}${busy ? ' busy' : ''}" role="button" tabindex="0">`
      + `<span class="face${quiet ? ' plain' : ''}${square ? ' sq' : ''}${row.kind === 'session' && row.live ? ' term' : ''}">${escapeText(faceOf(row.name || ''))}</span>`
      + `<div class="rb"><div class="r1">${pinned ? '<i class="pinned" aria-label="釘選">📌</i>' : ''}<span class="rn">${escapeText(row.name || '')}</span><span class="when">${escapeText(tag)}</span></div>`
      + `<div class="r2"><span class="ru">${escapeText(underline(row))}</span>${mark}</div></div></div></div>`;
  }

  let lastAll = [];
  function drawList() {
    const now = Date.now();
    const every = rows.map((row) => ({ ...row, ...(convs[row.id] || {}) }));
    // Every row, closed ones too, in the desk's order; then each marked closed or deleted here.
    const settled = arrange(every);
    const ordered = lay(settled, every, { withClosed: true }).flatMap((tray) => tray.rows);
    const marked = ordered.map((row) => ({ ...row, closedHere: isClosed(row, settled.tray[row.id]), deletedHere: isDeleted(row) }));
    lastAll = marked;
    const picked = categoryOf();
    $('list-title').textContent = picked.label;
    const kept = marked.filter((row) => (picked.deleted ? row.deletedHere : !row.deletedHere && picked.keep(row, row.closedHere)));
    // Pinned ones first, the last pinned on top; the rest in the desk's order.
    const pinAt = (row) => sort.pinned[row.id] || 0;
    shown = kept.filter(pinAt).sort((a, b) => pinAt(b) - pinAt(a)).concat(kept.filter((row) => !pinAt(row)));
    const empty = picked.key === 'all' ? '還沒有對話。按右下角的 + 開一個。'
      : picked.folder ? `「${picked.label}」裡還沒有對話。在對話上往左滑，按「其他」加進來。` : `「${picked.label}」裡沒有對話。`;
    $('rows').innerHTML = shown.length ? shown.map((row, n) => rowHtml(row, n, now)).join('') : `<p class="none">${escapeText(empty)}</p>`;
    // Said under 已刪除, so it is never taken for gone: it is only out of sight on this phone.
    if (picked.deleted) $('rows').insertAdjacentHTML('beforeend', '<p class="del-note">這裡的對話沒有真的刪除，只是在這支手機上藏起來。電腦上的對話還在，左滑按「放回來」就會回到清單。</p>');
    // A face takes its conversation's colour, as on the desk.
    $('rows').querySelectorAll('.prow').forEach((el) => {
      const row = shown[Number(el.dataset.n)];
      if (row && row.kind === 'conv') el.querySelector('.row').style.setProperty('--h', hueOf(row.slot).toFixed(1));
      if (row && chosen) el.classList.toggle('chosen', chosen.has(row.id));
    });
    openRow = null;
    drawPick();
  }

  // Swiping a row to the left uncovers 已讀 其他 關閉 刪除, to the right 釘選; one row open at a time; a tap elsewhere closes it.
  const ACTS_PX = 300;
  const PIN_PX = 92;
  let openRow = null;
  let openAt = 0;
  function slide(el, px, animate) {
    const body = el.querySelector('.row');
    body.style.transition = animate ? 'transform var(--t-mid, .2s) ease-out' : 'none';
    body.style.transform = px ? `translateX(${px}px)` : '';
    el.classList.toggle('slid', Boolean(px));
  }
  function shut() { if (openRow) { slide(openRow, 0, true); openRow = null; openAt = 0; } }
  let touch = null;
  $('rows').addEventListener('touchstart', (event) => {
    const el = event.target.closest('.prow.swipes');
    if (!el || chosen || event.target.closest('.act')) { touch = null; return; }
    const t = event.touches[0];
    touch = { el, x: t.clientX, y: t.clientY, from: el === openRow ? openAt : 0, way: '' };
  }, { passive: true });
  $('rows').addEventListener('touchmove', (event) => {
    if (!touch) return;
    const t = event.touches[0];
    const dx = t.clientX - touch.x;
    const dy = t.clientY - touch.y;
    if (!touch.way && Math.hypot(dx, dy) > 10) touch.way = Math.abs(dx) > Math.abs(dy) ? 'across' : 'down';
    if (touch.way !== 'across') return;
    if (openRow && openRow !== touch.el) shut();
    slide(touch.el, Math.max(-ACTS_PX - 24, Math.min(PIN_PX + 24, touch.from + dx)), false);
  }, { passive: true });
  $('rows').addEventListener('touchend', (event) => {
    if (!touch) return;
    const { el, way, from, x } = touch;
    touch = null;
    if (way !== 'across') return;
    const at = from + (event.changedTouches[0].clientX - x);
    const to = at < -ACTS_PX / 3 ? -ACTS_PX : at > PIN_PX / 2 ? PIN_PX : 0;
    slide(el, to, true);
    openRow = to ? el : null;
    openAt = to;
    // The tap that a swipe ends in is not a tap on the row.
    el.dataset.swiped = String(Date.now());
  });

  // Held down on a row, as a chat app: the conversation's last words in a card, a menu under it, the list dimmed.
  const PEEK_ITEMS = 8;
  // The finger that held lifts over the card that just opened: its lifting is not a tap on it.
  const PEEK_SETTLE_MS = 450;
  let peeking = null;
  let peekAt = 0;
  function closePeek() {
    if (!peeking) return;
    peeking = null;
    $('peek').classList.remove('in');
    setTimeout(() => { if (!peeking) $('peek').hidden = true; }, 180);
  }
  async function peek(row) {
    peeking = row;
    peekAt = Date.now();
    const pinned = Boolean(sort.pinned[row.id]);
    $('peek-name').textContent = row.name || '';
    $('peek-body').innerHTML = '<p class="none">讀取中…</p>';
    const item = (key, icon, label, cls = '') => `<button type="button" data-peek="${key}" class="${cls}"><i>${icon}</i>${label}</button>`;
    $('peek-acts').innerHTML = item('open', '💬', '打開對話')
      + (row.unreadAt > 0 ? item('read', '✓', '標為已讀') : '')
      + item(pinned ? 'unpin' : 'pin', '📌', pinned ? '取消釘選' : '釘選')
      + item('rename', '✏️', '重新命名')
      + (row.deletedHere ? item('restore', '↩', '放回來') : item(row.closedHere ? 'reopen' : 'close', '🗂', row.closedHere ? '放回全部' : '關閉')
        + item('delete', '🗑', '刪除', 'del'));
    $('peek').hidden = false;
    // The next frame: from small and clear to full size, as the chat apps do.
    root.requestAnimationFrame(() => root.requestAnimationFrame(() => $('peek').classList.add('in')));
    try {
      const got = await get(`/api/peek?id=${encodeURIComponent(row.id)}`);
      if (peeking !== row) return;
      const said = (got.items || []).filter((one) => (one.kind === 'user' || one.kind === 'text') && String(one.text || '').trim()).slice(-PEEK_ITEMS);
      $('peek-body').innerHTML = said.length ? said.map((one) => {
        const text = String(one.text).trim();
        return `<div class="pk ${one.kind === 'user' ? 'me' : 'it'}">${escapeText(text.length > 600 ? `${text.slice(0, 600)}…` : text)}</div>`;
      }).join('') : '<p class="none">還沒有內容</p>';
      $('peek-body').scrollTop = $('peek-body').scrollHeight;
    } catch (err) { $('peek-body').innerHTML = `<p class="none">${escapeText(err.message)}</p>`; }
  }
  $('peek').addEventListener('click', (event) => {
    if (Date.now() - peekAt < PEEK_SETTLE_MS) return;
    const button = event.target.closest('[data-peek]');
    if (!button) { if (!event.target.closest('.peek-card')) closePeek(); return; }
    const row = peeking;
    closePeek();
    if (!row) return;
    if (button.dataset.peek === 'open') openConv(row.id); else act(button.dataset.peek, row);
  });
  // No text is picked up while a finger rests on the list or the card.
  $('peek').addEventListener('selectstart', (event) => event.preventDefault());
  $('rows').addEventListener('selectstart', (event) => event.preventDefault());
  // Pressed and held, the row sinks a little first, so the finger feels the hold coming.
  let pressTimer = 0;
  $('rows').addEventListener('touchstart', (event) => {
    const el = event.target.closest('.prow');
    clearTimeout(pressTimer);
    if (!el || event.target.closest('.act')) return;
    pressTimer = setTimeout(() => el.classList.add('pressing'), 120);
  }, { passive: true });
  const unpress = () => { clearTimeout(pressTimer); $('rows').querySelectorAll('.pressing').forEach((one) => one.classList.remove('pressing')); };
  ['touchmove', 'touchend', 'touchcancel'].forEach((name) => $('rows').addEventListener(name, unpress, { passive: true }));

  root.FlaudePhoneCard.onLongPress($('rows'), (target) => {
    const el = target.closest ? target.closest('.prow') : null;
    if (!el || target.closest('.act') || openRow || chosen) return;
    const row = shown[Number(el.dataset.n)];
    if (!row) return;
    // The finger lifting after the hold is not a tap that opens the row.
    el.dataset.swiped = String(Date.now() + 1000);
    unpress();
    const picked = root.getSelection && root.getSelection();
    if (picked) picked.removeAllRanges();
    peek(row);
  });

  async function act(name, row) {
    shut();
    const mark = (key, on) => {
      const next = { ...sort[key] };
      if (on) next[row.id] = Date.now(); else delete next[row.id];
      sort = { ...sort, [key]: next };
      saveSort();
    };
    try {
      if (name === 'more') { moreFor(row); return; }
      if (name === 'read') { await post('/api/read', { id: row.id }); }
      if (name === 'pin') { mark('pinned', true); onNotice(`「${row.name}」釘選了`); }
      if (name === 'unpin') { mark('pinned', false); onNotice(`「${row.name}」取消釘選了`); }
      if (name === 'close') {
        mark('closed', true);
        // A conversation of Flaude's own is closed on the desk too; it stays and is found again.
        if (row.kind === 'conv' && (row.open || row.kept)) await post('/api/close', { id: row.id });
        onNotice(`「${row.name}」關閉了，在「已關閉」找得到`);
      }
      if (name === 'reopen') { mark('closed', false); onNotice(`「${row.name}」放回全部了`); }
      if (name === 'delete') {
        if (!root.confirm(`從清單刪除「${row.name}」？\n電腦上的對話不會被刪掉，在「已刪除」可以放回來。`)) return;
        mark('deleted', true);
        onNotice(`「${row.name}」刪除了，在「已刪除」可以放回來`);
      }
      if (name === 'restore') { mark('deleted', false); onNotice(`「${row.name}」放回來了`); }
      if (name === 'rename') {
        const typed = root.prompt('新的名字（留空就用原本的名字）', row.name || '');
        if (typed === null) return;
        const named = typed.trim().slice(0, 80);
        // Flaude's own conversation is renamed on the desk too; one from the Claude App or a terminal keeps its
        // name there, and the phone shows the new one.
        if (row.kind === 'conv') await post('/api/rename', { id: row.id, name: named });
        const names = { ...sort.names };
        if (named && row.kind !== 'conv') names[row.id] = named; else delete names[row.id];
        sort = { ...sort, names };
        saveSort();
        onNotice(named ? `改名成「${named}」了` : '用回原本的名字了');
      }
      drawList();
      await loadList();
    } catch (err) { onNotice(err.message); }
  }

  async function loadList() {
    try { rows = ((await get('/api/list')).rows || []).map((one) => (sort.names[one.id] ? { ...one, name: sort.names[one.id] } : one)); drawList(); } catch (err) { onNotice(err.message); }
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

  /**
   * + : a new conversation at once, nothing to choose: it works from the home folder, where Claude can reach any
   * project (as a terminal opened at ~ does). A project of its own is one tap away from the title's menu.
   */
  async function newWork() {
    try {
      // A chat, as the desk's new tile: talked over first; its answer offers 帶去做事 when there is work to do.
      const made = await post('/api/new', {});
      loadList();
      openConv(made.id);
    } catch (err) { onNotice(err.message); }
  }

  /** From the title's menu: a new conversation in one chosen project, on the workspace on show on the desk. */
  async function pickProject(title = '在哪個專案開新對話', go = (cwd) => post('/api/new', { cwd })) {
    try {
      const found = ((await get('/api/projects')).projects || []).filter(mine);
      if (!found.length) { onNotice('這台電腦上還沒有專案'); return; }
      card.open({ title, actions: found.slice(0, 12).map((one) => ({ label: one.name, run: () => {
        go(one.cwd).then((made) => { loadList(); openConv(made.id); }, (err) => onNotice(err.message));
      } })) });
    } catch (err) { onNotice(err.message); }
  }

  /**
   * A chat's 帶去做事 pressed: its conclusion goes to work in the project the answer named, and the work opens
   * here at once. A name this machine does not know, or none, opens the list of projects to pick from.
   */
  async function carryToWork(chatId, name) {
    const pick = () => pickProject('把結論帶到哪個專案做事', (cwd) => post('/api/handoff', { id: chatId, cwd }));
    if (!name) { pick(); return; }
    onNotice(`正在帶去 ${name} 做事…`);
    try {
      const made = await post('/api/handoff', { id: chatId, project: name });
      onNotice('');
      await loadList();
      openConv(made.id);
    } catch (err) { if (err.unknown) { onNotice(''); pick(); } else onNotice(err.message); }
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

  let outsideLook = 0;
  const handlers = {
    snapshot(data) {
      // Flaude was started again with another front end: this page loads itself again (once for each stamp), so a
      // phone that keeps the page in memory does not go on showing the old one.
      const mine = (doc.querySelector('meta[name="flaude-stamp"]') || {}).content || '';
      if (data.stamp && mine && data.stamp !== mine) {
        let tried = '';
        try { tried = sessionStorage.getItem('flaude.phone.reloadedFor') || ''; } catch { /* none */ }
        if (tried !== data.stamp) {
          try { sessionStorage.setItem('flaude.phone.reloadedFor', data.stamp); } catch { /* none */ }
          root.location.reload();
          return;
        }
      }
      convs = data.convs || {}; items = data.items || {}; files = data.files || {}; drawList(); loadList();
      // A conversation opened before the snapshot came (from a notice): its whole thread, if the desk has it open.
      const open = talk.current();
      if (open && items[open]) talk.onItems(open, items[open]);
    },
    workspace(data) { if (data.files) files = data.files; },
    // A session in a terminal or the Claude app started or stopped working: the list reads it again.
    outside() { clearTimeout(outsideLook); outsideLook = setTimeout(loadList, 300); },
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
    const el = event.target.closest('.prow');
    if (!el) { shut(); return; }
    const row = shown[Number(el.dataset.n)];
    const button = event.target.closest('.act');
    if (button) { if (row && !button.disabled) act(button.dataset.act, row); return; }
    if (Date.now() - Number(el.dataset.swiped || 0) < 400) return;
    if (openRow) { shut(); return; }
    if (row && chosen) {
      if (chosen.has(row.id)) chosen.delete(row.id); else chosen.add(row.id);
      el.classList.toggle('chosen', chosen.has(row.id));
      drawPick();
      return;
    }
    if (row) openConv(row.id);
  });
  $('file-rows').addEventListener('click', (event) => { const el = event.target.closest('.prow'); if (el) openFile(Face.filesOf(files)[Number(el.dataset.n)]); });
  $('file-back').addEventListener('click', drawFiles);
  $('new-work').addEventListener('click', newWork);

  /** The bar of 選取: how many are chosen, and what can be done to them all in this category. */
  function drawPick() {
    const on = Boolean(chosen);
    $('view-list').classList.toggle('picking', on);
    $('pick-mode').textContent = on ? '完成' : '選取';
    $('pick-bar').hidden = !on;
    $('new-work').hidden = on;
    if (!on) return;
    const here = categoryOf();
    const acts = here.deleted ? [['restore', '放回來']]
      : here.key === 'closed' ? [['reopen', '放回'], ['delete', '刪除']]
        : [['read', '已讀'], ['close', '關閉'], ['delete', '刪除']];
    const none = chosen.size === 0;
    $('pick-count').textContent = none ? '點對話來選' : `已選 ${chosen.size} 個`;
    $('pick-all').textContent = shown.length && shown.every((row) => chosen.has(row.id)) ? '全不選' : '全選';
    $('pick-acts').innerHTML = acts.map(([key, label]) => `<button type="button" data-pick="${key}" class="${key}"${none ? ' disabled' : ''}>${label}</button>`).join('');
  }

  /** One thing done to every chosen row; the phone's own marks at once, the desk's (read, close) one by one. */
  async function pickDo(name) {
    const picked = shown.filter((row) => chosen.has(row.id));
    if (!picked.length) return;
    if (name === 'delete' && !root.confirm(`從清單刪除這 ${picked.length} 個對話？\n電腦上的對話不會被刪掉，在「已刪除」可以放回來。`)) return;
    const key = { close: 'closed', reopen: 'closed', delete: 'deleted', restore: 'deleted' }[name];
    if (key) {
      const next = { ...sort[key] };
      picked.forEach((row) => { if (name === 'close' || name === 'delete') next[row.id] = Date.now(); else delete next[row.id]; });
      sort = { ...sort, [key]: next };
      saveSort();
    }
    try {
      if (name === 'read') await Promise.all(picked.filter((row) => row.unreadAt > 0).map((row) => post('/api/read', { id: row.id })));
      if (name === 'close') await Promise.all(picked.filter((row) => row.kind === 'conv' && (row.open || row.kept)).map((row) => post('/api/close', { id: row.id })));
    } catch (err) { onNotice(err.message); }
    const said = { read: '標為已讀', close: '關閉', reopen: '放回全部', delete: '刪除', restore: '放回來' }[name];
    onNotice(`${picked.length} 個對話${said}了`);
    chosen = null;
    drawList();
    loadList();
  }
  $('pick-mode').addEventListener('click', () => { shut(); chosen = chosen ? null : new Set(); drawList(); });
  $('pick-all').addEventListener('click', () => {
    const all = shown.length && shown.every((row) => chosen.has(row.id));
    chosen = all ? new Set() : new Set(shown.map((row) => row.id));
    drawList();
  });
  $('pick-acts').addEventListener('click', (event) => { const button = event.target.closest('[data-pick]'); if (button && !button.disabled) pickDo(button.dataset.pick); });
  $('list-pick').addEventListener('click', () => pickFilter(lastAll));
  // The theme menu, top right of the list: 跟著手機 and every theme the desk has, the one in use ticked.
  async function pickTheme() {
    try { themeList = (await get('/api/themes')).themes || []; } catch (err) { onNotice(err.message); return; }
    const mine = picked();
    const use = (name) => { try { if (name) localStorage.setItem(THEME_KEY, name); else localStorage.removeItem(THEME_KEY); } catch { /* used now, not remembered */ } theme(); };
    const inUse = (name) => (mine ? name === doc.documentElement.dataset.theme : false);
    card.open({
      title: '配色',
      note: '只記在這支手機上。',
      actions: [{ label: `跟著手機的深淺色${mine ? '' : '　✓ 使用中'}`, run: () => use('') }]
        .concat(themeList.map((one) => ({ label: `${one.name}${one.own ? '（自己的）' : ''} · ${one.dark ? '暗' : '亮'}${inUse(one.name) ? '　✓ 使用中' : ''}`, run: () => use(one.name), swatch: (one.vars ? ['bg', 'fg', 'accent', 'green', 'yellow', 'red'].map((key) => one.vars[key]) : []) }))),
    });
  }
  $('theme-pick').addEventListener('click', pickTheme);
  get('/api/themes').then((data) => { themeList = data.themes || []; theme(); }).catch(() => {});
  $('tabs').addEventListener('click', (event) => {
    const button = event.target.closest('button[data-tab]');
    if (!button || button.disabled) return;
    show(button.dataset.tab);
    // 對話 is the home page: whatever category was picked, it comes back to 全部, at the top.
    if (button.dataset.tab === 'list') {
      if (filter !== 'all') setFilter('all');
      $('list-scroll').scrollTop = 0;
    }
  });
  // Pulled down at the top of the list, as a chat app: let go past the line and the list is read again.
  const PULL_PX = 70;
  let pull = null;
  const ptr = $('ptr');
  const setPull = (px, text) => {
    ptr.style.height = `${px}px`;
    $('rows').style.transform = '';
    $('ptr-text').textContent = text;
  };
  $('list-scroll').addEventListener('touchstart', (event) => {
    pull = $('list-scroll').scrollTop <= 0 ? { y: event.touches[0].clientY, px: 0 } : null;
  }, { passive: true });
  $('list-scroll').addEventListener('touchmove', (event) => {
    if (!pull) return;
    const dy = event.touches[0].clientY - pull.y;
    if (dy <= 0) { pull.px = 0; setPull(0, ''); return; }
    pull.px = Math.min(110, dy * 0.5);
    setPull(pull.px, pull.px >= PULL_PX ? '放開重新整理' : '下拉重新整理');
  }, { passive: true });
  $('list-scroll').addEventListener('touchend', async () => {
    if (!pull) return;
    const go = pull.px >= PULL_PX;
    pull = null;
    if (!go) { setPull(0, ''); return; }
    setPull(44, '更新中…');
    await loadList();
    setPull(0, '');
  });

  doc.querySelectorAll('.to-list').forEach((button) => button.addEventListener('click', () => show('list')));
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
  /**
   * A tap on a notice: into that conversation, the line to answer it ready under the finger. One the Claude App
   * runs is answered there, so it goes to the app.
   */
  async function openFromNotice(id) {
    if (!rows.length) await loadList();
    const row = rowOf(id);
    if (row && row.app) { root.location.href = row.app; return; }
    openConv(id);
    setTimeout(() => { if (!$('composer').hidden) $('say').focus(); }, 300);
  }
  root.FlaudePhonePush.create(doc, { get, post, onNotice, onOpen: openFromNotice });
  // Opened by a tap on a notice (public/phonesw.js): straight into that conversation.
  const fromNotice = root.FlaudePhonePush.convFromHash(root.location, root.history);
  if (fromNotice) openFromNotice(fromNotice); else show('list');
  root.addEventListener('hashchange', () => { const conv = root.FlaudePhonePush.convFromHash(root.location, root.history); if (conv) openFromNotice(conv); });
  connect();
})(self);
