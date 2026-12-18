/**
 * The site's pages, as functions of their text: every word a visitor reads comes from site/text/<lang>.json,
 * and a page is whole without JavaScript.
 *
 * The home page shows the thing and lets you play: the mark and his first line with the line to install; the
 * film of Flaude at work, large; the live Flaude to try; installing; then what it does, the themes, the keys
 * and the questions. Why it was made (three turning points, each a run of scenes recorded from the real page)
 * is a page of its own, linked from the bar, quieter.
 *
 * Headlines are his words, not ours: COPY says which are his lines (verbatim) and which are places he is to
 * fill; the page marks them with data-copy so they can be found and changed.
 */
const Mark = require('../public/mark.js');

const escapeHtml = (text) => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const FIGURES = {
  modes: [
    '┌─ chat ─────────────────┐            ┌─ work ──────────────────┐',
    '│ no rules, no tools     │   Alt+G    │ your rules, hooks, MCP  │',
    '│ reads files, searches  │ ─────────▶ │ edits files, runs cmds  │',
    '│ ~7k a sentence         │  ~400 ch.  │ 80k+ a sentence         │',
    '└────────────────────────┘            └─────────────────────────┘',
  ],
  back: [
    '┌─ work: webshop ────────┐            ┌─ chat ──────────────────┐',
    '│ * editing checkout.js  │   Alt+G    │ > keep the old API?     │',
    '│   writes where it      │ ─────────▶ │ o no: one version only  │',
    '│   stands               │ ◀───────── │                         │',
    '│ > carry on: one API    │   Alt+G    │ ~7k a sentence          │',
    '└────────────────────────┘            └─────────────────────────┘',
  ],
  asks: [
    '┌─ webshop ───────────────────────────────────────────────────┐',
    '│ * Bash  npm run deploy                                      │',
    '│ ? allow this?                                               │',
    '│   1 yes     2 no     or type what to do instead             │',
    '├─────────────────────────────────────────────────────────────┤',
    '│ > /mo                          > look at @src/ch            │',
    '│   /model    choose a model       src/chat.js                │',
    '│   /compact  make it lighter      src/checkout/cart.js       │',
    '└─────────────────────────────────────────────────────────────┘',
  ],
};
const MODES = FIGURES.modes;

/** The feature sections in the order they are read: a screenshot or a figure each, and where in the manual it goes on. */
const FEATURES = [
  { id: 'inbox', shot: 'list.png', size: [1600, 1000], anchor: 'keys' },
  { id: 'day', shot: 'today.png', size: [1280, 800], anchor: 'day' },
  { id: 'modes', fig: 'modes', anchor: 'how', note: true },
  { id: 'back', fig: 'back', anchor: 'day' },
  { id: 'asks', fig: 'asks', anchor: 'keys' },
  { id: 'more', anchor: '' },
];
const COMMANDS = (command, repo) => [command, `${command} start`, `git clone ${repo}`];

/**
 * The three turning points and their scenes, in order, on the why page. A scene is a short loop recorded from
 * the real page (assets/scenes/<id>.webm, its first frame <id>.png for a reader without motion or script), or,
 * for the terminal, a figure drawn from the words in the text.
 */
const ACTS = [
  { id: 'blind', scenes: ['terminal'] },
  { id: 'eyes', scenes: ['html', 'monkey', 'send', 'tests'] },
  { id: 'os', scenes: ['tiles', 'file', 'disk', 'door', 'themes'] },
];
const SCENE_SIZE = [1024, 600];
// The film on the home page (assets/video/): 22 seconds, silent, made from the real page.
const FILM = { size: [1920, 1080], webm: 'video/brag-web.webm', mp4: 'video/brag-web.mp4', poster: 'video/brag.jpg' };

/**
 * Whose words each headline is: 'his' is a line of the owner's, used as he said it (the English is a translation
 * for him to check); 'owner' is a plain placeholder he is to replace with a line of his own.
 */
const COPY = { 'hero.h1': 'his', 'acts.0.h2': 'owner', 'acts.1.h2': 'owner', 'acts.2.h2': 'owner', 'turn.h2': 'his' };
// Which page each headline stands on.
const HOME_COPY = ['hero.h1'];

