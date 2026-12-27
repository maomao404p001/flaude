/**
 * Palettes, named after Omarchy's themes. The colours themselves are in the theme folders (themes/, and a
 * person's own in the data folder); the page is told about them by the server. This is the list the page
 * knows before it has asked, how a choice is made within a list, and the colour of a tile.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.FlaudePalette = api;
})(typeof self !== 'undefined' ? self : this, function () {
  // The themes Flaude comes with, in the order the server lists them: dark ones first, each by name.
  const PALETTES = [
    { name: 'tokyo-night', dark: true },
    { name: 'catppuccin', dark: true },
    { name: 'everforest', dark: true },
    { name: 'gruvbox', dark: true },
    { name: 'kanagawa', dark: true },
    { name: 'matte-black', dark: true },
    { name: 'nord', dark: true },
    { name: 'rose-pine', dark: true },
    { name: 'terminal', dark: true },
    { name: 'catppuccin-latte', dark: false },
    { name: 'everforest-light', dark: false },
    { name: 'flexoki-light', dark: false },
    { name: 'rose-pine-dawn', dark: false },
  ];
  const NAMES = PALETTES.map((p) => p.name);
  const SWATCH = ['bg', 'fg', 'accent', 'ask', 'red', 'yellow', 'green'];
  const LIGHT_WORDS = ['light', '亮', '淺'];
  const DARK_WORDS = ['dark', '暗', '深'];

  /** @param {string} saved the remembered choice, or ''  @param {boolean} prefersDark what the OS says  @param {string[]} [names] the themes there are */
  function pick(saved, prefersDark, names = NAMES) {
    if (names.includes(saved)) return saved;
    const usual = prefersDark ? 'tokyo-night' : 'catppuccin-latte';
    return names.includes(usual) ? usual : names[0];
  }

  /** Before the list of themes has come: what was remembered is taken at its word, one of the person's own included. */
  const startWith = (saved, prefersDark) => saved || pick('', prefersDark);

  function next(current, back, names = NAMES) {
    const at = Math.max(0, names.indexOf(current));
    return names[(at + (back ? -1 : 1) + names.length) % names.length];
  }

  const isDark = (name) => (PALETTES.find((p) => p.name === name) || PALETTES[0]).dark;

  /** The themes whose name has what was typed in it; "light" and "dark" (亮, 暗) ask for those. */
  function filterThemes(themes, query) {
    const asked = String(query || '').trim().toLowerCase();
    if (!asked) return themes;
    if (LIGHT_WORDS.includes(asked)) return themes.filter((theme) => !theme.dark);
    if (DARK_WORDS.includes(asked)) return themes.filter((theme) => theme.dark);
    return themes.filter((theme) => theme.name.includes(asked));
  }

  /** A theme's wallpapers: the one the page draws ('') first, then its pictures. */
  const wallsOf = (theme) => [''].concat((theme && theme.walls) || []);

  /** @param {string} current the wallpaper shown  @param {number} dir 1 the next one, -1 the one before */
  function stepWall(theme, current, dir) {
    const walls = wallsOf(theme);
    const at = Math.max(0, walls.indexOf(current));
    return walls[(at + dir + walls.length) % walls.length];
  }

  /** The few colours that tell one theme from another, for a row of swatches. */
  const swatchOf = (theme) => (theme && theme.vars ? SWATCH.map((key) => theme.vars[key]) : []);

  /** Slots step round the colour wheel by the golden angle, which keeps any run of them well apart. */
  function hueOf(slot) {
    return ((Number(slot) || 0) * 137.508 + 200) % 360;
  }

  return { PALETTES, pick, startWith, next, isDark, filterThemes, wallsOf, stepWall, swatchOf, hueOf };
});
