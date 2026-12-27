/**
 * The 文章牆: every article put on the technical blog (EverNote) lately, read off its git history, so it does not matter
 * who committed or pushed it. Each is a post (src/pages/posts/<slug>.md) that names its title and what it says, an
 * interactive one with its page under public/w/<slug>/ as well; a 寫文章 check marks its commits post(<project>): that is the project it is about. Online: in origin/main.
 */
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');

const SINCE = '30 days ago';
const MAX = 300;
const FRESH_MS = 5000;
// An article is a post; an interactive one has its page under public/w/ too, and that is where it opens.
const SLUG = /^src\/pages\/posts\/([a-z0-9][a-z0-9-]*)\.md$/;
const ROOT = 'https://jeffrey0117.github.io/EverNote/';
const INDEX = /-index$/;

function git(cwd, args) {
  return new Promise((resolve) => {
    execFile('git', args, { cwd, timeout: 20000, windowsHide: true, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 },
      (err, out) => resolve(err ? '' : out));
  });
}

/** Commits that added an article page, newest first: [{ sha, at, subject, slugs }]. */
function addedOf(out) {
  return out.split('\u0000').filter((chunk) => chunk.trim()).map((chunk) => {
    const [head, ...files] = chunk.trim().split('\n');
    const [sha, at, ...rest] = head.split('|');
    const slugs = files.map((file) => (file.trim().match(SLUG) || [])[1]).filter(Boolean);
    return { sha, at: Number(at) * 1000, subject: rest.join('|'), slugs };
  }).filter((one) => one.sha && one.slugs.length);
}

/** A post's frontmatter: its title and its one-line description. */
function postOf(blogDir, slug) {
  let text = '';
  try { text = fs.readFileSync(path.join(blogDir, 'src', 'pages', 'posts', `${slug}.md`), 'utf8'); } catch { return {}; }
  const front = (text.match(/^---\r?\n([\s\S]*?)\r?\n---/) || [])[1] || '';
  const field = (name) => ((front.match(new RegExp(`^${name}:\\s*(.+)$`, 'm')) || [])[1] || '').trim().replace(/^["']|["']$/g, '');
  return { title: field('title'), desc: field('description') || field('desc') };
}

const projectOf = (subject) => (String(subject).match(/^post\(([^)]+)\)/) || [])[1] || '';

/** @returns {Promise<Array<{slug:string,title:string,desc:string,project:string,at:number,url:string,online:boolean}>>} */
async function listArticles(blogDir) {
  if (!blogDir || !fs.existsSync(blogDir)) return [];
  const format = ['--format=%x00%H|%ct|%s', '--name-only', '--diff-filter=A', `--since=${SINCE}`];
  const [local, remote] = await Promise.all([
    git(blogDir, ['log', ...format, 'HEAD', '--', 'src/pages/posts']),
    git(blogDir, ['log', '--format=%H', `--since=${SINCE}`, 'origin/main', '--', 'src/pages/posts']),
  ]);
  const online = new Set(remote.split('\n').map((line) => line.trim()).filter(Boolean));
  const seen = new Set();
  const list = [];
  for (const commit of addedOf(local)) {
    for (const slug of commit.slugs) {
      if (seen.has(slug) || INDEX.test(slug)) continue;
      seen.add(slug);
      const post = postOf(blogDir, slug);
      const interactive = fs.existsSync(path.join(blogDir, 'public', 'w', slug, 'index.html'));
      list.push({ slug, title: post.title || commit.subject.replace(/^post(\([^)]*\))?:\s*/, ''), desc: post.desc || '', project: projectOf(commit.subject),
        at: commit.at, url: `${ROOT}${interactive ? 'w' : 'posts'}/${slug}/`, interactive, online: online.has(commit.sha) });
    }
  }
  return list.slice(0, MAX);
}

/** The list, read again at most every few seconds however often it is asked for. */
function createArticles({ blogDir, now = Date.now }) {
  let cached = null;
  let at = 0;
  let going = null;
  return async function articles() {
    if (cached && now() - at < FRESH_MS) return cached;
    if (!going) going = listArticles(blogDir).then((list) => { cached = list; at = now(); return list; }).finally(() => { going = null; });
    return going;
  };
}

module.exports = { listArticles, createArticles, addedOf, projectOf };