/** What both pages are made of: the words, the links, the small parts. */
function partsOf(t, { repo, home: homeDir = '' }) {
  const e = escapeHtml;
  const blob = `${repo}/blob/master/`;
  const manual = (anchor) => `${blob}${t.readme}${anchor ? `#${t.anchors[anchor]}` : ''}`;
  const cmd = (line) => `<div class="cmd"><span class="prompt">$</span><code>${e(line)}</code><button type="button" class="copy" data-copy="${e(line)}" data-done="${e(t.hero.copied)}">${e(t.hero.copy)}</button></div>`;
  const more = (href, words) => `<a class="more" href="${e(href)}">${e(words)}</a>`;
  const small = (rows, cls) => `<span class="mark ${cls}" role="img" aria-label="Flaude"><pre class="md">${rows.join('\n')}</pre><pre class="ms">${rows.join('\n')}</pre></span>`;
  const cols = (list) => `<div class="cols">${list.map(([title, body]) => `<div><h3>${e(title)}</h3><p>${e(body)}</p></div>`).join('')}</div>`;
  const copyOf = (key) => (COPY[key] ? ` data-copy="${COPY[key]}"` : '');
  /** A section opens with the notched rule and its name, then the heading, one sentence, and the way on. */
  const section = (id, part, href, body, cls = '', copyKey = '') => `<section id="${id}"${cls ? ` class="${cls}"` : ''}><div class="wrap">
  <div class="rule" aria-hidden="true"><span>${e(part.label)}</span></div>
  <div class="head"><div><h2${copyOf(copyKey)}>${e(part.h2)}</h2>${part.sub ? `<p class="sub">${e(part.sub)}</p>` : ''}</div>${href ? more(href, part.link) : ''}</div>
  ${body}
</div></section>`;
  // This language's home page and its places, from either page ('' on the home page, '../' from why/).
  const home = (hash) => `${homeDir}${hash}`;
  const why = `${homeDir}why/`;
  return { e, blob, manual, cmd, more, small, cols, copyOf, section, home, why };
}

/**
 * The document around a page's main part: the head, the bar, the footer, the theme menu.
 * @param {string} main  @param {{title:string, description:string, here:string}} page here: 'home' or 'why'
 */
function frame(t, opts, parts, main, page) {
  const { base, otherHref, repo, command, themes } = opts;
  const { e, blob, manual, cmd, small, home, why } = parts;
  const nav = [['why', why], ['demo', home('#demo')], ['features', home('#inbox')], ['keys', home('#keys')], ['manual', manual('')]]
    .map(([id, href]) => `<a href="${e(href)}"${id === page.here ? ' aria-current="page"' : ''}>${e(t.nav[id])}</a>`).join('');
  const word = (theme) => (theme.dark ? t.themes.dark : t.themes.light);
  const rows = themes.map((theme) => `<li><button type="button" class="tm" data-pick="${e(theme.name)}"><span class="ck">✓</span><b>${e(theme.name)}</b><i>${e(word(theme))}</i>`
    + `<span class="sw" data-theme="${e(theme.name)}"><i></i><i></i><i></i><i></i><i></i><i></i><i></i></span></button></li>`).join('');
  const list = (title, links) => `<div><h3>${e(title)}</h3>${links.map(([words, href]) => `<a href="${e(href)}">${e(words)}</a>`).join('')}</div>`;
  return `<!DOCTYPE html>
<html lang="${e(t.lang)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>${e(page.title)}</title>
<meta name="description" content="${e(page.description)}">
<meta property="og:title" content="${e(page.title)}">
<meta property="og:description" content="${e(page.description)}">
<meta property="og:image" content="${base}assets/video/brag.jpg">
<link rel="icon" type="image/svg+xml" href="${base}favicon.svg">
<link rel="alternate icon" href="${base}favicon.ico" sizes="32x32">
<link rel="stylesheet" href="${base}demo/fonts.css">
<link rel="stylesheet" href="${base}demo/themes.css">
<link rel="stylesheet" href="${base}site.css">
<noscript><link rel="stylesheet" href="${base}noscript.css"></noscript>
</head>
<body class="${page.here}">
<a class="skip" href="${page.here === 'home' ? '#demo' : '#main'}">${e(t.nav.skip)}</a>
<header id="top"><div class="wrap">
  <a class="brand" href="${e(home('#home'))}">${small(Mark.COMPACT, 'tiny')}</a>
  <nav>${nav}</nav>
  <span class="right"><button type="button" id="palette" title="T">${e(t.nav.theme)} <kbd>T</kbd></button><a class="lang" href="${e(otherHref)}">${e(t.nav.other)}</a><a href="${e(repo)}">GitHub</a><a class="btn solid" href="${e(home('#install'))}">${e(t.nav.install)}</a></span>
</div></header>
<main id="main">
${main}
</main>
<footer><div class="wrap">
  <div class="about"><a href="${e(home('#home'))}">${small(Mark.COMPACT, 'low')}</a><p>${e(t.foot.tagline)}</p>${cmd(command)}</div>
  ${list(t.foot.explore, [[t.nav.why, why], [t.nav.demo, home('#demo')], [t.nav.install, home('#install')], [t.nav.features, home('#inbox')], [t.themes.label, home('#themes')], [t.nav.keys, home('#keys')], [t.faq.h2, home('#faq')]])}
  ${list(t.foot.manual, [[t.foot.readme, manual('')], [t.foot.themesDoc, `${blob}docs/themes.md`], [t.foot.design, `${blob}docs/design.md`]])}
  ${list(t.foot.project, [[t.foot.github, repo], [t.foot.issues, `${repo}/issues`], [t.foot.license, `${blob}LICENSE`], [t.nav.other, otherHref]])}
  <p class="small">${e(t.foot.disclaimer)}</p>
  <p class="small">${e(t.foot.fonts)}</p>
</div></footer>
<div class="veil" id="look" hidden><div class="sheet" role="dialog" aria-label="${e(t.themes.label)}">
  <h2 class="cap">${e(t.themes.label)}</h2>
  <ul>${rows}</ul>
  <p class="foot">${e(t.themes.hint)}</p>
</div></div>
<script src="${base}demo/palette.js"></script>
<script src="${base}site.js"></script>
</body>
</html>
`;
}

