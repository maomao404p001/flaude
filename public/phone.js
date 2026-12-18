/**
 * Flaude on a paired phone (lib/remote.js serves this page there instead of the desk's): one thing at a time.
 * The list is home; a conversation fills the screen; a tab bar at the bottom goes between the list, the
 * conversation, the files open on the desk, and more. A swipe to the right goes back to the list.
 */
(function (root) {
  const doc = root.document;
  const Face = root.FlaudePhoneFace;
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

  function rowHtml(row, n, now) {
    const state = Face.rowState(row);
    const said = row.reply || row.said || row.doing || '';
    return `<button type="button" class="prow" data-n="${n}"><span class="row-top"><b>${escapeText(row.name || '')}</b><span class="row-when">${escapeText(Face.when(row.at, now))}</span></span>`
      + `<span class="row-bottom">${state.word ? `<span class="row-state ${state.tone}">${escapeText(state.word)}</span>` : ''}<span class="row-said">${escapeText(said)}</span></span></button>`;
  }

  function drawList() {
    const now = Date.now();
    $('rows').innerHTML = rows.length ? rows.map((row, n) => rowHtml({ ...row, ...(convs[row.id] || {}) }, n, now)).join('') : '<p class="none">還沒有對話。按右上角的 + 在一個專案裡開一格。</p>';
  }

  async function loadList() {
    try { rows = (await get('/api/list')).rows || []; drawList(); } catch (err) { onNotice(err.message); }
  }

  function openConv(id) {
    talk.open(id);
    show('thread');
  }

  /** + : a work tile in one of his projects (on the desk too), then into it. */
  async function newWork() {
    try {
      const found = (await get('/api/projects')).projects || [];
      if (!found.length) { onNotice('這台電腦上還沒有專案'); return; }
      card.open({ title: '在哪個專案做事', actions: found.slice(0, 12).map((one) => ({ label: one.name, run: () => post('/api/new', { cwd: one.cwd }).then((made) => { loadList(); openConv(made.id); }, (err) => onNotice(err.message)) })) });
    } catch (err) { onNotice(err.message); }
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

  $('rows').addEventListener('click', (event) => { const el = event.target.closest('.prow'); if (el) openConv(rows[Number(el.dataset.n)].id); });
  $('file-rows').addEventListener('click', (event) => { const el = event.target.closest('.prow'); if (el) openFile(Face.filesOf(files)[Number(el.dataset.n)]); });
  $('file-back').addEventListener('click', drawFiles);
  $('new-work').addEventListener('click', newWork);
  $('tabs').addEventListener('click', (event) => { const button = event.target.closest('button[data-tab]'); if (button && !button.disabled) show(button.dataset.tab); });
  root.FlaudePhoneCard.onSwipe($('view-thread'), (way) => { if (way === 'back') show('list'); });
  root.FlaudePhoneCard.onSwipe($('file-view'), (way) => { if (way === 'back') drawFiles(); });

  // The desk's items of a conversation open in a tile there: the whole thread, not only its last exchange.
  root.FlaudePhone = { itemsOf: (id) => items[id] || null };
  root.FlaudePhonePush.create(doc, { get, post, onNotice, onOpen: openConv });
  // Opened by a tap on a notice (public/phonesw.js): straight into that conversation.
  const fromNotice = root.FlaudePhonePush.convFromHash(root.location, root.history);
  if (fromNotice) openConv(fromNotice); else show('list');
  root.addEventListener('hashchange', () => { const conv = root.FlaudePhonePush.convFromHash(root.location, root.history); if (conv) openConv(conv); });
  connect();
})(self);
