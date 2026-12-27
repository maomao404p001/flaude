/**
 * Builds the site into one folder of plain files (GitHub Pages serves it as it is):
 *
 *   index.html, en/index.html   the home page, in Traditional Chinese and in English (site/page.js + site/text/)
 *   why/, en/why/               why it was made: the scenes, on a page of their own
 *   demo/                       the real front-end (public/), with lib/ bundled to run in the page (core.js)
 *                               behind a canned Claude (site/demo/), so the hero is a Flaude that works
 *   assets/                     pictures
 *
 *   node site/build.js [out]    default: _site
 */
const fs = require('fs');
const path = require('path');
const { render, renderWhy } = require('./page');
const { createThemes } = require('../lib/themes');
const { ico } = require('../lib/ico');
const Favicon = require('../public/favicon.js');

const ROOT = path.join(__dirname, '..');
const REPO = 'https://github.com/Jeffrey0117/flaude';
const COMMAND = 'npx github:Jeffrey0117/flaude';
// What the workspace and a conversation are made of, and the request checks; the rest of lib/ needs a disk or a process.
const CORE = ['baggage', 'limits', 'testrun', 'rows', 'subagents', 'pickers', 'shell', 'bang', 'queue', 'quota', 'handoff', 'chat', 'claude', 'asks', 'control', 'relay', 'store', 'http', 'onward', 'job', 'roundend', 'conversation', 'others', 'tidy', 'fleet', 'leftover', 'answerkeep', 'tileplace', 'handcard', 'workspace', 'today', 'dayroutes', 'timeroutes'];
const GLOBALS = { '../public/md.js': 'FlaudeMd', '../public/preview.js': 'FlaudePreview', '../public/spaces.js': 'FlaudeSpaces', '../public/unread.js': 'FlaudeUnread', '../public/day.js': 'FlaudeDay', '../public/live.js': 'FlaudeLive', '../public/offer': 'FlaudeOffer', '../public/checkface.js': 'FlaudeCheckFace' };

/** lib/ as one script: each module keeps its own require, answered by the bundle, the page's globals or the shims. */
function bundleCore() {
  const defs = CORE.map((name) => {
    const source = fs.readFileSync(path.join(ROOT, 'lib', `${name}.js`), 'utf8');
    return `defs[${JSON.stringify(name)}] = function (require, module, exports, __dirname, process) {\n${source}\n};`;
  }).join('\n');
  return `/* Built by site/build.js from lib/. Do not edit. */
(function (root) {
  const defs = {};
  const cache = {};
  const GLOBALS = ${JSON.stringify(GLOBALS)};
  function need(name) {
    if (GLOBALS[name]) return root[GLOBALS[name]];
    const key = name.replace(/^\\.\\//, '');
    if (!defs[key]) {
      if (key in root.FlaudeShims) return root.FlaudeShims[key];
      throw new Error('not in the demo: ' + name);
    }
    if (!cache[key]) {
      cache[key] = { exports: {} };
      defs[key](need, cache[key], cache[key].exports, '', root.FlaudeShims.process);
    }
    return cache[key].exports;
  }
${defs}
  root.FlaudeCore = { require: need };
})(self);
`;
}

function copyDir(from, to) {
  fs.mkdirSync(to, { recursive: true });
  fs.readdirSync(from, { withFileTypes: true }).forEach((entry) => {
    if (entry.isDirectory()) copyDir(path.join(from, entry.name), path.join(to, entry.name));
    else fs.copyFileSync(path.join(from, entry.name), path.join(to, entry.name));
  });
}

/** The app's page, made to live under any path and to talk to the server in the page. */
function demoPage(html) {
  return html
    .replace(/(src|href)="\//g, '$1="')
    .replace('<script src="client.js"></script>', ['seed.js', 'core.js', 'hours.js', 'server.js', 'client.js'].map((file) => `<script src="${file}"></script>`).join('\n  '));
}

/** The light palette for a visitor whose system is light and whose browser runs no script. */
function lightDefault(themes) {
  const found = /\[data-theme="catppuccin-latte"\]\s*\{([^}]*)\}/.exec(themes);
  return found ? `\n@media (prefers-color-scheme: light) {\n  :root:not([data-theme]) {${found[1]}}\n}\n` : '';
}

