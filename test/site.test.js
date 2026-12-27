const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { build, REPO, COMMAND } = require('../site/build');
const { render, renderWhy, ACTS, COPY, HOME_COPY, FILM } = require('../site/page');
const zh = require('../site/text/zh.json');
const en = require('../site/text/en.json');
const { tempDir } = require('./fixtures/tmp');

const out = tempDir('flaude-site-');
build({ out });
const read = (...parts) => fs.readFileSync(path.join(out, ...parts), 'utf8');

/** The shape of a text file: its keys, and how long each list is. */
function shapeOf(value) {
  if (Array.isArray(value)) return value.map(shapeOf);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map((key) => [key, shapeOf(value[key])]));
  return typeof value;
}
const escapeWords = (words) => words.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const wordsOf = (value) => (typeof value === 'string' ? [value] : Object.values(value).flatMap(wordsOf));

test('site text: both languages are complete, a feature is three short columns, and they keep to the house rules', () => {
  assert.deepEqual(shapeOf(en), shapeOf(zh));
  Object.values(zh.features).concat(zh.themes).forEach((part) => assert.equal(part.cols.length, 3, part.h2));
  assert.equal(zh.install.cards.length, 3);
  // One sentence or two under a heading, not a paragraph: the page is read at a glance.
  [zh, en].forEach((t) => Object.values(t.features).concat(t.demo, t.install, t.themes, t.keys).forEach((part) => {
    assert.ok(Array.from(part.sub).length <= (t === zh ? 70 : 130), `too long under a heading: ${part.sub}`);
  }));
  wordsOf(zh).concat(wordsOf(en)).forEach((words) => {
    assert.ok(!/／/.test(words), `full-width slash in: ${words}`);
    assert.ok(!/\p{Extended_Pictographic}/u.test(words.replace(/[←↑↓→▶…]/g, '')), `emoji in: ${words}`);
    assert.ok(!/TODO|TBD|lorem/i.test(words), `placeholder in: ${words}`);
  });
});

