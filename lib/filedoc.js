/**
 * Files opened in a file tile: read as the page needs them, saved as they were. No walls on the person's own
 * Flaude: he may open and save any file his account can. What is kept:
 *
 * - the line endings and the encoding a file had (UTF-8, UTF-8 with BOM, UTF-16 LE), so a save changes only
 *   what he changed; a file that is not one of those is shown as what it is and never saved over;
 * - a save is atomic (a file beside it, then renamed over it) and refused when the file changed on disk since
 *   it was read (the version is a hash of its bytes), with what is on disk now;
 * - only a full local path: no network share (opening one would send his Windows credentials to that host),
 *   no device path;
 * - a test copy of Flaude reads and writes only inside its own area (createGate), as it touches no session of his.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const TEXT_MAX = 2 * 1024 * 1024;
const IMAGE_MAX = 30 * 1024 * 1024;
const SNIFF = 8000;
const IMAGES = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.bmp': 'image/bmp',
  '.ico': 'image/x-icon', '.svg': 'image/svg+xml', '.avif': 'image/avif' };
const BOM8 = Buffer.from([0xef, 0xbb, 0xbf]);
const BOM16 = Buffer.from([0xff, 0xfe]);

const versionOf = (bytes) => crypto.createHash('sha1').update(bytes).digest('hex');

/** @returns {{ok:true, value:string}|{ok:false, error:string}} */
/** @param {string} [platform] whose path rules: this machine's unless a test asks for another's */
function checkPath(file, platform = process.platform) {
  const flavour = platform === 'win32' ? path.win32 : path.posix;
  if (typeof file !== 'string' || !file || file.length > 1000 || file.includes('\0')) return { ok: false, error: '路徑不對' };
  if (/^[\\/]{2}/.test(file)) return { ok: false, error: '不開網路上的分享資料夾或裝置路徑' };
  if (!flavour.isAbsolute(file) || (platform === 'win32' && !/^[A-Za-z]:[\\/]/.test(file))) return { ok: false, error: '要完整的路徑' };
  return { ok: true, value: flavour.resolve(file) };
}

function decode(bytes) {
  if (bytes.subarray(0, 3).equals(BOM8)) return { encoding: 'utf8bom', raw: bytes.subarray(3).toString('utf8') };
  if (bytes.subarray(0, 2).equals(BOM16)) return { encoding: 'utf16le', raw: bytes.subarray(2).toString('utf16le') };
  if (bytes.subarray(0, SNIFF).includes(0)) return null;
  try { return { encoding: 'utf8', raw: new TextDecoder('utf-8', { fatal: true }).decode(bytes) }; } catch { return null; }
}

function encode(text, encoding) {
  if (encoding === 'utf16le') return Buffer.concat([BOM16, Buffer.from(text, 'utf16le')]);
  const body = Buffer.from(text, 'utf8');
  return encoding === 'utf8bom' ? Buffer.concat([BOM8, body]) : body;
}

/** Whichever line ending the file has more of; a file with none takes the machine's. */
function eolOf(raw) {
  const crlf = (raw.match(/\r\n/g) || []).length;
  const lf = (raw.match(/\n/g) || []).length - crlf;
  if (crlf === 0 && lf === 0) return process.platform === 'win32' ? 'crlf' : 'lf';
  return crlf > lf ? 'crlf' : 'lf';
}

/**
 * @returns {{kind:'text', text:string, eol:string, encoding:string, version:string, size:number, mtime:number}
 *   |{kind:'image'|'binary'|'large'|'missing'|'folder', size?:number, mime?:string, mtime?:number}}
 */
function readFileFor(file) {
  let stat;
  try { stat = fs.statSync(file); } catch { return { kind: 'missing' }; }
  if (stat.isDirectory()) return { kind: 'folder' };
  // A device or a pipe is read only by blocking the server: only plain files are opened.
  if (!stat.isFile()) return { kind: 'binary', size: 0, mtime: stat.mtimeMs };
  const base = { size: stat.size, mtime: stat.mtimeMs };
  const mime = IMAGES[path.extname(file).toLowerCase()];
  if (mime) return { kind: 'image', mime, ...base };
  if (stat.size > TEXT_MAX) return { kind: 'large', ...base };
  const bytes = fs.readFileSync(file);
  const read = decode(bytes);
  if (!read) return { kind: 'binary', ...base };
  return { kind: 'text', text: read.raw.replace(/\r\n/g, '\n'), eol: eolOf(read.raw), encoding: read.encoding, version: versionOf(bytes), ...base };
}

/** A picture's bytes, for the page to show; nothing else is handed out raw. */
function imageOf(file) {
  const mime = IMAGES[path.extname(file).toLowerCase()];
  if (!mime) return null;
  try {
    const stat = fs.statSync(file);
    if (!stat.isFile() || stat.size > IMAGE_MAX) return null;
    return { mime, bytes: fs.readFileSync(file) };
  } catch { return null; }
}

/**
 * @param {string} text with \n line endings, as the page has it
 * @returns {{ok:true, version:string}|{ok:false, error:string, changed?:true, disk?:object}}
 */
function saveFileFor(file, text, version) {
  const now = readFileFor(file);
  if (now.kind !== 'text') return { ok: false, error: now.kind === 'missing' ? '檔案不在了' : '這個檔案不是能在這裡存的文字檔' };
  if (now.version !== version) return { ok: false, changed: true, error: '磁碟上的檔案在你打開之後改過了', disk: now };
  const bytes = encode(now.eol === 'crlf' ? text.replace(/\r?\n/g, '\r\n') : text.replace(/\r\n/g, '\n'), now.encoding);
  const beside = path.join(path.dirname(file), `.${path.basename(file)}.flaude-${crypto.randomBytes(4).toString('hex')}`);
  try {
    fs.writeFileSync(beside, bytes, { flag: 'wx' });
    fs.renameSync(beside, file);
  } catch (err) {
    fs.rmSync(beside, { force: true });
    return { ok: false, error: `存不進去：${err.code || err.message}` };
  }
  return { ok: true, version: versionOf(bytes) };
}

const keyOf = (dir) => {
  const plain = path.resolve(dir).replace(/[\\/]+$/, '');
  return process.platform === 'win32' ? plain.toLowerCase() : plain;
};

/** Where this Flaude may read and write: anywhere, or (a test copy) only inside its own roots, links followed first. */
/** Where a path really is: links followed, and for a name not there yet, the real place of its nearest folder that is. */
function realOf(file) {
  const whole = path.resolve(file);
  let here = whole;
  let rest = '';
  for (;;) {
    try { return path.join(fs.realpathSync.native(here), rest); } catch { /* not there yet: try its folder */ }
    const up = path.dirname(here);
    if (up === here) return whole;
    rest = path.join(path.basename(here), rest);
    here = up;
  }
}

function createGate({ walled, roots }) {
  // The roots by their real names too: a file is compared by where it really is, and a root given by another name
  // for the same place (a link, a short 8.3 name such as RUNNER~1, macOS's /var for /private/var) would match nothing.
  const inside = [...new Set(roots.flatMap((root) => [keyOf(root), keyOf(realOf(root))]))];
  function allows(file) {
    if (!walled) return true;
    const key = keyOf(realOf(file));
    return inside.some((root) => key === root || key.startsWith(`${root}${path.sep}`));
  }
  return { allows };
}

module.exports = { readFileFor, saveFileFor, imageOf, checkPath, createGate, realOf, versionOf, TEXT_MAX };
