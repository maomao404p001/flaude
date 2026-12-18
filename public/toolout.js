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
        const { cls, text } = runs[i];
        const part = text.slice(Math.max(0, from - begun), to - begun);
        if (part) out.push({ cls, text: part });
        if (begun + text.length > to) break;
        begun += text.length;
        i += 1;
      }
      return out;
    };
  }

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
    return { text, pieces: pieces.concat(between(from, text.length)) };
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

  const htmlOf = (pieces) => pieces.map(({ cls, text }) => (cls ? `<span class="${cls}">${escape(text)}</span>` : escape(text))).join('');

  return { readOutput, tailOf, htmlOf };
});
