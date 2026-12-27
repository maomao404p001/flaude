/**
 * How the phone's page looks, and its theme menu: the desk's (public/look.js, public/thememenu.js) for a finger.
 * A tap on a theme shows it at once on the page behind; 就用這個 keeps it, 還原 (or a tap outside) puts back what
 * was there; ‹ › step through its wallpapers. What is kept is kept in this phone's own browser. A theme copied or
 * a picture added goes to the computer's data folder, where the desk finds it too.
 */
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.FlaudePhoneLook = api;
})(typeof self !== 'undefined' ? self : this, function (root) {
  const need = (name, file) => (typeof require === 'function' ? require(file) : root[name]);
  const { pick, filterThemes, wallsOf, stepWall, swatchOf } = need('FlaudePalette', './palette.js');
  const THEME_KEY = 'flaude.phone.theme';
  const WALLS_KEY = 'flaude.phone.walls';
  const VARS = ['desk', 'bg', 'soft', 'line', 'faint', 'fg', 'mid', 'dim', 'accent', 'ask', 'red', 'yellow', 'green', 'ts', 'tl'];
  const MAX_PICTURE = 10 * 1024 * 1024;
  const KINDS = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];
  const escapeText = (text) => String(text).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

  const GROUPS = [
    { key: 'own', name: '自己的', has: (theme) => theme.own },
    { key: 'dark', name: '暗色', has: (theme) => !theme.own && theme.dark },
    { key: 'light', name: '亮色', has: (theme) => !theme.own && !theme.dark },
  ];
  const groupOf = (theme) => (GROUPS.find((one) => one.has(theme)) || GROUPS[1]).key;

  /**
   * The rows: follow the phone, then the themes and what can be done, each kind under a heading that opens. While
   * something is typed, only the themes that match, with no headings.
   * @param {string} open the group that is open, or ''
   */
  function rowsOf(themes, query, open = '') {
    const themeRows = (list) => list.map((theme) => ({ kind: 'theme', theme }));
    if (String(query || '').trim()) return themeRows(filterThemes(themes, query));
    const grouped = GROUPS.map((one) => ({ ...one, themes: themes.filter((theme) => groupOf(theme) === one.key) })).filter((one) => one.themes.length)
      .flatMap((one) => [{ kind: 'group', key: one.key, name: one.name, count: one.themes.length, open: open === one.key }].concat(open === one.key ? themeRows(one.themes) : []));
    const make = [{ kind: 'group', key: 'make', name: '做自己的', count: 0, open: open === 'make' }].concat(open === 'make' ? [{ kind: 'copy' }, { kind: 'wall' }] : []);
    return [{ kind: 'follow' }].concat(grouped, make);
  }

  /** The theme a choice comes to: '' (or one that is gone) is the phone's own light or dark. */
  const themeFor = (choice, prefersDark, themes) => (choice && !themes.length ? choice : pick(choice, prefersDark, themes.length ? themes.map((one) => one.name) : undefined));

  /** The wallpaper of a theme: the one chosen here ('' is the theme's own drawing), else its first picture, if it has any. */
  function wallFor(theme, walls) {
    const mine = walls[theme.name];
    return typeof mine === 'string' && wallsOf(theme).includes(mine) ? mine : (theme.walls || [])[0] || '';
  }

  function readWalls(text) {
    try {
      const kept = JSON.parse(text || '{}');
      return kept && typeof kept === 'object' && !Array.isArray(kept) ? kept : {};
    } catch { return {}; }
  }

  const stored = (key) => { try { return root.localStorage.getItem(key) || ''; } catch { return ''; } };
  const store = (key, value) => { try { if (value) root.localStorage.setItem(key, value); else root.localStorage.removeItem(key); } catch { /* used now, not remembered */ } };

  /** A picture as the base64 the server takes. */
  const base64Of = (file) => new Promise((resolve, reject) => {
    const reader = new root.FileReader();
    reader.onload = () => resolve(String(reader.result).replace(/^data:[^,]*,/, ''));
    reader.onerror = () => reject(new Error('讀不到這張圖'));
    reader.readAsDataURL(file);
  });

  /** What is shown and what is kept, and the page drawn in it. */
  function createLook(doc, { get, post }) {
    const $ = (id) => doc.getElementById(id);
    const html = doc.documentElement;
    const dark = root.matchMedia('(prefers-color-scheme: dark)');
    let themes = [];
    let kept = { theme: stored(THEME_KEY), walls: readWalls(stored(WALLS_KEY)) };
    let shown = kept;
    const nameOf = (state) => themeFor(state.theme, dark.matches, themes);
    const theme = () => themes.find((one) => one.name === nameOf(shown)) || { name: nameOf(shown), walls: [] };
    const wall = () => wallFor(theme(), shown.walls);

    function drawWall() {
      const now = theme();
      const canvas = $('phone-wall');
      const seen = root.getComputedStyle(html);
      const vars = Object.fromEntries(VARS.map((key) => [key, seen.getPropertyValue(`--${key}`).trim()]));
      const scale = Math.min(2, root.devicePixelRatio || 1);
      canvas.width = Math.round(root.innerWidth * scale);
      canvas.height = Math.round(root.innerHeight * scale);
      const ctx = canvas.getContext('2d');
      ctx.setTransform(scale, 0, 0, scale, 0, 0);
      root.FlaudeWall.paint(ctx, root.FlaudeWall.styleFor(now), vars, now.dark === undefined ? seen.colorScheme !== 'light' : now.dark, root.innerWidth, root.innerHeight);
      const src = wall() ? `/api/wallpaper?theme=${encodeURIComponent(now.name)}&file=${encodeURIComponent(wall())}` : '';
      const pic = $('phone-pic');
      if (pic.dataset.src !== src) { pic.dataset.src = src; if (src) pic.src = src; }
      pic.hidden = !src;
      doc.body.classList.toggle('pictured', Boolean(src));
      doc.querySelector('meta[name="theme-color"]').content = vars.bg;
    }

    function draw() {
      const now = theme();
      html.dataset.theme = now.name;
      // A theme copied since the page loaded is not in its stylesheet: the colours come from the list.
      VARS.forEach((key) => (now.vars ? html.style.setProperty(`--${key}`, now.vars[key]) : html.style.removeProperty(`--${key}`)));
      html.style.colorScheme = now.vars ? (now.dark ? 'dark' : 'light') : '';
      // A wallpaper this phone cannot draw leaves the plain ground; the page goes on.
      try { drawWall(); } catch { /* no wallpaper */ }
    }

    async function refresh() {
      themes = (await get('/api/themes')).themes || [];
      draw();
    }

    let waiting = 0;
    root.addEventListener('resize', () => { clearTimeout(waiting); waiting = setTimeout(draw, 150); });
    dark.addEventListener('change', draw);
    $('phone-pic').addEventListener('error', () => { $('phone-pic').hidden = true; doc.body.classList.remove('pictured'); });
    draw();
    refresh().catch(() => undefined);

    return {
      refresh,
      themes: () => themes,
      theme,
      wall,
      choice: () => shown.theme,
      kept: () => kept.theme,
      show: (name) => { shown = { ...shown, theme: name }; draw(); },
      step: (dir) => { shown = { ...shown, walls: { ...shown.walls, [theme().name]: stepWall(theme(), wall(), dir) } }; draw(); },
      keep: () => { kept = shown; store(THEME_KEY, kept.theme); store(WALLS_KEY, JSON.stringify(kept.walls)); },
      revert: () => { shown = kept; draw(); },
      /** A picture becomes a wallpaper of the theme shown, and that theme's wallpaper from now on, as on the desk. */
      async addWall(file) {
        if (!KINDS.includes(file.type)) throw new Error('桌布只收 png、jpg、gif、webp');
        if (file.size > MAX_PICTURE) throw new Error('這張圖太大（最多 10 MB）');
        const { name } = theme();
        const added = await post('/api/wallpaper', { theme: name, type: file.type, data: await base64Of(file) });
        const withIt = (state) => ({ ...state, walls: { ...state.walls, [name]: added.file } });
        shown = withIt(shown);
        kept = withIt(kept);
        store(WALLS_KEY, JSON.stringify(kept.walls));
        await refresh();
      },
    };
  }

  /** @param {{get:Function, post:Function}} deps */
  function create(doc, { get, post }) {
    const $ = (id) => doc.getElementById(id);
    const look = createLook(doc, { get, post });
    const find = $('look-find');
    let rows = [];
    let said = '';
    // One group open at a time: the one the theme shown is in, when the menu opens.
    let group = '';
    const groupShown = () => (look.choice() && look.theme().vars ? groupOf(look.theme()) : '');
    const isOpen = () => !$('look').hidden;
    const tick = (on) => `<span class="tk">${on ? '✓' : ''}</span>`;

    function rowHtml(row) {
      const shown = escapeText(look.theme().name);
      if (row.kind === 'follow') return `${tick(!look.kept())}<span class="rn">跟著手機的深淺色</span>`;
      if (row.kind === 'group') return `<span class="rn">${row.name}</span>${row.count ? `<span class="md">${row.count}</span>` : ''}<i class="caret"></i>`;
      if (row.kind === 'copy') return `<span class="tk">+</span><span class="rn">複製「${shown}」來改</span>`;
      if (row.kind === 'wall') return `<span class="tk">+</span><span class="rn">放一張自己的圖當桌布</span>`;
      const { theme } = row;
      return `${tick(theme.name === look.kept())}<span class="rn">${escapeText(theme.name)}</span><span class="md">${theme.dark ? '暗' : '亮'}</span>`
        + `<span class="sw">${swatchOf(theme).map((colour) => `<i data-c="${escapeText(colour)}"></i>`).join('')}</span>`;
    }
    const isShown = (row) => (row.kind === 'theme' ? row.theme.name === look.choice() : row.kind === 'follow' && !look.choice());

    function draw() {
      rows = rowsOf(look.themes(), find.value, group);
      $('look-rows').innerHTML = rows.length
        ? rows.map((row, n) => `<button type="button" class="lk${isShown(row) ? ' on' : ''}${row.kind === 'copy' || row.kind === 'wall' ? ' do' : ''}${row.kind === 'group' ? ` lg${row.open ? ' open' : ''}` : ''}" data-n="${n}"${row.kind === 'group' ? ` aria-expanded="${row.open}"` : ''}>${rowHtml(row)}</button>`).join('')
        : '<div class="none">沒有這個名字的配色。</div>';
      // The page allows no style written into its markup: each swatch is given its colour here.
      $('look-rows').querySelectorAll('.sw i').forEach((el) => { el.style.background = el.dataset.c; });
      const walls = wallsOf(look.theme());
      $('look-walls').hidden = walls.length < 2;
      $('look-wall-at').textContent = `桌布 ${walls.indexOf(look.wall()) + 1}/${walls.length}`;
      $('look-note').textContent = said;
      $('look-note').hidden = !said;
    }
    const toShown = () => { const on = $('look-rows').querySelector('.on'); if (on) on.scrollIntoView({ block: 'nearest' }); };

    function open() {
      $('look').hidden = false;
      find.value = '';
      said = '';
      group = groupShown();
      draw();
      toShown();
      // Not focused: that would bring the keyboard up over the list. A theme added on the computer shows now.
      look.refresh().then(() => { if (isOpen()) { group = group || groupShown(); draw(); toShown(); } }, (err) => { if (isOpen()) { said = err.message; draw(); } });
    }

    function close(keep) {
      if (!isOpen()) return;
      find.blur();
      $('look').hidden = true;
      if (keep) look.keep(); else look.revert();
    }

    async function copy() {
      try {
        const made = await post('/api/theme/copy', { name: look.theme().name });
        await look.refresh();
        if (!isOpen()) return;
        look.show(made.name);
        group = groupShown();
        said = `已複製到電腦上的 ${made.dir}。在電腦上改裡面的 colors.toml，再打開這張選單就看得到。`;
      } catch (err) { said = err.message; }
      if (isOpen()) { draw(); toShown(); }
    }

    $('look-rows').addEventListener('click', (event) => {
      const el = event.target.closest('.lk');
      const row = el && rows[Number(el.dataset.n)];
      if (!row) return;
      said = '';
      if (row.kind === 'group') { group = row.open ? '' : row.key; draw(); return; }
      if (row.kind === 'copy') { copy(); return; }
      if (row.kind === 'wall') { $('look-file').click(); return; }
      look.show(row.kind === 'theme' ? row.theme.name : '');
      draw();
    });
    $('look-file').addEventListener('change', async () => {
      const [file] = $('look-file').files;
      if (!file) return;
      said = '正在放上去…';
      draw();
      try { await look.addWall(file); said = '放上去了，已經換成這張。'; } catch (err) { said = err.message; }
      $('look-file').value = '';
      if (isOpen()) draw();
    });
    find.addEventListener('input', draw);
    find.addEventListener('keydown', (event) => { if (event.key === 'Enter' && !event.isComposing) find.blur(); });
    $('look-prev').addEventListener('click', () => { said = ''; look.step(-1); draw(); });
    $('look-next').addEventListener('click', () => { said = ''; look.step(1); draw(); });
    $('look-back').addEventListener('click', () => close(false));
    $('look-keep').addEventListener('click', () => close(true));
    $('look').addEventListener('click', (event) => { if (event.target === $('look')) close(false); });
    // The keyboard takes the bottom of the screen: the menu stays in what is left.
    const viewport = root.visualViewport;
    if (viewport) {
      const fit = () => { $('look').style.height = `${Math.round(viewport.height)}px`; };
      viewport.addEventListener('resize', fit);
      fit();
    }

    return { open, isOpen };
  }

  return { rowsOf, groupOf, themeFor, wallFor, readWalls, create };
});