test('site page: every word is in the documents themselves, and it says plainly that it is unofficial', () => {
  const opts = { base: '', otherHref: 'en/', repo: REPO, command: COMMAND, themes: [{ name: 'tokyo-night', dark: true }, { name: 'rose-pine-dawn', dark: false }], demoLang: 'zh' };
  const html = render(zh, opts);
  const why = renderWhy(zh, { ...opts, base: '../', home: '../', otherHref: '../en/why/' });
  // The language code is for the page's maker, not its reader; every other word is on the home page or the why page.
  wordsOf(zh).filter((words) => words !== zh.lang).forEach((words) => {
    const shown = words.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    assert.ok(html.includes(shown) || why.includes(shown), `missing from the pages: ${words}`);
  });
  assert.ok(html.includes(COMMAND) && html.includes(REPO));
  assert.match(zh.foot.disclaimer, /非官方/);
  assert.match(en.foot.disclaimer, /not affiliated/);
  assert.ok(!/<script(?![^>]*src=)/.test(html), 'no inline script: the words do not depend on one');
  // The wordmark stands at the top, and a section break is the rule with a notch, never a bare line of dashes.
  assert.ok(html.indexOf('class="marks"') > 0 && html.indexOf('class="marks"') < html.indexOf('<h1'));
  assert.ok(html.includes(`<span>${zh.features.inbox.label}</span>`) && !/<hr/.test(html));
  // The install line stands on the page to be copied, and the manual is the repository's own guide.
  assert.ok(html.includes(`data-copy="${COMMAND}"`) && html.includes(`${REPO}/blob/master/README.zh-TW.md`));
  // The theme menu is in the page, shut, with a row for every theme it was given, each drawn in its own colours.
  assert.ok(html.includes('id="look" hidden'));
  assert.equal((html.match(/class="tm"/g) || []).length, 2);
  assert.ok(html.includes('class="sw" data-theme="rose-pine-dawn"'));
  // Every link inside the page lands on a section that is there.
  (html.match(/href="#[^"]+"/g) || []).forEach((href) => assert.ok(html.includes(`id="${href.slice(7, -1)}"`), `no section for ${href}`));
  // House rules that are about the whole page: no person is named, and nothing is said of price.
  assert.ok(!/作者|author|免費|訂閱|subscription|\bfree\b/i.test(html.replace(/<pre[^]*?<\/pre>/g, '')));
});

test('site story: the home page is his line, the film, trying it and installing it; the reasons are on the why page', () => {
  const opts = { base: '', otherHref: 'en/', repo: REPO, command: COMMAND, themes: [], demoLang: 'zh' };
  const html = render(zh, opts);
  const why = renderWhy(zh, { ...opts, base: '../', home: '../', otherHref: '../en/why/' });
  // His own words, as he said them; the English is a translation he has to check.
  assert.equal(zh.hero.h1, '把 Claude Code 從黑視窗搬出來。');
  assert.equal(zh.turn.h2, '靠北，我真的要離開終端機！');
  // Whose words each headline is stands on it, and every headline that carries a mark is one the list knows.
  const at = (t, key) => key.split('.').reduce((value, part) => value[part], t);
  const marksOf = (page) => [...page.matchAll(/data-copy="(his|owner)">([^<]*)</g)].map((m) => [m[1], m[2]]);
  assert.equal(marksOf(html).length, HOME_COPY.length);
  assert.equal(marksOf(why).length, Object.keys(COPY).length - HOME_COPY.length);
  Object.entries(COPY).forEach(([key, whose]) => {
    [zh, en].forEach((t) => assert.equal(typeof at(t, key), 'string', key));
    const marked = marksOf(HOME_COPY.includes(key) ? html : why);
    assert.ok(marked.some(([mark, words]) => mark === whose && words === escapeWords(at(zh, key))), `${key} is not marked ${whose}`);
  });
  // The home page: the claim with the line to install, the film, trying it, installing it, and the rest; no scenes, and not his 靠北 line.
  const order = ['id="home"', `data-copy="${COMMAND}"`, 'id="film"', 'id="demo"', 'id="install"', 'id="inbox"', 'id="keys"', 'id="faq"'].map((id) => html.indexOf(id));
  order.forEach((place, n) => assert.ok(place > (n ? order[n - 1] : 0), `out of order at ${n}`));
  ['id="blind"', 'id="eyes"', 'id="os"', 'id="turn"', 'assets/scenes/', escapeWords(zh.turn.h2)].forEach((gone) => assert.ok(!html.includes(gone), `still on the home page: ${gone}`));
  assert.ok(html.includes('href="why/"') && why.includes('aria-current="page"'));
  // The film: large, muted, looping, inline, with its first frame shown before it plays, both kinds of file.
  const film = /<video[^>]*class="screen loop"[^>]*>/.exec(html.slice(html.indexOf('id="film"')))[0];
  ['muted', 'loop', 'playsinline', `poster="assets/${FILM.poster}"`].forEach((part) => assert.ok(film.includes(part), `the film is not ${part}`));
  assert.ok(html.includes(`src="assets/${FILM.webm}"`) && html.includes(`src="assets/${FILM.mp4}"`));
  [FILM.webm, FILM.mp4, FILM.poster].forEach((file) => assert.ok(fs.statSync(path.join(out, 'assets', file)).size < 2.5 * 1024 * 1024, `${file} is too heavy`));
  // The why page: the three turns in order, his line last with the way back to trying it.
  const turns = ['id="blind"', 'id="eyes"', 'id="os"', 'id="turn"'].map((id) => why.indexOf(id));
  turns.forEach((place, n) => assert.ok(place > (n ? turns[n - 1] : 0), `why page out of order at ${n}`));
  assert.ok(why.indexOf('href="../#demo"', why.indexOf('id="turn"')) > 0, 'his line leads back to trying it');
  ACTS.forEach((act, i) => [zh, en].forEach((t) => assert.equal(t.acts[i].scenes.length, act.scenes.length, act.id)));
  ACTS.flatMap((act) => act.scenes).filter((id) => id !== 'terminal').forEach((id) => {
    ['webm', 'png'].forEach((kind) => {
      const file = path.join(out, 'assets', 'scenes', `${id}.${kind}`);
      assert.ok(fs.existsSync(file), `no ${id}.${kind}`);
      assert.ok(fs.statSync(file).size < 700 * 1024, `${id}.${kind} is too heavy for a page of loops`);
    });
    assert.ok(why.includes(`../assets/scenes/${id}.webm`) && why.includes(`poster="../assets/scenes/${id}.png"`));
  });
  // The frame on the page is the two-tile scene made for its width; the page-sized link is the busy one.
  assert.ok(html.includes('src="demo/index.html?view=embed"') && html.includes('href="demo/index.html"'));
  // The quiet rule is a line and a word: the notched brackets of the terminal are not on the site.
  [html, read('site.css'), read('site.js')].forEach((text) => assert.ok(!/[┫┣]/.test(text)));
});

test('site build: the same sources make the same files, and every script parses', () => {
  const again = tempDir('flaude-site-');
  build({ out: again });
  const filesOf = (root, dir = '') => fs.readdirSync(path.join(root, dir), { withFileTypes: true })
    .flatMap((entry) => (entry.isDirectory() ? filesOf(root, path.join(dir, entry.name)) : [path.join(dir, entry.name)])).sort();
  assert.deepEqual(filesOf(again), filesOf(out));
  filesOf(out).forEach((file) => assert.ok(fs.readFileSync(path.join(out, file)).equals(fs.readFileSync(path.join(again, file))), `${file} differs between two builds`));
  filesOf(out).filter((file) => file.endsWith('.js')).forEach((file) => assert.doesNotThrow(() => new vm.Script(read(file), { filename: file }), file));
  fs.rmSync(again, { recursive: true, force: true });
});

test('site build: both languages, the live demo and its files, and nothing that points at the server root', () => {
  ['index.html', 'en/index.html', 'why/index.html', 'en/why/index.html', 'assets/video/brag-web.webm', 'site.css', 'site.js', '.nojekyll', 'demo/index.html', 'demo/core.js', 'demo/server.js', 'demo/hours.js', 'demo/seed.js',
    'demo/client.js', 'demo/vendor/katex.min.js', 'demo/vendor/fonts/JetBrainsMono-Regular.woff2', 'demo/vendor/KATEX-LICENSE']
    .forEach((file) => assert.ok(fs.existsSync(path.join(out, file)), `missing ${file}`));
  assert.match(read('index.html'), /lang="zh-Hant"/);
  assert.match(read('en', 'index.html'), /lang="en"/);
  assert.match(read('en', 'index.html'), /href="\.\.\/site\.css"/);
  // Each why page goes back to its own language's home, and across to the other language's why page.
  assert.match(read('en', 'why', 'index.html'), /href="\.\.\/\.\.\/site\.css"/);
  assert.ok(read('en', 'why', 'index.html').includes('href="../#demo"') && read('en', 'why', 'index.html').includes('href="../../why/"'));
  assert.ok(read('why', 'index.html').includes('href="../en/why/"'));
  // Pages serves the site under /<repo>/: an address that starts at the root would miss.
  ['index.html', 'en/index.html', 'why/index.html', 'en/why/index.html', 'demo/index.html', 'demo/fonts.css'].forEach((file) => {
    assert.ok(!/(src|href)="\/|url\(\//.test(read(file)), `${file} points at the server root`);
  });
  const demo = read('demo', 'index.html');
  assert.ok(demo.indexOf('core.js') < demo.indexOf('server.js') && demo.indexOf('server.js') < demo.indexOf('client.js'));
  assert.match(read('site.css'), /prefers-color-scheme: light/);
  assert.match(read('demo', 'themes.css'), /\[data-theme="rose-pine-dawn"\]/);
  assert.equal(JSON.parse(read('demo', 'themes.json')).themes.length, 13);
});

test('site demo: the day\'s board works behind the canned Claude: lines are there, one is handed out and answered, one is finished', async () => {
  const { post, get } = demoPage('?lang=en');
  const board = await get('/api/day');
  assert.ok(board.today && board.lines.length >= 3, 'the day starts with a few lines to try it on');
  assert.ok(board.lines.some((line) => line.kind === 'decision'));
  const first = board.lines.find((line) => line.kind === 'result');
  assert.equal((await post('/api/day/hand', { line: first.id })).status, 200);
  assert.ok(await until(async () => (await get('/api/day')).lines.find((line) => line.id === first.id).state === 'waiting'), 'the canned answer comes back to the line');
  const answered = (await get('/api/day')).lines.find((line) => line.id === first.id);
  assert.ok(answered.rows[0].lead.length > 10);
  assert.equal((await post('/api/day/done', { line: first.id, done: true })).status, 200);
  assert.equal((await post('/api/day/add', { text: 'one more' })).status, 200);
  const after = await get('/api/day');
  assert.deepEqual([after.counts.done, after.counts.total], [1, board.lines.length + 1]);
  assert.equal((await get('/api/state')).day.total, board.lines.length + 1);
  assert.equal((await post('/api/day/seen', {})).status, 200);
  assert.equal((await post('/api/day/hand', { line: '../x' })).status, 400);
  // A line is split by the canned Claude, and a part is taken as a line of its own.
  const big = (await get('/api/day')).lines.find((line) => !line.done).id;
  const lineOf = async () => { const lines = (await get('/api/day')).lines; const n = lines.findIndex((line) => line.id === big); return { line: lines[n], under: lines[n + 1] }; };
  assert.equal((await post('/api/day/split', { line: big })).status, 200);
  assert.ok(await until(async () => (await lineOf()).line.parts.length === 3));
  assert.equal((await post('/api/day/part', { line: big, take: true })).status, 200);
  const taken = await lineOf();
  assert.deepEqual([taken.line.parts.length, taken.under.text], [2, 'Notifications page updates live on staging']);
  assert.equal((await post('/api/day/part', { line: big, take: 'yes' })).status, 400);
  // The time card and the record of a day have figures to show, made up for the demo.
  const card = await get('/api/time');
  assert.equal(card.ready, true);
  assert.ok(card.today.presentMs > 0 && card.today.projects.length > 1 && card.week.length === 7);
  assert.equal(card.counts.total, board.lines.length + 2);
  const days = (await get('/api/time/days')).days;
  assert.equal(days[days.length - 1].date, card.today.date);
  const opened = (await get(`/api/time/day?date=${card.today.date}`)).record;
  assert.equal(opened.turns, opened.projects.reduce((sum, one) => sum + one.turns.length, 0));
  assert.ok(opened.projects[0].turns[0].prompt.length > 0 && opened.commits.length > 0);
});

test('site demo: Alt+G from a work tile opens a chat beside it, and the chat goes back to the same work', async () => {
  const { post, get } = demoPage('?lang=en');
  const talked = await post('/api/handoff', { id: 'c-sql' });
  assert.equal(talked.status, 200, JSON.stringify(talked.data));
  const state = await get('/api/state');
  assert.deepEqual([state.convs[talked.data.id].chat, state.convs[talked.data.id].fromWork], [true, 'c-sql']);
  assert.ok(await until(async () => (await get('/api/state')).convs[talked.data.id].mode === 'idle'));
  const back = await post('/api/handoff', { id: talked.data.id, back: true });
  assert.deepEqual([back.status, back.data.id], [200, 'c-sql']);
  assert.equal((await post('/api/handoff', { id: 'c-sse', cwd: '' })).status, 400);
});

/** The demo's own files run as the page runs them, with a browser's globals stood in. */
function demoPage(search = '') {
  const page = { location: { search }, crypto: require('crypto').webcrypto, setTimeout, clearTimeout, URL, URLSearchParams, console };
  page.self = page;
  vm.createContext(page);
  ['md.js', 'preview.js', 'spaces.js', 'day.js', 'offer.js', 'live.js', 'seed.js', 'core.js', 'hours.js', 'server.js'].forEach((file) => vm.runInContext(read('demo', file), page, { filename: file }));
  const post = (url, body) => page.fetch(url, { method: 'POST', headers: {}, body: JSON.stringify(body) }).then(async (res) => ({ status: res.status, data: await res.json() }));
  const get = (url) => page.fetch(url).then((res) => res.json());
  return { page, post, get };
}
const until = async (check, ms = 6000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await check()) return true; await new Promise((resolve) => { setTimeout(resolve, 40); }); }
  return false;
};

