/**
 * What a tool printed, ready for the page: terminal colours from public/ansi.js, JSON set out by public/outjson.js,
 * and every letter escaped here, once, as the html is written.
 */
(function (root, factory) {
  const node = typeof module === 'object' && module.exports;
  const api = factory(node ? require('./ansi.js') : root.FlaudeAnsi, node ? require('./outjson.js') : root.FlaudeOutJson);
  if (node) module.exports = api;
  else root.FlaudeToolOut = api;
})(typeof self !== 'undefined' ? self : this, function ({ readAnsi }, { findJson, setOut }) {
  const escape = (text) => text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

  /** A reader of the runs between two places of the whole text; asked in order, `from` never goes back. */
  function slicer(runs) {
    let i = 0;
    let begun = 0;
    return (from, to) => {
      const out = [];
      while (i < runs.length && begun < to) {
        const { text } = runs[i];
        const part = text.slice(Math.max(0, from - begun), to - begun);
        // A piece keeps what it is (its colour, the file it names) when it is cut.
        if (part) out.push({ ...runs[i], text: part });
        if (begun + text.length > to) break;
        begun += text.length;
        i += 1;
      }
      return out;
    };
  }

  // A commit's hash (7 to 40 hex letters, a digit and a letter among them), in plain output: each its own colour,
  // so the same commit is seen again at a glance. Colours go by first appearance in one output: different hashes
  // differ (up to sixteen), and the next one is far round the wheel from the last.
  // Not a piece of a path, a uuid or a file name: nothing of \ / - . right against it.
  const HASH = /(?<![\w\\/.-])(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{7,40}(?![\w\\/.-])/g;
  const HASH_HUES = 16;
  const HASH_STEP = 7;

  /** Plain pieces (no colour of their own yet) cut where a pattern is found; make turns what was found into pieces. */
  function markWith(pieces, pattern, make) {
    return pieces.flatMap((piece) => {
      if (piece.cls) return [piece];
      const out = [];
      let at = 0;
      piece.text.replace(pattern, (found, ...rest) => {
        const from = rest[rest.length - 2];
        if (from > at) out.push({ cls: '', text: piece.text.slice(at, from) });
        out.push(...make(found));
        at = from + found.length;
        return found;
      });
      if (at < piece.text.length) out.push({ cls: '', text: piece.text.slice(at) });
      return out.length ? out : [piece];
    });
  }

  function markHashes(pieces) {
    const seen = new Map();
    const hueOf = (hash) => { if (!seen.has(hash)) seen.set(hash, (seen.size * HASH_STEP) % HASH_HUES); return seen.get(hash); };
    return markWith(pieces, HASH, (hash) => [{ cls: `hsh h${hueOf(hash)}`, text: hash }]);
  }

  // A whole path on this machine: C:\a\b.js, C:/a/b, /c/Users/a, /home/a/b. Not a web address (nothing of : or / before
  // the slash), and not the full stop or bracket that ends the sentence it is in.
  const PATH = /(?:\b[A-Za-z]:[\\/]|(?<![\w.:/~-])\/(?=[\w.@~-]+\/))[^\s"'<>|*?:]*[^\s"'<>|*?.,;:)\]}]/g;
  // A file, not a folder: its last part has a name and an extension.
  const FILE_END = /[^\\/]\.[A-Za-z0-9]{1,8}$/;

  /** The path the file server is asked for: Git Bash's /c/Users/… as C:/Users/…, the rest as written. */
  const fileOf = (found) => found.replace(/^\/([A-Za-z])\//, (all, drive) => `${drive.toUpperCase()}:/`);

  /** Paths in the paths' colour; a file's opens in a tile beside the conversation when clicked (public/client.js, .fl). */
  const markPaths = (pieces) => markWith(pieces, PATH, (found) => [FILE_END.test(found)
    ? { cls: 'pth fl', text: found, path: fileOf(found) } : { cls: 'pth', text: found }]);

  // An HTML tag as printed (source shown by cat, grep, a page fetched): its name, its attributes, their values.
  const TAG = /<\/?[A-Za-z][\w-]*(?:\s+[\w:@.-]+(?:\s*=\s*(?:"[^"\n]*"|'[^'\n]*'|[^\s>"']+))?)*\s*\/?>/g;
  const TAG_PARTS = /(<\/?)([\w-]+)|(\s+)([\w:@.-]+)(?:(\s*=\s*)("[^"\n]*"|'[^'\n]*'|[^\s>"']+))?|(\s*\/?>)/g;

  function tagPieces(tag) {
    const out = [];
    tag.replace(TAG_PARTS, (all, open, name, gap, attr, eq, value, close) => {
      if (name) out.push({ cls: 'mt', text: open }, { cls: 'mtn', text: name });
      else if (attr) {
        out.push({ cls: '', text: gap }, { cls: 'mta', text: attr });
        if (eq) out.push({ cls: 'mt', text: eq }, { cls: 'mts', text: value });
      } else if (close) out.push({ cls: 'mt', text: close });
      return all;
    });
    // Drawn in parts only when the parts give back the whole tag; else it stays as it was.
    return out.map((piece) => piece.text).join('') === tag ? out : [{ cls: '', text: tag }];
  }

  const markTags = (pieces) => markWith(pieces, TAG, tagPieces);

  /** @returns {{text:string, pieces:Array<{cls:string, text:string}>}} text: as printed, without codes or blank end */
  function readOutput(raw) {
    const runs = readAnsi(raw || '');
    const text = runs.map((run) => run.text).join('').replace(/\s+$/, '');
    const between = slicer(runs);
    let from = 0;
    const pieces = findJson(text).flatMap((json) => {
      const before = between(from, json.start);
      from = json.end;
      return before.concat(setOut(text, json));
    });
    // Tags first: a path in an attribute (src="/assets/logo.png") is the page's, not this machine's. Then paths, and
    // hashes last: one inside a path is part of the path.
    return { text, pieces: markHashes(markPaths(markTags(pieces.concat(between(from, text.length))))) };
  }

  /**
   * The end of it: at most so many lines and letters.
   * @returns {{pieces:Array, lines:number, cut:boolean}} lines: how many whole ones were left out
   */
  function tailOf(pieces, lines, chars) {
    const whole = pieces.map((piece) => piece.text).join('');
    const rows = whole.split('\n');
    const from = whole.length - Math.min(rows.slice(-lines).join('\n').length, chars);
    return { pieces: slicer(pieces)(from, whole.length), lines: Math.max(0, rows.length - lines), cut: from > 0 };
  }

  const htmlOf = (pieces) => pieces.map(({ cls, text, path }) => (!cls ? escape(text)
    : `<span class="${cls}"${path ? ` data-path="${escape(path)}" title="打開 ${escape(path)}"` : ''}>${escape(text)}</span>`)).join('');

  return { readOutput, tailOf, htmlOf };
});
