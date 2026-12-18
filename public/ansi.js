/**
 * Terminal colour codes read out of what a command printed: the words, and how each stretch of them was coloured.
 * Codes are known with their ESC and, as some logs keep them, without it (`[32m`). Without it they look like plain
 * words in brackets, so a bare one counts only where it cannot be read as anything else: `[5m]`, `[30m, 60m]`,
 * `opus[1m]`, `'[32m'` and a written-out `\x1b[32m` in source stay as they are. Every other control code is dropped.
 * Colours come out as names for prose.css (a-red, a-on-red ...), never as values: the theme says what red is.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.FlaudeAnsi = api;
})(typeof self !== 'undefined' ? self : this, function () {
  const NAMES = ['black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white'];
  const HUES = [[20, 'red'], [70, 'yellow'], [165, 'green'], [200, 'cyan'], [260, 'blue'], [330, 'magenta'], [361, 'red']];
  const PLAIN = Object.freeze({ fg: '', bg: '', bold: false, dim: false, italic: false, under: false, strike: false, inverse: false });

  // In order: a title or link (OSC), the other strings, a CSI whole or cut off, any other escape, a bare code, a control letter.
  const CODE = new RegExp([
    '\\x1b\\][^\\x07\\x1b\\n]*(?:\\x07|\\x1b\\\\)?',
    '\\x1b[PX^_][^\\x1b\\n]*(?:\\x1b\\\\)?',
    '(?:\\x1b\\[|\\x9b)([0-?]*)[ -/]*([@-~])?',
    '\\x1b[ -/]*[0-~]?',
    '[\\u241b\\ufffd]?\\[(\\?\\d{1,4}[hl]|[\\d;]*[mKGAJ])',
    '[\\x00-\\x08\\x0b\\x0c\\x0e-\\x1f\\x7f-\\x9f]',
  ].join('|'), 'g');

  // What follows the `m` of `[5m]`, `[5m30s]`, `[45ms]`, `[30m, 60m]`, `[5m:1m]`: a length of time, not a colour.
  const UNIT = '(?:ms|mins?|[smhd])';
  const TIME = `(?:s|ins?|inutes?)?(?:\\s*[,:–~-]\\s*\\d+(?:\\.\\d+)?\\s*${UNIT}?|\\s*\\d+(?:\\.\\d+)?\\s*${UNIT})*\\s*\\]`;
  const TIME_HERE = new RegExp(TIME, 'y');
  // A code that ends a colour: where one stands, the bare codes around it are codes too.
  const CLOSER = new RegExp(`(?<!\\\\)\\[(?:(?:0|2[2-9]|39|49)m(?!${TIME})|m\\[K)`);
  const NEXT_CODE = /\[(?:\?\d+[hl]|[\d;]+[mKGAJ])(?!\])/y;
  const WRITTEN = /(?:\\|\\u001b|\\u\{1b\}|\\x1b|\\033|\\e)$/i;

  const matchesAt = (regex, text, at) => { regex.lastIndex = at; return regex.test(text); };

  function nameOfRgb(r, g, b) {
    const most = Math.max(r, g, b);
    const span = most - Math.min(r, g, b);
    if (span < 30) return most < 60 ? 'black' : most > 190 ? 'white' : 'gray';
    const sixth = most === r ? ((g - b) / span + 6) % 6 : most === g ? (b - r) / span + 2 : (r - g) / span + 4;
    return HUES.find(([until]) => sixth * 60 < until)[1];
  }

  /** One of the 256: the sixteen by name, the cube and the greys by what they look like. */
  function nameOf256(n) {
    if (n < 16) return n === 8 ? 'gray' : NAMES[n % 8];
    if (n >= 232) return nameOfRgb(...Array(3).fill(8 + (n - 232) * 10));
    const level = (v) => (v ? 55 + v * 40 : 0);
    const at = n - 16;
    return nameOfRgb(level(Math.floor(at / 36)), level(Math.floor(at / 6) % 6), level(at % 6));
  }

  /** `38;5;n` and `38;2;r;g;b`: the colour's name and how many numbers it took; null when it is neither. */
  function extended(codes) {
    const fits = (n) => n <= 255;
    if (codes[1] === 5 && codes.length >= 3 && fits(codes[2])) return { name: nameOf256(codes[2]), took: 3 };
    if (codes[1] === 2 && codes.length >= 5 && codes.slice(2, 5).every(fits)) return { name: nameOfRgb(...codes.slice(2, 5)), took: 5 };
    return null;
  }

  const CHANGES = { 1: { bold: true }, 2: { dim: true }, 3: { italic: true }, 4: { under: true }, 5: {}, 6: {}, 7: { inverse: true }, 8: {}, 9: { strike: true },
    21: { under: true }, 22: { bold: false, dim: false }, 23: { italic: false }, 24: { under: false }, 25: {}, 27: { inverse: false }, 28: {}, 29: { strike: false },
    39: { fg: '' }, 49: { bg: '' }, 53: {}, 55: {} };

  function oneCode(style, n) {
    if (n === 0) return PLAIN;
    if (n >= 30 && n <= 37) return { ...style, fg: NAMES[n - 30] };
    if (n >= 90 && n <= 97) return { ...style, fg: n === 90 ? 'gray' : NAMES[n - 90] };
    if (n >= 40 && n <= 47) return { ...style, bg: NAMES[n - 40] };
    if (n >= 100 && n <= 107) return { ...style, bg: n === 100 ? 'gray' : NAMES[n - 100] };
    return CHANGES[n] ? { ...style, ...CHANGES[n] } : null;
  }

  /** @returns {{style:object, known:boolean}} the style after a code; known: every number in it means something */
  function afterCode(style, params) {
    const codes = params.split(/[;:]/).map(Number);
    let now = style;
    let known = true;
    for (let i = 0; i < codes.length;) {
      if (codes[i] === 38 || codes[i] === 48) {
        const colour = extended(codes.slice(i));
        if (!colour) return { style: now, known: false };
        now = { ...now, [codes[i] === 38 ? 'fg' : 'bg']: colour.name };
        i += colour.took;
      } else {
        const next = oneCode(now, codes[i]);
        known = known && Boolean(next);
        now = next || now;
        i += 1;
      }
    }
    return { style: now, known };
  }

  /** Whether `[...` without its ESC is a code here. @param {boolean} glued a code ended just before it */
  function isBareCode(text, at, whole, body, glued, closed) {
    const end = at + whole.length;
    const next = text[end] || '';
    if (whole[0] !== '[') return true; // the mark some programs print for the ESC stands before it
    if (WRITTEN.test(text.slice(Math.max(0, at - 8), at))) return false;
    if (/['"`]/.test(text[at - 1] || '') && /['"`]/.test(next)) return false;
    if (body[0] === '?') return next !== ']';
    if (!body.endsWith('m')) return next !== ']' && (glued || (body.length > 1 && matchesAt(NEXT_CODE, text, end)));
    if (body === 'm') return closed && next !== ']';
    if (matchesAt(TIME_HERE, text, end) || !afterCode(PLAIN, body.slice(0, -1)).known) return false;
    return closed || /[^\s,.;:)…]/.test(next);
  }

  function classOf(style) {
    const fg = style.fg === 'black' || style.fg === 'white' ? 'fg' : style.fg;
    const ground = style.inverse ? style.fg || 'fg' : style.bg;
    const on = ground === 'black' || ground === 'white' || ground === 'gray' ? 'fg' : ground;
    return [fg && `a-${fg}`, on && `a-on-${on}`, ...['bold', 'dim', 'italic', 'under', 'strike'].map((key) => style[key] && `a-${key}`)].filter(Boolean).join(' ');
  }

  /** @returns {Array<{cls:string, text:string}>} the words in order, without a code among them */
  function readAnsi(raw) {
    const text = String(raw).replace(/\r+\n/g, '\n').replace(/\r/g, '\n');
    const closed = CLOSER.test(text);
    const runs = [];
    let style = PLAIN;
    let from = 0;
    let codeEnd = -1;
    const say = (until) => { if (until > from) runs.push({ cls: classOf(style), text: text.slice(from, until) }); };
    for (const found of text.matchAll(CODE)) {
      const [whole, params, final, body] = found;
      const at = found.index;
      if (body !== undefined && !isBareCode(text, at, whole, body, codeEnd === at, closed)) continue;
      say(at);
      from = at + whole.length;
      codeEnd = from;
      const bare = body !== undefined && body.endsWith('m') ? body.slice(0, -1) : null;
      const numbers = final === 'm' && /^[\d;:]*$/.test(params) ? params : bare;
      if (numbers !== null) style = afterCode(style, numbers).style;
    }
    say(text.length);
    return runs;
  }

  return { readAnsi };
});
