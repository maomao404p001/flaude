const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { readFileFor, saveFileFor, checkPath, createGate, TEXT_MAX } = require('../lib/filedoc');
const { tempDir } = require('./fixtures/tmp');

const dir = () => tempDir('flaude-filedoc-');

test('filedoc: a text file comes with its line endings and encoding named, and a version to save against', () => {
  const root = dir();
  const file = path.join(root, 'a.md');
  fs.writeFileSync(file, '# title\r\nline two\r\n');
  const got = readFileFor(file);
  assert.equal(got.kind, 'text');
  assert.equal(got.text, '# title\nline two\n', 'the page gets \\n; the file keeps its own');
  assert.equal(got.eol, 'crlf');
  assert.equal(got.encoding, 'utf8');
  assert.match(got.version, /^[0-9a-f]{40}$/);
});

test('filedoc: a BOM and UTF-16 are kept as they were', () => {
  const root = dir();
  const bom = path.join(root, 'bom.txt');
  fs.writeFileSync(bom, Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('中文\n')]));
  assert.deepEqual([readFileFor(bom).encoding, readFileFor(bom).text], ['utf8bom', '中文\n']);
  const wide = path.join(root, 'wide.txt');
  fs.writeFileSync(wide, Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('hi\r\n', 'utf16le')]));
  const got = readFileFor(wide);
  assert.deepEqual([got.encoding, got.text, got.eol], ['utf16le', 'hi\n', 'crlf']);
  const saved = saveFileFor(wide, 'hi\nthere\n', got.version);
  assert.equal(saved.ok, true);
  assert.deepEqual(fs.readFileSync(wide), Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('hi\r\nthere\r\n', 'utf16le')]));
});

test('filedoc: binary, not UTF-8, too large and pictures say what they are instead of their bytes', () => {
  const root = dir();
  const bin = path.join(root, 'x.bin');
  fs.writeFileSync(bin, Buffer.from([0, 1, 2, 3, 0, 0]));
  assert.equal(readFileFor(bin).kind, 'binary');
  const latin = path.join(root, 'old.txt');
  fs.writeFileSync(latin, Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x0a]));
  assert.equal(readFileFor(latin).kind, 'binary', 'not UTF-8: shown as what it is, never saved over');
  const big = path.join(root, 'big.log');
  fs.writeFileSync(big, 'x'.repeat(TEXT_MAX + 1));
  assert.deepEqual([readFileFor(big).kind, readFileFor(big).size], ['large', TEXT_MAX + 1]);
  const pic = path.join(root, 'p.png');
  fs.writeFileSync(pic, Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  assert.deepEqual([readFileFor(pic).kind, readFileFor(pic).mime], ['image', 'image/png']);
  assert.equal(readFileFor(path.join(root, 'none.txt')).kind, 'missing');
  assert.equal(readFileFor(root).kind, 'folder');
});

test('filedoc: a save is refused when the file changed on disk since it was read, and says what is there now', () => {
  const root = dir();
  const file = path.join(root, 'a.js');
  fs.writeFileSync(file, 'one\n');
  const seen = readFileFor(file);
  fs.writeFileSync(file, 'two\n');
  const refused = saveFileFor(file, 'mine\n', seen.version);
  assert.equal(refused.ok, false);
  assert.equal(refused.changed, true);
  assert.equal(refused.disk.text, 'two\n');
  assert.equal(fs.readFileSync(file, 'utf8'), 'two\n');
  const kept = saveFileFor(file, 'mine\n', refused.disk.version);
  assert.equal(kept.ok, true);
  assert.equal(fs.readFileSync(file, 'utf8'), 'mine\n');
  assert.equal(kept.version, readFileFor(file).version);
  assert.deepEqual(fs.readdirSync(root), ['a.js'], 'the atomic write leaves nothing behind');
});

test('filedoc: a save keeps CRLF and the BOM, and never writes over a binary or a file that is not there', () => {
  const root = dir();
  const file = path.join(root, 'w.txt');
  fs.writeFileSync(file, Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('a\r\nb\r\n')]));
  assert.equal(saveFileFor(file, 'a\nb\nc\n', readFileFor(file).version).ok, true);
  assert.deepEqual(fs.readFileSync(file), Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('a\r\nb\r\nc\r\n')]));
  const bin = path.join(root, 'x.bin');
  fs.writeFileSync(bin, Buffer.from([0, 1, 2]));
  assert.equal(saveFileFor(bin, 'text', readFileFor(bin).version).ok, false);
  assert.equal(saveFileFor(path.join(root, 'gone.txt'), 'x', 'f'.repeat(40)).ok, false);
});

test('filedoc: only a full local path is taken: no network share, no device path, nothing relative', () => {
  assert.deepEqual(checkPath('C:\\code\\a.md', 'win32'), { ok: true, value: 'C:\\code\\a.md' });
  ['\\\\server\\share\\a.md', '//server/share/a.md', '\\\\?\\C:\\a.md', '\\\\.\\pipe\\x', '\\code\\a.md', 'a.md', '../a.md', '', 'C:\\a\0b']
    .forEach((bad) => assert.equal(checkPath(bad, 'win32').ok, false, bad));
  // The same rules on a Mac or Linux: a full path starts at /.
  assert.deepEqual(checkPath('/Users/a/code/a.md', 'darwin'), { ok: true, value: '/Users/a/code/a.md' });
  assert.deepEqual(checkPath('/home/a/../a/a.md', 'linux'), { ok: true, value: '/home/a/a.md' });
  ['//server/share/a.md', 'C:\\code\\a.md', 'a.md', '../a.md', '', '/a\0b'].forEach((bad) => assert.equal(checkPath(bad, 'linux').ok, false, bad));
  assert.equal(checkPath(process.platform === 'win32' ? 'C:\\code\\a.md' : '/code/a.md').ok, true, 'this machine by default');
});

test('filedoc: a test copy reads and writes only inside its own area unless opened on purpose', () => {
  const root = dir();
  const gate = createGate({ walled: true, roots: [root] });
  assert.equal(gate.allows(path.join(root, 'a.md')), true);
  assert.equal(gate.allows(path.join(os.homedir(), '.claude', 'CLAUDE.md')), false);
  assert.equal(gate.allows(`${root}-other\\a.md`), false, 'a sibling with the same start is outside');
  assert.equal(createGate({ walled: false, roots: [] }).allows('C:\\anything.txt'), true);
});

test('filedoc: a wall whose area is given by another name for it (a link, a short 8.3 name, macOS /var) still lets its own files in', () => {
  const real = dir();
  const alias = `${real}-alias`;
  fs.symlinkSync(real, alias, process.platform === 'win32' ? 'junction' : 'dir');
  fs.writeFileSync(path.join(real, 'a.md'), 'x');
  const gate = createGate({ walled: true, roots: [alias] });
  assert.equal(gate.allows(path.join(alias, 'a.md')), true);
  assert.equal(gate.allows(path.join(real, 'a.md')), true, 'the same file by its real name');
  assert.equal(gate.allows(path.join(alias, 'new.md')), true, 'a new file there');
  assert.equal(gate.allows(path.join(os.tmpdir(), 'elsewhere.md')), false);
});
