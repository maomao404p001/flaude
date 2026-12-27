const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { listArticles, projectOf } = require('../lib/articles');
const { tempDir } = require('./fixtures/tmp');
global.self = { ...(global.self || {}), FlaudeMd: require('../public/md.js') };
const Wall = require('../public/articlewall.js');

const gitIn = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', windowsHide: true });
function writePost(dir, slug, title, interactive) {
  fs.mkdirSync(path.join(dir, 'src', 'pages', 'posts'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'src', 'pages', 'posts', `${slug}.md`), `---\ntitle: ${title}\ndescription: 講 ${title}\n---\nbody\n`);
  if (interactive) { fs.mkdirSync(path.join(dir, 'public', 'w', slug), { recursive: true }); fs.writeFileSync(path.join(dir, 'public', 'w', slug, 'index.html'), '<p>x</p>'); }
}

test('文章牆: every post the blog got lately, newest first, with its project, where it opens, and whether it is online', async () => {
  const dir = tempDir('flaude-articles-');
  const bare = tempDir('flaude-articles-bare-');
  gitIn(bare, 'init', '-q', '--bare', '-b', 'main');
  gitIn(dir, 'init', '-q', '-b', 'main');
  gitIn(dir, 'config', 'user.email', 't@t');
  gitIn(dir, 'config', 'user.name', 't');
  gitIn(dir, 'remote', 'add', 'origin', bare);
  writePost(dir, 'old-one', '舊的那篇', false);
  gitIn(dir, 'add', '-A');
  gitIn(dir, 'commit', '-q', '-m', 'post: old');
  gitIn(dir, 'push', '-q', 'origin', 'main');
  writePost(dir, 'duk-cursor', '游標<不見了>', true);
  writePost(dir, 'series-index', '系列索引', false);
  gitIn(dir, 'add', '-A');
  gitIn(dir, 'commit', '-q', '-m', 'post(duk): 游標');
  gitIn(dir, 'fetch', '-q', 'origin');
  const list = await listArticles(dir);
  assert.deepEqual(list.map((one) => [one.slug, one.project, one.online, one.interactive]), [['duk-cursor', 'duk', false, true], ['old-one', '', true, false]]);
  assert.equal(list[0].url, 'https://jeffrey0117.github.io/EverNote/w/duk-cursor/');
  assert.equal(list[1].url, 'https://jeffrey0117.github.io/EverNote/posts/old-one/');
  assert.equal(list[0].desc, '講 游標<不見了>');
  assert.deepEqual(await listArticles(path.join(dir, 'nowhere')), []);
});

test('文章牆 cards: what is written in them is escaped, and the counts are of today and of all', () => {
  const now = Date.UTC(2026, 11, 23, 12);
  const card = Wall.cardHtml({ slug: 'a', title: '<b>x</b>', desc: '"y"', project: 'duk', url: 'https://e/w/a/', at: now - 90000, online: false, interactive: true }, now);
  assert.ok(card.includes('&lt;b&gt;x&lt;/b&gt;') && !card.includes('<b>x</b>'));
  assert.match(card, /還沒推/);
  assert.equal(Wall.agoOf(now - 3 * 3600 * 1000, now), '3 小時前');
  assert.deepEqual(Wall.countsOf([{ at: now, project: 'a' }, { at: now - 3 * 86400000, project: 'b' }, { at: now, project: 'a' }], now), { today: 2, all: 3, projects: 2 });
  assert.equal(projectOf('post(SpeakSlow): 標題'), 'SpeakSlow');
});