/**
 * The home page.
 * @param {object} t the page's text in one language (site/text/*.json)
 * @param {{base:string, home?:string, otherHref:string, repo:string, command:string, themes:Array<{name:string, dark:boolean}>, demoLang:string}} opts
 *   base: the way from this page to the site's root ('' or '../'); home: the way to this language's home page ('' here)
 * @returns {string} the whole document
 */
function render(t, opts) {
  const { base, repo, command, themes, demoLang } = opts;
  const parts = partsOf(t, opts);
  const { e, blob, manual, cmd, cols, copyOf, section } = parts;
  const demoSrc = `${base}demo/index.html${demoLang === 'en' ? '?lang=en' : ''}`;
  // The frame on the page gets a scene made for its width (two tiles); the busy one is for the full page.
  const demoFrame = `${base}demo/index.html?view=embed${demoLang === 'en' ? '&lang=en' : ''}`;
  const fig = (name) => `<pre class="fig" aria-hidden="true">${e(FIGURES[name].join('\n'))}</pre>`;
  const shot = (file, [w, h], alt) => `<img class="screen" src="${base}assets/${file}" width="${w}" height="${h}" alt="${e(alt)}" loading="lazy">`;
  const features = FEATURES.map((feature) => {
    const part = t.features[feature.id];
    const stage = feature.shot ? shot(feature.shot, feature.size, part.alt) : feature.fig ? fig(feature.fig) : '';
    const note = feature.note ? `<p class="note">${e(t.figNote)}</p>` : '';
    const also = part.also ? cols(part.also).replace('class="cols"', 'class="cols also"') : '';
    return section(feature.id, part, manual(feature.anchor), `${stage}${cols(part.cols)}${also}${note}`);
  }).join('\n');
  const lines = COMMANDS(command, repo);
  // One line to install, big; the other two ways folded under it.
  const card = (one, i) => `<div class="card"><h3>${e(one.t)}<span>${e(one.tag)}</span></h3><p>${e(one.b)}</p>${cmd(lines[i])}</div>`;
  const cards = `<div class="one">${card(t.install.cards[0], 0)}</div>`
    + `<details class="others"><summary>${e(t.install.more)}</summary><div class="cards">${t.install.cards.slice(1).map((one, i) => card(one, i + 1)).join('')}</div></details>`;
  const names = themes.map((theme) => `<button type="button" class="tn" data-pick="${e(theme.name)}">${e(theme.name)}</button>`).join('<i>/</i>');
  // A theme's colours reach whatever carries its name (demo/themes.css), so each small tile is drawn in its own.
  const minis = themes.map((theme) => `<button type="button" class="mini" data-pick="${e(theme.name)}" data-theme="${e(theme.name)}" title="${e(theme.name)}">`
    + `<span class="mc">${e(theme.name)}</span><span class="ml q"></span><span class="ml a"></span><span class="ml b"></span><span class="ml c"></span></button>`).join('');
  const keyChips = t.demo.keys.map(([key, does]) => `<span><kbd>${e(key)}</kbd>${e(does)}</span>`).join('');
  const keys = t.keys.rows.map(([key, does]) => `<dt><kbd>${e(key)}</kbd></dt><dd>${e(does)}</dd>`).join('');
  const faq = t.faq.items.map(([q, a]) => `<div><dt>${e(q)}</dt><dd>${e(a)}</dd></div>`).join('');
  const [fw, fh] = FILM.size;
  // The film: muted, looping, inline; it plays only while it is on screen, and never for a reader who asked for
  // less motion (site.js). Its controls show only while it has the focus; without script they are always there.
  const film = `<section class="film" id="film"><div class="wrap">
  <video class="screen loop" muted loop playsinline controls preload="metadata" tabindex="0" width="${fw}" height="${fh}" poster="${base}assets/${FILM.poster}" aria-label="${e(t.video.alt)}">`
    + `<source src="${base}assets/${FILM.webm}" type="video/webm"><source src="${base}assets/${FILM.mp4}" type="video/mp4"></video>
</div></section>`;
  const main = `<section class="hero" id="home">
  ${Mark.html()}
  <h1${copyOf('hero.h1')}>${e(t.hero.h1)}</h1>
  <p class="sub">${t.hero.sub.map((line) => `<span>${e(line)}</span>`).join('')}</p>
  <div class="get">${cmd(command)}</div>
  <p class="acts"><a class="btn" href="#demo">${e(t.hero.try)}</a></p>
  <a class="down" href="#film" aria-label="${e(t.video.alt)}"></a>
</section>
${film}
${section('demo', t.demo, demoSrc, `<div class="live">
    <iframe src="${demoFrame}" title="Flaude" loading="lazy"></iframe>
    <img class="shot d" src="${base}assets/hero-dark.png" width="1600" height="900" alt="${e(t.demo.alt)}" loading="lazy">
    <img class="shot l" src="${base}assets/hero-light.png" width="1600" height="900" alt="${e(t.demo.alt)}" loading="lazy">
  </div>
  <p class="chips">${keyChips}</p>
  <p class="note narrow">${e(t.demo.small)}</p>`, 'stage')}
${section('install', t.install, manual('run'), `${cards}<p class="note">${e(t.install.note)}</p>`)}
${features}
${section('themes', t.themes, `${blob}docs/themes.md`, `<p class="names">${names}</p>
  <div class="minis">${minis}</div>
  ${cols(t.themes.cols)}`)}
${section('keys', t.keys, manual('keys'), `<dl class="keys">${keys}</dl>`)}
${section('faq', t.faq, '', `<dl class="faq">${faq}</dl>`)}`;
  return frame(t, opts, parts, main, { here: 'home', title: t.title, description: t.description });
}

