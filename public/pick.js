/**
 * The project picker: the folders this machine has worked in, most recent first, so starting work never
 * needs a path typed. Type to narrow, Enter to work there; a pasted path still works. The most recent
 * project is chosen to begin with, so Enter alone is "back to what I was doing".
 */
(function (root) {
  const { escapeHtml } = root.FlaudeMd;
  const { carryRows, keepAt, startRow, pathRow } = root.FlaudeProjects;
  const { ago, faceOf } = root.FlaudePreview;
  const { PICK_HINTS } = root.FlaudeKeys;

  // How long typing rests before a typed folder is looked up.
  const CHECK_MS = 150;

  function rowHtml(row, n, chosen, checked) {
    if (row.kind === 'new') {
      // Carrying a chat it has its own key (Alt+Shift+G); from Alt+Shift+Enter there is no chat to take along.
      const says = row.carry ? '建一個新資料夾，取個名字，帶過去做事' : '建一個新資料夾，取個名字，在裡面開一格做事';
      return `<div class="row fresh${chosen ? ' on' : ''}" role="option" data-n="${n}"><span class="face plain">+</span>`
        + `<div class="rb"><div class="rn">開新專案…</div><div class="ru">${says}</div></div>${row.carry ? '<div class="rr"><span class="dim">Alt+Shift+G</span></div>' : ''}</div>`;
    }
    if (row.kind === 'back') {
      return `<div class="row${chosen ? ' on' : ''}" role="option" data-n="${n}"><span class="face plain">↩</span>`
        + `<div class="rb"><div class="rn">帶回原本那一格：${escapeHtml(row.name)}</div><div class="ru">${escapeHtml(row.cwd)} · 同一場對話接著做，不另開</div></div></div>`;
    }
    if (row.kind === 'path') {
      const said = pathRow(row.cwd, checked);
      return `<div class="row${chosen ? ' on' : ''}${said.state === 'missing' ? ' gone' : ''}" role="option" data-n="${n}"><span class="face plain">${said.state === 'missing' ? '×' : '+'}</span>`
        + `<div class="rb"><div class="rn">${escapeHtml(said.words)}</div><div class="ru">${escapeHtml(row.cwd)}</div></div></div>`;
    }
    const side = !row.at && !row.count ? '' : `<div class="rr"><span class="ago dim">${escapeHtml(ago(row.at, Date.now()))} · ${Number(row.count)} 場</span></div>`;
    return `<div class="row${chosen ? ' on' : ''}${row.home ? ' quiet' : ''}" role="option" data-n="${n}"><span class="face plain">${escapeHtml(row.home ? '~' : faceOf(row.name))}</span>`
      + `<div class="rb"><div class="rn">${escapeHtml(row.name)}</div><div class="ru">${escapeHtml(row.cwd)}</div></div>${side}</div>`;
  }

  /** @param {{get:Function, onNotice:(message:string)=>void, onClose:()=>void}} deps */
  function create(doc, { get, onNotice, onClose }) {
    const $ = (id) => doc.getElementById(id);
    const find = $('pick-find');
    let all = [];
    let rows = [];
    let at = 0;
    let loaded = false;
    let onPick = null;
    let back = null;
    // 開新的…: offered as the first row when a chat's conclusion is carried; chosen, it opens the name sheet.
    let fresh = null;
    let carrying = false;
    // Typed folders and whether they are there, as the server said: {path: {ok, error}}.
    let checks = {};
    let checking = 0;

    const isOpen = () => !$('pick').hidden;

    // Enter alone goes to the latest project, after 開新專案; on a machine with none yet, to 開新專案 itself.
    const startAt = () => startRow({ fresh: Boolean(fresh), typed: find.value, projects: all, back: Boolean(back) });
    const rowsNow = () => (fresh && !find.value.trim() ? [{ kind: 'new', carry: carrying }] : []).concat(carryRows(all, find.value, back));

    function draw() {
      rows = rowsNow();
      at = Math.min(at, Math.max(0, rows.length - 1));
      const none = !loaded && !rows.length ? '正在找這台電腦做過事的專案…'
        : all.length === 0 ? '這台電腦還沒有在哪個專案裡做過事。貼上一個資料夾的路徑，就從那裡開始。' : '沒有符合的專案。貼上資料夾的路徑也可以。';
      $('pick-rows').innerHTML = rows.length ? rows.map((row, n) => rowHtml(row, n, n === at, checks[row.cwd] || null)).join('') : `<div class="none">${none}</div>`;
      const on = $('pick-rows').querySelector('.on');
      if (on) on.scrollIntoView({ block: 'nearest' });
    }

    function close() {
      if (!isOpen()) return;
      $('pick').hidden = true;
      onPick = null;
      fresh = null;
      onClose();
    }

    /**
     * @param {{title:string, onPick:(cwd:string, row:object)=>void, back?:object|null}} what the words on the frame, what to do
     *   with the folder chosen, the work conversation offered first when a chat goes back to where it came from, and what stands in the line to begin with
     */
    async function open({ title, onPick: then, back: first = null, fresh: onFresh = null, carry = true, typed = '' }) {
      onPick = then;
      carrying = carry;
      back = first;
      fresh = onFresh;
      $('pick-cap').textContent = title;
      $('pick').hidden = false;
      find.value = typed;
      at = startAt();
      draw();
      find.focus();
      try { all = (await get('/api/projects')).projects; } catch (err) { onNotice(err.message); }
      loaded = true;
      if (!isOpen()) return;
      // The list from last time was on screen meanwhile: what is chosen stays the same project.
      const chosen = rows[at] ? rows[at].cwd : '';
      // Nothing moved yet: the row Enter alone means (the way back, else the latest project), not 開新的….
      at = (back || fresh) && at <= startAt() ? startAt() : keepAt(rowsNow(), chosen, at);
      draw();
      if (typed) checkTyped();
    }

    /** A typed folder is asked about once typing rests; its row then says whether it is there. */
    function checkTyped() {
      clearTimeout(checking);
      const row = rows.find((one) => one.kind === 'path');
      if (!row || checks[row.cwd]) return;
      checking = setTimeout(async () => {
        try { checks = { ...checks, [row.cwd]: await get(`/api/isfolder?path=${encodeURIComponent(row.cwd)}`) }; } catch { return; }
        if (isOpen()) draw();
      }, CHECK_MS);
    }

    async function choose() {
      const row = rows[at];
      const then = onPick;
      const making = fresh;
      if (!row || !then) return;
      // A folder that is not there: Enter does nothing, the sheet stays with what he typed and its row says why.
      if (row.kind === 'path') {
        const said = checks[row.cwd] || await get(`/api/isfolder?path=${encodeURIComponent(row.cwd)}`).catch(() => null);
        checks = said ? { ...checks, [row.cwd]: said } : checks;
        if (said && !said.ok) { draw(); return; }
      }
      close();
      if (row.kind === 'new') making();
      else then(row.cwd, row);
    }

    /** @returns {boolean} whether the key was the picker's: while it is up, every key is */
    function onKey(event) {
      if (!isOpen()) return false;
      if (event.key === 'Escape') { if (find.value) { find.value = ''; at = startAt(); draw(); } else close(); return true; }
      if (event.key === 'Enter' && !event.isComposing) { choose(); return true; }
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        at = rows.length ? (at + (event.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length : 0;
        draw();
        return true;
      }
      // Typing goes to the line; an Alt key meant for the tiles behind goes nowhere.
      return event.altKey;
    }

    find.addEventListener('input', () => { at = startAt(); draw(); checkTyped(); });
    $('pick-rows').addEventListener('click', (event) => {
      const el = event.target.closest('.row');
      if (!el) return;
      at = Number(el.dataset.n);
      choose();
    });
    $('pick').addEventListener('mousedown', (event) => { if (event.target === $('pick')) close(); });
    $('pick-keys').innerHTML = PICK_HINTS.map(([keys, does]) => `<span><b>${escapeHtml(keys)}</b> ${escapeHtml(does)}</span>`).join('');

    return { open, close, isOpen, onKey };
  }

  root.FlaudePick = { create };
})(self);
