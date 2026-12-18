/**
 * Run before anything is drawn: the theme chosen in this browser is put on the page, so the moment between an
 * old page and a new one is in that theme's own desk colour and not the first theme's. public/look.js does the rest.
 */
(function () {
  let theme = '';
  try { theme = localStorage.getItem('flaude.theme') || ''; } catch { /* look.js picks one */ }
  if (theme) document.documentElement.dataset.theme = theme;
})();