/**
 * The why page: the three turning points, each a run of scenes, and his line at the end with the way back to
 * trying it.
 * @param {object} t  @param {object} opts as render's, base being the way to the site's root from why/
 */
function renderWhy(t, opts) {
  const { base } = opts;
  const parts = partsOf(t, opts);
  const { e, copyOf, section, home } = parts;
  /** One scene: its line, then its picture; a loop plays only while it is in view (site.js), and never without motion. */
  const scene = (id, part) => {
    const [w, h] = SCENE_SIZE;
    const media = part.fig ? `<pre class="fig term" role="img" aria-label="${e(part.alt)}">${e(part.fig.join('\n'))}</pre>`
      : `<video class="screen loop" muted loop playsinline preload="none" width="${w}" height="${h}" poster="${base}assets/scenes/${id}.png" aria-label="${e(part.alt)}">`
        + `<source src="${base}assets/scenes/${id}.webm" type="video/webm"></video>`;
    return `<figure class="scene" id="scene-${id}"><figcaption>${e(part.line)}</figcaption>${media}</figure>`;
  };
  const acts = ACTS.map((act, i) => section(act.id, t.acts[i], '', `<div class="scenes">${act.scenes.map((id, k) => scene(id, t.acts[i].scenes[k])).join('')}</div>`,
    'act', `acts.${i}.h2`)).join('\n');
  const main = `<section class="why-top"><div class="wrap"><h1>${e(t.nav.why)}</h1></div></section>
${acts}
<section id="turn" class="turn"><div class="wrap"><p class="say"${copyOf('turn.h2')}>${e(t.turn.h2)}</p><p class="sub"><a class="more" href="${e(home('#demo'))}">${e(t.turn.sub)}</a></p></div></section>`;
  return frame(t, opts, parts, main, { here: 'why', title: `${t.nav.why} · ${t.title}`, description: t.description });
}

module.exports = { render, renderWhy, escapeHtml, FIGURES, MODES, ACTS, COPY, HOME_COPY, SCENE_SIZE, FILM };