/** @param {{out:string}} opts the folder to fill; it is made if it is not there */
function build({ out }) {
  const demo = path.join(out, 'demo');
  copyDir(path.join(ROOT, 'public'), demo);
  fs.writeFileSync(path.join(demo, 'index.html'), demoPage(fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8')));
  fs.writeFileSync(path.join(demo, 'fonts.css'), fs.readFileSync(path.join(ROOT, 'public', 'fonts.css'), 'utf8').replace(/url\(\//g, 'url('));
  fs.writeFileSync(path.join(demo, 'core.js'), bundleCore());
  ['seed.js', 'hours.js', 'server.js'].forEach((file) => fs.copyFileSync(path.join(__dirname, 'demo', file), path.join(demo, file)));
  // The themes Flaude comes with, as the server would give them: the stylesheet, and the list for the menu.
  const builtIn = createThemes({ builtinDir: path.join(ROOT, 'themes'), dataDir: path.join(out, '.none') });
  const themes = builtIn.css();
  fs.writeFileSync(path.join(demo, 'themes.css'), themes);
  fs.writeFileSync(path.join(demo, 'themes.json'), JSON.stringify(builtIn.list()));

  const shared = { repo: REPO, command: COMMAND, themes: builtIn.list().themes.map(({ name, dark }) => ({ name, dark })) };
  const text = (lang) => JSON.parse(fs.readFileSync(path.join(__dirname, 'text', `${lang}.json`), 'utf8'));
  fs.writeFileSync(path.join(out, 'index.html'), render(text('zh'), { ...shared, base: '', otherHref: 'en/', demoLang: 'zh' }));
  fs.mkdirSync(path.join(out, 'en'), { recursive: true });
  fs.writeFileSync(path.join(out, 'en', 'index.html'), render(text('en'), { ...shared, base: '../', otherHref: '../', demoLang: 'en' }));
  // Why it was made, a page of its own in each language, linked from the bar.
  fs.mkdirSync(path.join(out, 'why'), { recursive: true });
  fs.writeFileSync(path.join(out, 'why', 'index.html'), renderWhy(text('zh'), { ...shared, base: '../', home: '../', otherHref: '../en/why/', demoLang: 'zh' }));
  fs.mkdirSync(path.join(out, 'en', 'why'), { recursive: true });
  fs.writeFileSync(path.join(out, 'en', 'why', 'index.html'), renderWhy(text('en'), { ...shared, base: '../../', home: '../', otherHref: '../../why/', demoLang: 'en' }));

  fs.writeFileSync(path.join(out, 'site.css'), fs.readFileSync(path.join(__dirname, 'site.css'), 'utf8') + lightDefault(themes));
  ['site.js', 'noscript.css'].forEach((file) => fs.copyFileSync(path.join(__dirname, file), path.join(out, file)));
  if (fs.existsSync(path.join(ROOT, 'assets'))) copyDir(path.join(ROOT, 'assets'), path.join(out, 'assets'));
  // The tab's icon, for the site and (beside its page) for the demo.
  [out, demo].forEach((dir) => fs.writeFileSync(path.join(dir, 'favicon.svg'), Favicon.svg(Favicon.DEFAULT)));
  fs.writeFileSync(path.join(out, 'favicon.ico'), ico(32, Favicon.paint(Favicon.DEFAULT)));
  // Pages would otherwise run the files through Jekyll.
  fs.writeFileSync(path.join(out, '.nojekyll'), '');
  return out;
}

if (require.main === module) {
  const out = path.resolve(process.argv[2] || path.join(ROOT, '_site'));
  build({ out });
  process.stdout.write(`site built: ${out}\n`);
}

module.exports = { build, REPO, COMMAND };
