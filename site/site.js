/**
 * The site's only script: the theme (the OS's light or dark to begin with; a click on a name or a small tile
 * chooses one; T or Alt+T opens the menu in the middle, as in Flaude itself, where the arrows show a theme
 * before it is taken), the copy buttons, and the loops and the film, which play only while on screen.
 * The Flaude in the frame hears of a change through storage, and
 * this page hears of its. The words of the page do not need any of this.
 */
(function () {
  const { pick, next, isDark, PALETTES } = self.FlaudePalette;
  const KEY = 'flaude.theme';
  const names = PALETTES.map((palette) => palette.name);
  const read = () => { try { return localStorage.getItem(KEY) || ''; } catch { return ''; } };
  const prefersDark = () => self.matchMedia('(prefers-color-scheme: dark)').matches;
  const all = (selector) => Array.from(document.querySelectorAll(selector));
  const menu = document.getElementById('look');
  const rows = all('#look .tm');
  let theme = pick(read(), prefersDark());
  let shown = theme;

  /** @param {string} name the theme the page wears now, taken or only being looked at */
  function paint(name) {
    shown = name;
    document.documentElement.dataset.theme = name;
    document.documentElement.dataset.mode = isDark(name) ? 'dark' : 'light';
    all('.tn, .mini, .tm').forEach((el) => el.classList.toggle('on', el.dataset.pick === theme));
    rows.forEach((row) => row.classList.toggle('sel', row.dataset.pick === name));
  }

  function choose(name) {
    if (!names.includes(name)) return;
    theme = name;
    try { localStorage.setItem(KEY, theme); } catch { /* shown now, not remembered */ }
    paint(theme);
  }

  function open() {
    menu.hidden = false;
    paint(theme);
    const row = rows.find((one) => one.dataset.pick === theme);
    if (row) row.focus({ preventScroll: true });
  }
  /** @param {boolean} keep whether the theme being looked at is taken */
  function close(keep) {
    menu.hidden = true;
    if (keep) choose(shown); else paint(theme);
  }
  function look(back) {
    const name = next(shown, back);
    paint(name);
    const row = rows.find((one) => one.dataset.pick === name);
    if (row) row.focus({ preventScroll: true });
  }

  function copy(button) {
    if (!navigator.clipboard) return;
    // The button's own word is kept the first time, so a second click while it says "copied" does not keep that.
    if (!button.dataset.words) button.dataset.words = button.textContent;
    navigator.clipboard.writeText(button.dataset.copy).then(() => {
      button.textContent = button.dataset.done;
      setTimeout(() => { button.textContent = button.dataset.words; }, 1600);
    }, () => { /* the command is on the page to be selected by hand */ });
  }

  document.getElementById('palette').addEventListener('click', open);
  document.addEventListener('keydown', (event) => {
    if (event.ctrlKey || event.metaKey) return;
    if (!menu.hidden) {
      const act = { Escape: () => close(false), Enter: () => close(true), ArrowDown: () => look(false), ArrowUp: () => look(true) }[event.key];
      if (act) { event.preventDefault(); act(); }
      return;
    }
    if (event.code === 'KeyT' && !event.shiftKey) { event.preventDefault(); open(); }
  });
  document.addEventListener('click', (event) => {
    const picked = event.target.closest('[data-pick]');
    if (picked) { choose(picked.dataset.pick); if (!menu.hidden) close(true); return; }
    if (event.target === menu) { close(false); return; }
    const button = event.target.closest('.copy');
    if (button) copy(button);
  });
  rows.forEach((row) => row.addEventListener('mouseenter', () => { if (!menu.hidden) paint(row.dataset.pick); }));
  // The Flaude in the frame puts the caret in its own input when it starts. Until the visitor goes in (a click,
  // or Tab), the keys stay with this page: a T pressed while reading must not be typed into the demo.
  // (The why page has no live Flaude.)
  const frame = document.querySelector('.live iframe');
  const TAB_MS = 600;
  let inside = false;
  let tabbedAt = 0;
  if (frame) {
    frame.addEventListener('pointerenter', () => { inside = true; });
    frame.addEventListener('pointerleave', () => { inside = false; });
    document.addEventListener('keydown', (event) => { if (event.key === 'Tab') tabbedAt = Date.now(); });
    self.addEventListener('blur', () => setTimeout(() => {
      if (document.activeElement === frame && !inside && Date.now() - tabbedAt > TAB_MS) { frame.blur(); self.focus(); }
    }, 0));
  }
  // The film shows its controls only while it has the focus (a click or Tab); without script they stay.
  all('.film video').forEach((video) => {
    video.controls = false;
    video.addEventListener('focus', () => { video.controls = true; });
    video.addEventListener('blur', () => { video.controls = false; });
  });
  // The scenes' loops and the film play only while one is on screen, and not at all for a reader who asked for less motion:
  // then the first frame stands as a still.
  const loops = all('video.loop');
  const still = self.matchMedia('(prefers-reduced-motion: reduce)');
  if (loops.length && 'IntersectionObserver' in self) {
    const seen = new IntersectionObserver((entries) => entries.forEach(({ target, isIntersecting }) => {
      if (isIntersecting && !still.matches) target.play().catch(() => { /* the poster stays */ });
      else target.pause();
    }), { threshold: 0.35 });
    loops.forEach((video) => seen.observe(video));
  }
  // A theme changed inside the frame (Alt+T there) is followed out here.
  self.addEventListener('storage', (event) => { if (event.key === KEY && names.includes(event.newValue)) { theme = event.newValue; paint(theme); } });
  self.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { if (!read()) { theme = pick('', prefersDark()); paint(theme); } });
  paint(theme);
})();
