/**
 * Changes one colour in the project's stylesheets. Blanks: from, color, element (optional).
 * `from` is either the name of a CSS custom property (its definition gets the new value, wherever it is
 * defined) or the colour as it is written now (#b45309, rgb(...)): then every place that colour stands.
 * With `element` (a selector as the stylesheet writes it, with or without `@ file:line`) only that rule is
 * changed, and `from` may also be a property of it (color, background, border): the colour in its value.
 */
const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const isLiteral = (from) => /^#[0-9a-fA-F]{3,8}$/.test(from) || /^[a-zA-Z]+\(.*\)$/.test(from);

/** #abc and #aabbcc are one colour: both spellings of the one asked for. */
function spellings(hex) {
  const digits = hex.slice(1).toLowerCase();
  const long = digits.length === 3 || digits.length === 4 ? digits.split('').map((one) => one + one).join('') : digits;
  const short = /^(?:(.)\1)+$/.test(long) ? long.replace(/(.)\1/g, '$1') : null;
  return [long].concat(short ? [short] : []);
}

/** What to look for and what to put, for a colour as written or a variable's definition. */
function matcher(from, color) {
  if (/^#[0-9a-fA-F]{3,8}$/.test(from)) return { pattern: new RegExp(`#(?:${spellings(from).join('|')})(?![0-9a-fA-F])`, 'gi'), put: () => color, what: from };
  if (isLiteral(from)) return { pattern: new RegExp(escape(from).replace(/\s+/g, '\\s*').replace(/,/g, '\\s*,\\s*'), 'gi'), put: () => color, what: from };
  const name = from.startsWith('--') ? from : `--${from}`;
  if (!/^--[A-Za-z0-9_-]+$/.test(name)) throw new Error(`${from} is neither the name of a CSS variable nor a colour written as #hex or rgb()/hsl()`);
  // The definition only (`--accent: value`), never a use (`var(--accent)`); the space before `;` or `}` stays.
  const pattern = new RegExp(`(^|[{;\\s])(${name}\\s*:\\s*)([^;}]*?)(\\s*)(?=[;}])`, 'g');
  return { pattern, put: (all, lead, key, old, tail) => `${lead}${key}${color}${tail}`, what: name, variable: true };
}

/** The colour inside one declaration's value replaced: the one written as #hex, a function or var(), or a value of one word. */
function inValue(value, color) {
  const written = /#[0-9a-fA-F]{3,8}(?![0-9a-fA-F])|\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color|color-mix|var)\((?:[^()]|\([^()]*\))*\)/g;
  const found = value.match(written) || [];
  if (found.length === 1) return value.replace(written, color);
  if (found.length === 0 && /^[a-zA-Z]+$/.test(value)) return color;
  throw new Error(`"${value}" has ${found.length || 'no'} colours written as #hex or a function; give the colour it is now as from`);
}

/** One rule only: the colour as written in it, or the colour of one of its properties, or a colour word in it. */
function inRule(tools, { element, from, color }) {
  if (isLiteral(from)) return tools.css.change(element, (property, value) => value.replace(matcher(from, color).pattern, color));
  let named = false;
  const byProperty = (property, value) => {
    if (property !== from && property !== from.toLowerCase() && property !== `--${from}`) return undefined;
    named = true;
    return inValue(value, color);
  };
  try { return tools.css.change(element, byProperty); } catch (err) {
    if (named || !/^[a-zA-Z]+$/.test(from)) throw err;
    const word = new RegExp(`(^|[\\s,(])${escape(from)}(?=$|[\\s,);])`, 'gi');
    return tools.css.change(element, (property, value) => value.replace(word, (all, lead) => `${lead}${color}`));
  }
}

module.exports = async ({ params, tools }) => {
  const from = params.from.trim();
  if (params.element) {
    const done = inRule(tools, { element: params.element, from, color: params.color });
    return { note: `${done.selector}（${done.file}:${done.line}）${done.changed.map((one) => `${one.property}: ${one.was} → ${one.now}`).join('；')}` };
  }
  const built = /(^|\/)(dist|build|out|vendor|coverage|\.next|\.cache)\//;
  const sheets = tools.list().filter((file) => /\.(css|scss|less|html|htm|vue|svelte)$/i.test(file) && !/\.min\.css$/i.test(file) && !built.test(file));
  const how = matcher(from, params.color);
  let places = 0;
  let files = 0;
  sheets.forEach((file) => {
    let count = 0;
    try { count = tools.replace(file, how.pattern, how.put); } catch { count = 0; }
    places += count;
    files += count > 0 ? 1 : 0;
  });
  if (places === 0) throw new Error(how.variable ? `no stylesheet here defines ${how.what}` : `no stylesheet here has the colour ${how.what}`);
  return { note: `${how.what} → ${params.color}：${places} 處，${files} 個檔` };
};
