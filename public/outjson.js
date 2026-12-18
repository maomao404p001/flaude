/**
 * JSON found inside what a tool printed, whole or cut off, set out a line a field with its keys and values told
 * apart. Nothing is added or changed: a JSON that stops halfway is set out as far as it goes and not closed, and
 * numbers and strings stand letter for letter as printed.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.FlaudeOutJson = api;
})(typeof self !== 'undefined' ? self : this, function () {
  // A list of plain values this short stays on one line.
  const FLAT = 72;
  // JSON that already has lines no longer than this keeps them.
  const TIDY = 120;
  // A line cut off in the middle of JSON, with other words after it, is taken for JSON only from this length on.
  const LONG_CUT = 80;
  // Past this, output is shown as printed.
  const MOST = 200000;
  // Nested deeper than this it is no data anyone reads, and a run of brackets would be read again from each one.
  const DEEPEST = 100;
  const WORDS = ['true', 'false', 'null'];
  const NUMBER = /-?\d*(?:\.\d*)?(?:[eE][+-]?\d*)?/y;
  const WHOLE_NUMBER = /^-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?$/;

  /** Where the string that opens at `at` ends; `end` when it is cut off, -1 when it is no JSON string. */
  function stringEnd(text, at, end) {
    for (let i = at + 1; i < end; i += 1) {
      if (text[i] === '"') return i + 1;
      if (text[i] < ' ') return -1;
      if (text[i] === '\\') i += 1;
    }
    return end;
  }

  /** A string, number or word at `at`. @returns {{type:string, at:number, end:number}|null} */
  function plainValue(text, at, end) {
    if (text[at] === '"') {
      const stop = stringEnd(text, at, end);
      return stop === -1 ? null : { type: 's', at, end: stop };
    }
    if (/[-\d]/.test(text[at])) {
      NUMBER.lastIndex = at;
      const stop = Math.min(end, at + NUMBER.exec(text)[0].length);
      return stop === end || WHOLE_NUMBER.test(text.slice(at, stop)) ? { type: 'n', at, end: stop } : null;
    }
    const word = WORDS.find((one) => text.startsWith(one, at) || (end - at < one.length && one.startsWith(text.slice(at, end))));
    return word ? { type: 'w', at, end: Math.min(end, at + word.length) } : null;
  }

  /**
   * Reads JSON from the bracket at `start`, up to `end` at most.
   * @returns {{tokens:Array, end:number, cut:boolean, keys:number}|null} null when it is not JSON
   */
  function scan(text, start, end) {
    const open = [];
    const tokens = [];
    let keys = 0;
    let want = 'value';
    const take = (type, at, stop) => { tokens.push({ type, at, end: stop }); return stop; };
    let i = start;
    while (i < end) {
      const c = text[i];
      const inside = open[open.length - 1];
      if (c === ' ' || c === '\n' || c === '\t') { i += 1; continue; }
      if ((c === '}' || c === ']') && c === inside && (want === 'next' || want === 'first')) {
        i = take(c, i, i + 1);
        open.pop();
        if (!open.length) return { tokens, end: i, cut: false, keys };
        want = 'next';
      } else if (want === 'next') {
        if (c !== ',') return null;
        i = take(',', i, i + 1);
        want = inside === '}' ? 'key' : 'value';
      } else if (want === 'colon') {
        if (c !== ':') return null;
        i = take(':', i, i + 1);
        keys += 1;
        want = 'value';
      } else if (want === 'key' || (want === 'first' && inside === '}')) {
        const stop = c === '"' ? stringEnd(text, i, end) : -1;
        if (stop === -1) return null;
        i = take('k', i, stop);
        want = 'colon';
      } else if (c === '{' || c === '[') {
        if (open.length === DEEPEST) return null;
        i = take(c, i, i + 1);
        open.push(c === '{' ? '}' : ']');
        want = 'first';
      } else {
        const value = plainValue(text, i, end);
        if (!value) return null;
        tokens.push(value);
        i = value.end;
        want = 'next';
      }
    }
    return tokens.length ? { tokens, end: tokens[tokens.length - 1].end, cut: true, keys } : null;
  }

  /** Whether what was read is JSON worth setting out, and not `[1]` or a list of numbers in a sentence. */
  function isData(text, start, found) {
    if (found.keys > 0) return true;
    const before = text.slice(text.lastIndexOf('\n', start - 1) + 1, start);
    if (text[start] !== '[' || before.trim() || !/^[ \t…]*(?:\n|$)/.test(text.slice(found.end, found.end + 200))) return false;
    const values = found.tokens.filter((one) => 'snw'.includes(one.type));
    return values.length >= 2 || (!found.cut && values.some((one) => one.type === 's'));
  }

  function readAt(text, start, last) {
    const all = scan(text, start, last);
    if (all) return isData(text, start, all) ? all : null;
    const turn = text.indexOf('\n', start);
    if (turn === -1 || turn - start < LONG_CUT) return null;
    const line = scan(text, start, turn);
    return line && line.cut && line.keys > 0 ? line : null;
  }

  /** @returns {Array<{start:number, end:number, tokens:Array}>} every stretch of JSON, in order */
  function findJson(text) {
    if (text.length > MOST) return [];
    // The server ends an output it cut with … (lib/rows.js): the mark is not part of the JSON.
    const last = text.endsWith('…') ? text.length - 1 : text.length;
    const found = [];
    const opening = /[{[]/g;
    for (let m = opening.exec(text); m; m = opening.exec(text)) {
      const here = readAt(text, m.index, last);
      if (here) {
        found.push({ start: m.index, end: here.end, tokens: here.tokens });
        opening.lastIndex = here.end;
      }
    }
    return found;
  }

  /** For each opening bracket, whether what it holds is set out a line each: not when empty, nor a short plain list. */
  function spreadOf(tokens) {
    const spread = {};
    const open = [];
    const close = (at, stop) => {
      const held = tokens.slice(at + 1, stop);
      const plainList = tokens[at].type === '[' && !held.some((one) => one.type === '{' || one.type === '[');
      const width = held.reduce((sum, one) => sum + one.end - one.at + (one.type === ',' ? 1 : 0), 2);
      spread[at] = held.length > 0 && !(plainList && width <= FLAT);
    };
    tokens.forEach((one, i) => {
      if (one.type === '{' || one.type === '[') open.push(i);
      else if (one.type === '}' || one.type === ']') close(open.pop(), i);
    });
    open.forEach((at) => close(at, tokens.length));
    return spread;
  }

  const CLASS = { k: 'j-key', s: 'j-str', n: 'j-num', w: 'j-num' };

  /** What stands before each token when the JSON is set out anew. */
  function gapsOf(tokens, base) {
    const spread = spreadOf(tokens);
    const open = [];
    const line = (depth) => `\n${base}${'  '.repeat(depth)}`;
    return tokens.map((one, i) => {
      const before = i ? tokens[i - 1].type : '';
      const closes = one.type === '}' || one.type === ']';
      const wide = open.length > 0 && spread[open[open.length - 1]];
      if (closes) open.pop();
      const depth = open.length;
      if (one.type === '{' || one.type === '[') open.push(i);
      if (closes) return wide ? line(depth) : '';
      if (before === ':') return ' ';
      if (before === ',') return wide ? line(depth) : ' ';
      return (before === '{' || before === '[') && wide ? line(depth) : '';
    });
  }

  /** One stretch of JSON as coloured pieces, set out unless it already was. */
  function setOut(text, { start, end, tokens }) {
    const rows = text.slice(start, end).split('\n');
    const tidy = rows.length > 1 && rows.every((row) => row.length <= TIDY);
    const base = /^[ \t]*/.exec(text.slice(text.lastIndexOf('\n', start - 1) + 1, start))[0];
    const gaps = tidy ? tokens.map((one, i) => (i ? text.slice(tokens[i - 1].end, one.at) : '')) : gapsOf(tokens, base);
    return tokens.flatMap((one, i) => [{ cls: '', text: gaps[i] }, { cls: CLASS[one.type] || 'j-p', text: text.slice(one.at, one.end) }])
      .filter((piece) => piece.text);
  }

  return { findJson, setOut };
});
