/**
 * Scratch projects for the action system's tests: a folder of a few files in the temp folder, as a git
 * repository with one commit when asked. Nothing here is used by Flaude itself.
 */
const { execFileSync } = require('child_process');
const fs = require('fs');
// Its folders go with the test file's others, and are removed with them (test/fixtures/tmp.js).
const scratch = require('../test/fixtures/tmp');
const path = require('path');

const SITE = {
  'index.html': '<!doctype html>\n<html>\n<head>\n  <title>Tea House</title>\n  <meta property="og:title" content="Tea House">\n  <link rel="stylesheet" href="style.css">\n</head>\n<body>\n  <nav>\n    <a href="index.html" aria-current="page">Home</a>\n    <a href="menu.html">Menu</a>\n  </nav>\n  <main>\n    <h1>Tea House</h1>\n    <p>Welcome to the tea house on the hill.</p>\n  </main>\n</body>\n</html>\n',
  'menu.html': '<!doctype html>\n<html>\n<head>\n  <title>Menu - Tea House</title>\n  <link rel="stylesheet" href="style.css">\n</head>\n<body>\n  <nav>\n    <a href="index.html">Home</a>\n    <a href="menu.html" aria-current="page">Menu</a>\n  </nav>\n  <main>\n    <h1>Menu</h1>\n  </main>\n</body>\n</html>\n',
  'style.css': ':root {\n  --accent: #b45309;\n  --accent-soft: #fde68a;\n  --ink: #1c1917 }\nh1 { color: var(--accent); }\n',
  'manifest.json': '{\n  "name": "Tea House",\n  "short_name": "Tea House",\n  "start_url": "."\n}\n',
};

const git = (dir, args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args],
  { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });

/** @returns {string} a new folder holding `files` (path → text) */
function makeFolder(files = SITE, name = 'site') {
  const dir = path.join(fs.realpathSync(scratch.tempDir('flaude-actfix-')), name);
  Object.entries(files).forEach(([file, text]) => {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    fs.writeFileSync(path.join(dir, file), text);
  });
  return dir;
}

/** The same, committed once in a repository of its own. */
function makeRepo(files = SITE, name = 'site') {
  const dir = makeFolder(files, name);
  git(dir, ['init', '-q']);
  git(dir, ['add', '-A']);
  git(dir, ['commit', '-q', '-m', 'first']);
  return dir;
}

const read = (dir, file) => fs.readFileSync(path.join(dir, file), 'utf8');
const write = (dir, file, text) => { fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true }); fs.writeFileSync(path.join(dir, file), text); };
const drop = (dir) => { try { fs.rmSync(path.dirname(dir), { recursive: true, force: true }); } catch { /* the system clears its temp folder */ } };
const tempDir = (name) => fs.realpathSync(scratch.tempDir(`flaude-${name}-`));

module.exports = { SITE, git, makeFolder, makeRepo, read, write, drop, tempDir };