test('site demo: the real workspace runs in the page, answers from the seed, and takes a chat to work', async () => {
  const { page, post, get } = demoPage('?lang=en');
  const heard = [];
  const events = new page.EventSource('/events');
  ['snapshot', 'item', 'delta', 'conv', 'workspace'].forEach((type) => events.addEventListener(type, (event) => heard.push([type, JSON.parse(event.data)])));
  assert.ok(await until(() => heard.some(([type]) => type === 'snapshot')));
  const first = heard.find(([type]) => type === 'snapshot')[1];
  assert.deepEqual(first.tiles, ['c-web', 'c-sse', 'c-sql']);
  // The frame on the home page asks for the scene made for its width: two tiles, each wide enough for its header.
  const framed = demoPage('?view=embed&lang=en');
  assert.deepEqual([...(await framed.get('/api/state')).tiles], ['c-web', 'c-sse']);
  assert.equal(first.convs['c-sse'].name, 'SSE or WebSocket');
  assert.deepEqual(first.models, ['codex', 'agy']);

  const made = await post('/api/new', {});
  assert.equal(made.status, 200);
  assert.equal((await post('/api/send', { conv: made.data.id, text: 'hello' })).status, 202);
  assert.ok(await until(async () => (await get('/api/state')).convs[made.data.id].turns === 1), 'the canned answer arrives');
  assert.ok(heard.some(([type, data]) => type === 'delta' && data.conv === made.data.id), 'and it was streamed');

  assert.equal((await get('/api/projects')).projects[0].name, 'webshop');
  const carried = await post('/api/handoff', { id: 'c-sse', cwd: '/home/you/code/webshop' });
  assert.equal(carried.status, 200);
  const state = await get('/api/state');
  assert.equal(state.convs[carried.data.id].chat, false);
  assert.match(state.items[carried.data.id][1].text, /Decided:/);
  assert.equal((await post('/api/nope', {})).status, 404);
  // A conversation from the list that was not open can be opened.
  const opened = await post('/api/open', { id: '33333333-3333-4333-8333-333333333333' });
  assert.equal(opened.status, 200);
  assert.equal((await get('/api/state')).convs[opened.data.id].name, 'Weekly report draft');
  // The list's own ways: a conversation begun with no tile, a fork asked its first thing, the chosen row, the inbox.
  const begun = await post('/api/start', { text: 'from the list' });
  assert.equal(begun.status, 200);
  assert.ok(!(await get('/api/state')).tiles.includes(begun.data.conv), 'no tile is opened for it');
  assert.ok(await until(async () => (await get('/api/list')).rows.some((row) => row.id === begun.data.conv && row.unreadAt > 0)), 'its answer ends unread');
  assert.equal((await post('/api/fork', { id: 'c-sse', text: 'and then?' })).status, 200);
  assert.equal((await post('/api/watch', { id: 'c-sse' })).status, 200);
  assert.equal((await post('/api/watch', { id: '' })).status, 200);
  assert.equal((await post('/api/start', {})).status, 400);
  assert.ok((await get('/api/list')).inbox.unread >= 2);
  events.close();
});
