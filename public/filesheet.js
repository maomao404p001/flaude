/**
 * The file manager (Alt+X): every project on the list, rooted where his projects live. Each row says when Claude
 * last worked there and in how many conversations, its git state, and its size with the heavy parts named; the
 * top line counts them, those untouched for 90 days, their size and the free space. Read-only: it opens, never
 * deletes, moves or renames. What is not measured yet shows as … and is filled in as it arrives (lib/manager.js).
 *
 * Keys: type to narrow · ↑↓ · Enter work there · Shift+Enter a chat about it · Ctrl+Enter its README in a file
 * tile · Alt+C copy the path · Esc.
 */
(function (root) {
  const { escapeHtml } = root.FlaudeMd;
  const { faceOf } = root.FlaudePreview;
  const Face = root.FlaudeFmFace;
  // While something is still being measured the sheet asks again this often.
  const POLL_MS = 1000;
  // A move or a typed letter tells the server what he is looking at this soon after, not at the next poll.
  const LOOK_MS = 250;
  const FIRST_MAX = 30;
  const KEYS = [['↑↓', '選'], ['Enter', '到這裡做事'], ['Shift+Enter', '聊這個專案'], ['Ctrl+Enter', '打開 README'], ['Alt+C', '複製路徑'], ['Esc', '離開']];

  /** Under the name only a folder that is not the main root (which the sheet's title already says). */
  function whereOf(row, main) {
    const sep = main ? row.cwd[main.length] : '';
    const under = (sep === '\\' || sep === '/') && row.cwd.slice(0, main.length).toLowerCase() === main.toLowerCase();
    return under ? '' : row.cwd;
  }

  function rowHtml(row, n, chosen, now, main) {
    const where = whereOf(row, main);
    const claude = row.at ? `${Face.ago(row.at, now)} · ${row.count} 場` : '沒用 Claude 做過';
    const git = Face.gitWords(row.git);
    return `<div class="row${chosen ? ' on' : ''}${Face.untouched(row, now) ? ' quiet' : ''}" role="option" data-n="${n}"><span class="face plain">${escapeHtml(faceOf(row.name))}</span>`
      + `<div class="rb"><div class="rn">${escapeHtml(row.name)}</div>${where ? `<div class="ru">${escapeHtml(where)}</div>` : ''}</div>`
      + `<div class="fm-c dim">${escapeHtml(claude)}</div><div class="fm-g${row.git && (row.git.dirty || row.git.ahead) ? ' busy' : ''}${row.git && !row.git.none && !row.git.remote ? ' lone' : ''}">${escapeHtml(git)}</div>`
      + `<div class="fm-s">${escapeHtml(Face.sizeWords(row.size))}</div></div>`;
  }

  /** The folders the projects stand in, most used first: where "his projects live". */
  function rootsOf(rows) {
    const counts = {};
    rows.forEach((row) => { const parent = row.cwd.replace(/[\\/][^\\/]+[\\/]?$/, ''); counts[parent] = (counts[parent] || 0) + 1; });
    return Object.entries(counts).sort((a, b) => b[1] - a[1]).map(([dir]) => dir);
  }

  /**
   * @param {Document} doc
   * @param {{get:Function, post:Function, onNotice:(message:string, good?:boolean)=>void, onClose:()=>void,
   *   onChat:(row:object)=>void}} deps
   */
  function create(doc, { get, post, onNotice, onClose, onChat }) {
    const $ = (id) => doc.getElementById(id);
    const find = $('fm-find');
    let all = [];
    let free = {};
    let rows = [];
    let at = 0;
    let timer = null;
    let opened = 0;
    // Whether the server has answered since the sheet opened: before that, no rows means "not yet", not "none".
    let loaded = false;

    const isOpen = () => !$('fm').hidden;

    function draw() {
      const now = Date.now();
      rows = Face.filterRows(all, find.value);
      at = Math.min(at, Math.max(0, rows.length - 1));
      $('fm-top').textContent = all.length ? Face.topLine(all, free, now) : '';
      const roots = rootsOf(all);
      $('fm-cap').textContent = roots.length ? `檔案 · ${roots.slice(0, 2).join(' · ')}` : '檔案';
      $('fm-rows').innerHTML = rows.length ? rows.map((row, n) => rowHtml(row, n, n === at, now, roots[0])).join('')
        : `<div class="none">${escapeHtml(Face.noneWords({ loaded, total: all.length }))}</div>`;
      const on = $('fm-rows').querySelector('.row.on');
      if (on) on.scrollIntoView({ block: 'nearest' });
    }

    /** The rows he is looking at (the one under the cursor, then those matching what he typed), to be measured next. */
    function looked() {
      const typed = find.value.trim();
      const chosen = rows[at] ? [rows[at]] : [];
      const matching = typed ? rows.slice(0, FIRST_MAX) : [];
      return chosen.concat(matching.filter((row) => row !== rows[at])).filter((row) => !row.size || !row.size.done).map((row) => row.cwd);
    }

    async function load() {
      clearTimeout(timer);
      const query = looked().map((cwd) => `first=${encodeURIComponent(cwd)}`).join('&');
      let answer;
      try { answer = await get(`/api/manager${query ? `?${query}` : ''}`); } catch (err) { onNotice(err.message); return; }
      if (!isOpen()) return;
      loaded = true;
      all = answer.rows;
      free = answer.free;
      draw();
      // The time from the key to the rows on the screen, for measuring (docs/design.md).
      if (opened) { $('fm').dataset.firstPaintMs = String(Math.round(performance.now() - opened)); opened = 0; }
      clearTimeout(timer);
      if (answer.pending) timer = setTimeout(load, POLL_MS);
    }

    function open() {
      opened = performance.now();
      find.value = '';
      at = 0;
      loaded = false;
      $('fm-keys').innerHTML = KEYS.map(([keys, does]) => `<span><b>${escapeHtml(keys)}</b> ${escapeHtml(does)}</span>`).join('');
      $('fm').hidden = false;
      draw();
      find.focus();
      load();
    }

    function close() {
      if (!isOpen()) return;
      clearTimeout(timer);
      $('fm').hidden = true;
      onClose();
    }

    /** Its README (or CLAUDE.md, or package.json) in a file tile, as found when it was measured. */
    function readme(row) {
      if (!row.readme) { onNotice(row.size && row.size.done ? `${row.name} 裡沒有 README` : `${row.name} 還在看，等一下再按`); return; }
      close();
      post('/api/file/open', { path: row.readme }).catch((err) => onNotice(err.message));
    }

    function act(event) {
      const row = rows[at];
      if (!row) return;
      if (event.key === 'Enter' && event.ctrlKey) { readme(row); return; }
      if (event.key === 'Enter' && event.shiftKey) { close(); onChat(row); return; }
      if (event.key === 'Enter') {
        close();
        post('/api/new', { cwd: row.cwd }).then(() => onNotice(''), (err) => onNotice(err.message));
        return;
      }
      // Alt+C: the path, for pasting elsewhere.
      navigator.clipboard.writeText(row.cwd).then(() => onNotice(`已複製 ${row.cwd}`, true), () => onNotice('複製不了'));
    }

    /** @returns {boolean} whether the key was the sheet's: while it is up, every key is */
    function onKey(event) {
      if (!isOpen()) return false;
      if (event.key === 'Escape') { close(); return true; }
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        if (rows.length) at = (at + (event.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length;
        draw();
        lookSoon();
        return true;
      }
      if (event.key === 'Enter' || (event.altKey && event.code === 'KeyC')) { act(event); return true; }
      // Typing goes to the search line; an Alt key meant for the tiles behind goes nowhere.
      return event.altKey;
    }

    function lookSoon() {
      const row = rows[at];
      if (!all.length || (row && row.size && row.size.done && !find.value.trim())) return;
      clearTimeout(timer);
      timer = setTimeout(load, LOOK_MS);
    }

    find.addEventListener('input', () => { at = 0; draw(); lookSoon(); });
    $('fm-rows').addEventListener('click', (event) => {
      const el = event.target.closest('.row');
      if (!el) return;
      at = Number(el.dataset.n);
      act({ key: 'Enter' });
    });
    $('fm').addEventListener('mousedown', (event) => { if (event.target === $('fm')) close(); });

    return { open, close, isOpen, onKey };
  }

  root.FlaudeFileSheet = { create, rootsOf, whereOf };
})(self);
