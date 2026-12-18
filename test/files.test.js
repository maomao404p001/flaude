const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createFiles, rank, withFolders, readGitList, GIT_ARGS } = require('../lib/files');
const { tempDir } = require('./fixtures/tmp');

test('files: git is asked for names as they are, so a name that is not ASCII is found', () => {
  // Without -z git writes such a name quoted and escaped ("\346\226\207..."), which is no path.
  assert.ok(GIT_ARGS.includes('-z'));
  assert.deepEqual(readGitList('文件/說明.md\0src/a b.js\0'), ['文件/說明.md', 'src/a b.js']);
  assert.deepEqual(readGitList(''), []);
});

const PATHS = ['README.md', 'app.js', 'lib/workspace.js', 'lib/work/notes.md', 'public/list.js', 'public/listface.js', 'test/list.test.js', 'docs/design.md'];

test('files: the paths that fit what was typed after @, the nearest first', () => {
  assert.deepEqual(rank(PATHS, 'list', 3), ['public/list.js', 'test/list.test.js', 'public/listface.js']);
  assert.deepEqual(rank(PATHS, 'work', 2), ['lib/workspace.js', 'lib/work/notes.md'], 'a file named so comes before a file under a folder named so');
  assert.deepEqual(rank(PATHS, 'lib/w', 5), ['lib/workspace.js', 'lib/work/notes.md']);
  assert.deepEqual(rank(PATHS, 'dsgn', 5), ['docs/design.md'], 'letters in order are enough');
  assert.deepEqual(rank(PATHS, '', 3), ['app.js', 'README.md', 'docs/design.md'], 'with nothing typed, what lies nearest the top');
  assert.deepEqual(rank(PATHS, 'zzz', 5), []);
  assert.deepEqual(rank(PATHS, 'README', 5), ['README.md']);
});

test('files: folders are offered too, each once', () => {
  assert.deepEqual(withFolders(['lib/a.js', 'lib/work/b.js', 'c.js']), ['lib/a.js', 'lib/work/b.js', 'c.js', 'lib/', 'lib/work/']);
});

test('files: a folder that is not a git repository is walked, without what is never wanted', async () => {
  const dir = tempDir('flaude-files-');
  const put = (rel) => { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), 'x'); };
  ['a.txt', 'src/b.js', 'src/deep/c.js', 'node_modules/x/index.js', '.git/config', '.env'].forEach(put);
  let asked = 0;
  const files = createFiles({ git: async () => { asked += 1; return null; } });
  const found = await files.find(dir, '', 10);
  assert.deepEqual(found.slice().sort(), ['.env', 'a.txt', 'src/', 'src/b.js', 'src/deep/', 'src/deep/c.js']);
  assert.deepEqual(await files.find(dir, 'c.js', 10), ['src/deep/c.js', 'src/b.js'], 'the file named so first; letters in order still fit');
  assert.equal(asked, 1, 'the folder is read once, not on every key');
  assert.deepEqual(await files.find(path.join(dir, 'nowhere'), 'a', 10), []);
  fs.rmSync(dir, { recursive: true });
});

test('files: in a git repository the list is git\'s own, so what is ignored there is not offered', async () => {
  const files = createFiles({ git: async (cwd) => (cwd === 'C:\\repo' ? ['src/a.js', 'README.md'] : null) });
  assert.deepEqual(await files.find('C:\\repo', 'a', 10), ['src/a.js', 'README.md']);
});
