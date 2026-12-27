/**
 * The Sift tool: a long text file (a log, the saved output of a test run) read by the model on this machine
 * (lib/localmodel.js), a few lines at a time. The model only names line numbers; the lines themselves are put in from
 * the file, so what Claude gets is always what stands there. What could not be read is said, never passed over.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const CHUNK_LINES = 40;
const CHUNK_CHARS = 6000;
const LINE_CHARS = 400;
const MAX_BYTES = 20 * 1024 * 1024;
const MAX_PICKS = 60;
const QUESTION_MAX = 500;
// Under the MCP server's own limit (lib/htmlmcp.js CALL_TIMEOUT_MS): what was read by then is the answer.
const TOTAL_MS = 100000;
// Files that hold secrets are not read out by a tool that was asked for a log.
const SECRET = /^(\.env(\..*)?|.*\.(pem|key|pfx|p12)|id_(rsa|ed25519|ecdsa)|\.?credentials(\.json)?|door\.token)$/i;

const said = (text, isError = false) => ({ status: 200, result: { content: [{ type: 'text', text }], isError } });
const clip = (line) => (line.length > LINE_CHARS ? `${line.slice(0, LINE_CHARS)}…` : line);

/** A path as Git Bash writes it, as Windows has it: /c/code/x, /tmp/x. */
function nativePath(file, platform = process.platform) {
  if (platform !== 'win32') return file;
  const drive = /^\/([a-z])(\/.*)?$/i.exec(file);
  if (drive) return `${drive[1].toUpperCase()}:${drive[2] || '/'}`;
  return /^\/tmp\//.test(file) ? path.join(os.tmpdir(), file.slice(5)) : file;
}

function inside(root, file) {
  const rel = path.relative(root, file);
  return Boolean(rel) && rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
}

/** The lines from `from` on, in pieces small enough to be read well: {from, lines}. */
function chunksOf(lines, from) {
  const chunks = [];
  for (let at = from; at < lines.length;) {
    let end = at;
    for (let chars = 0; end < lines.length && end - at < CHUNK_LINES && (end === at || chars + lines[end].length <= CHUNK_CHARS); end += 1) chars += Math.min(lines[end].length, LINE_CHARS);
    chunks.push({ from: at, lines: lines.slice(at, end) });
    at = end;
  }
  return chunks;
}

/**
 * @param {{model:object, convOf:(key:string)=>string|undefined, folderOf:(conv:string)=>string, tempDir?:string, totalMs?:number}} deps
 */
function createSift({ model, convOf, folderOf, tempDir = os.tmpdir(), totalMs = TOTAL_MS }) {
  // One card, one question at a time.
  let last = Promise.resolve();

  /** The file's lines, or what is wrong with it. Only from the conversation's own folder and the temp folder. */
  function open(conv, asked) {
    const folder = folderOf(conv);
    if (typeof asked !== 'string' || !asked.trim()) return { error: '`file` is missing.' };
    if (!folder) return { error: 'This conversation works in no folder.' };
    const named = path.resolve(folder, nativePath(asked.trim()));
    let file;
    try { file = fs.realpathSync(named); } catch { return { error: `There is no file ${named}.` }; }
    const roots = [folder, tempDir].map((dir) => { try { return fs.realpathSync(dir); } catch { return ''; } }).filter(Boolean);
    if (!roots.some((root) => inside(root, file))) return { error: 'Sift reads only files in this project\'s folder or the temp folder.' };
    if (SECRET.test(path.basename(file)) || SECRET.test(path.basename(named))) return { error: 'Sift does not read files that hold secrets.' };
    const stat = fs.statSync(file);
    if (!stat.isFile()) return { error: `${named} is not a file.` };
    if (stat.size > MAX_BYTES) return { error: 'The file is over 20 MB: cut out a part first.' };
    const text = fs.readFileSync(file, 'utf8');
    if (text.includes('\0')) return { error: 'This is not a UTF-8 text file.' };
    return { lines: text.replace(/\r?\n$/, '').split(/\r?\n/) };
  }

  async function read(lines, from, question, signal) {
    const picked = new Set();
    const unread = [];
    let next = from;
    for (const chunk of chunksOf(lines, from)) {
      if (signal.aborted || picked.size > MAX_PICKS) break;
      const text = chunk.lines.map((line, i) => `${chunk.from + i + 1}: ${clip(line)}`).join('\n');
      let got;
      try { got = await model.pick(text, question, signal); } catch (err) {
        if (signal.aborted) break;
        return { picked, unread, next, error: err.message };
      }
      const end = chunk.from + chunk.lines.length;
      const own = (got || []).filter((n) => n > chunk.from && n <= end);
      own.forEach((n) => picked.add(n));
      // No list, or only numbers of lines it was not shown: that is no answer about these.
      if (!got || (got.length && !own.length)) unread.push(`${chunk.from + 1}-${end}`);
      next = end;
    }
    return { picked, unread, next };
  }

  function answerOf(lines, from, { picked, unread, next, error }) {
    if (next === from) return said(`The local model read nothing${error ? ` (${error})` : ' in time'}. Nothing is known about the file: use Grep or Read.`, true);
    const all = [...picked].sort((a, b) => a - b);
    const shown = all.slice(0, MAX_PICKS);
    const long = lines.slice(from, next).map((line, i) => (line.length > LINE_CHARS ? from + i + 1 : 0)).filter(Boolean);
    return said([
      `Read lines ${from + 1}-${next} of ${lines.length} with the model on this machine; it picked ${all.length || 'none'}.`,
      ...shown.map((n) => `${n}: ${clip(lines[n - 1])}`),
      all.length > shown.length ? `${all.length - shown.length} more were picked: ask something narrower.` : '',
      unread.length ? `NOT read (no usable answer): lines ${unread.join(', ')}.` : '',
      long.length ? `Only the first ${LINE_CHARS} characters were read of ${long.length} long lines: ${long.slice(0, 10).join(', ')}${long.length > 10 ? ', …' : ''}.` : '',
      next < lines.length ? `NOT read yet: lines ${next + 1}-${lines.length}${error ? ` (${error})` : ''}. Call again with from: ${next + 1}.` : '',
      'It can miss lines. Before saying there is nothing, check with Grep or the exit code.',
    ].filter(Boolean).join('\n'));
  }

  /** @returns {Promise<{status:403}|{status:200, result:{content:Array, isError:boolean}}>} */
  async function call({ key, args }) {
    const conv = typeof key === 'string' ? convOf(key) : undefined;
    if (!conv) return { status: 403 };
    const { file, question, from = 1 } = args && typeof args === 'object' ? args : {};
    if (typeof question !== 'string' || !question.trim() || question.length > QUESTION_MAX) return said(`\`question\` must be 1 to ${QUESTION_MAX} characters.`, true);
    if (!Number.isInteger(from) || from < 1) return said('`from` must be a line number, 1 or more.', true);
    // The time counts from the call, waiting for its turn included.
    const signal = AbortSignal.timeout(totalMs);
    // The file is read when its turn comes: those waiting hold nothing.
    const turn = last.then(async () => {
      const { lines, error } = open(conv, file);
      if (error) return said(error, true);
      if (from > lines.length) return said(`The file has ${lines.length} lines.`, true);
      return answerOf(lines, from - 1, await read(lines, from - 1, question.trim(), signal));
    });
    last = turn.catch(() => undefined);
    return turn;
  }

  return { call };
}

module.exports = { createSift, chunksOf, nativePath, MAX_PICKS };
