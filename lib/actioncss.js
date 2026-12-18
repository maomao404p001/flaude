/**
 * The one stylesheet rule an action is pointed at. An `element` blank holds a selector as the stylesheet writes
 * it (`.hero h1`), and may say where the rule is (`.hero h1 @ style.css:12`, or only `@ style.css:12`): that is
 * how the Look tool names the rule that sets a value, and how pointing at an element in a page names it. The rule
 * is found in the project's .css files and the <style> blocks of its pages, and only its declarations are changed.
 *
 * Read by hand, not by a CSS library: comments, strings, and rules inside @media / @supports / @layer /
 * @container are understood; nested rules (CSS nesting, SCSS) are stepped over, not looked into.
 */
const INSIDE = /^@(media|supports|layer|container|scope)\b/i;
const PROPERTY = /^-{0,2}[a-zA-Z_][\w-]*$/;
const MAX_SHOWN = 6;

/** The index just past what starts at `i` when that is a comment or a string, else `i`. */
function skip(text, i) {
  if (text[i] === '/' && text[i + 1] === '*') { const end = text.indexOf('*/', i + 2); return end === -1 ? text.length : end + 2; }
  if (text[i] === '"' || text[i] === '\'') {
    let at = i + 1;
    while (at < text.length && text[at] !== text[i] && text[at] !== '\n') at += text[at] === '\\' ? 2 : 1;
    return at + 1;
  }
  return i;
}

/** The index of the `}` that closes the block opened just before `from`. */
function closeOf(text, from, to) {
  let depth = 1;
  for (let i = from; i < to; i += 1) {
    const past = skip(text, i);
    if (past !== i) { i = past - 1; continue; }
    if (text[i] === '{') depth += 1;
    else if (text[i] === '}') { depth -= 1; if (depth === 0) return i; }
  }
  return to;
}

const lineAt = (text, index) => text.slice(0, index).split('\n').length;
const tidy = (selector) => selector.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/\s+/g, ' ').replace(/\s*([>+~,])\s*/g, '$1').trim();

/** A selector list's members (`a, b` → a and b); a comma inside brackets is not a divider. */
function membersOf(selector) {
  let depth = 0;
  let from = 0;
  const found = [];
  for (let i = 0; i < selector.length; i += 1) {
    if (selector[i] === '(' || selector[i] === '[') depth += 1;
    else if (selector[i] === ')' || selector[i] === ']') depth -= 1;
    else if (selector[i] === ',' && depth === 0) { found.push(selector.slice(from, i)); from = i + 1; }
  }
  return found.concat(selector.slice(from)).map(tidy).filter(Boolean);
}

/** The declarations written directly in a rule's body, each with where its value stands in the text. */
function declarationsOf(text, from, to) {
  const found = [];
  let start = from;
  let depth = 0;
  const take = (end) => {
    const colon = text.indexOf(':', start);
    if (colon === -1 || colon >= end) return;
    const property = text.slice(start, colon).replace(/\/\*[\s\S]*?\*\//g, '').trim();
    const raw = text.slice(colon + 1, end);
    if (!PROPERTY.test(property) || !raw.trim()) return;
    const valueStart = colon + 1 + (raw.length - raw.trimStart().length);
    found.push({ property: property.startsWith('--') ? property : property.toLowerCase(), value: raw.trim(), valueStart, valueEnd: valueStart + raw.trim().length, line: lineAt(text, valueStart) });
  };
  for (let i = from; i < to; i += 1) {
    const past = skip(text, i);
    if (past !== i) { i = past - 1; continue; }
    if (text[i] === '(') depth += 1;
    else if (text[i] === ')') depth -= 1;
    else if (text[i] === '{') { i = closeOf(text, i + 1, to); start = i + 1; } else if (text[i] === ';' && depth <= 0) { take(i); start = i + 1; depth = 0; }
  }
  take(to);
  return found;
}

/** Every style rule between two places of a text, those inside conditional at-rules included. */
function rulesIn(text, from = 0, to = text.length) {
  let found = [];
  let prelude = from;
  for (let i = from; i < to; i += 1) {
    const past = skip(text, i);
    // A comment standing before a rule is not part of its selector, nor where it begins.
    if (past !== i) { if (!text.slice(prelude, i).trim()) prelude = past; i = past - 1; continue; }
    if (text[i] === ';' || text[i] === '}') { prelude = i + 1; continue; }
    if (text[i] !== '{') continue;
    const end = closeOf(text, i + 1, to);
    const selector = tidy(text.slice(prelude, i));
    if (selector.startsWith('@')) { if (INSIDE.test(selector)) found = found.concat(rulesIn(text, i + 1, end)); } else if (selector) {
      found.push({ selector, line: lineAt(text, prelude + (text.slice(prelude, i).length - text.slice(prelude, i).trimStart().length)), lastLine: lineAt(text, end), declarations: declarationsOf(text, i + 1, end) });
    }
    i = end;
    prelude = end + 1;
  }
  return found;
}

/** The rules of one file: a stylesheet's, or those of each <style> block of a page. */
function rulesOfFile(file, text) {
  if (!/\.html?$/i.test(file)) return rulesIn(text);
  let found = [];
  const block = /<style\b[^>]*>/gi;
  for (let open = block.exec(text); open; open = block.exec(text)) {
    const from = open.index + open[0].length;
    const close = text.toLowerCase().indexOf('</style', from);
    found = found.concat(rulesIn(text, from, close === -1 ? text.length : close));
  }
  return found;
}

/** `.hero h1 @ style.css:12` → the selector and the place; either may be missing, not both. */
function parseElement(element) {
  const text = String(element || '').trim();
  const placed = /^(.*?)\s*@\s*([^\s@]+?):(\d+)$/.exec(text);
  const selector = tidy(placed ? placed[1] : text);
  if (!selector && !placed) throw new Error('element is a selector as the stylesheet writes it (.hero h1), with or without its place (.hero h1 @ style.css:12)');
  return { selector, file: placed ? placed[2].replace(/\\/g, '/').replace(/^\.?\/+/, '').split('?')[0] : '', line: placed ? Number(placed[3]) : 0 };
}

const placeOf = (one) => `${one.file}:${one.rule.line}`;
const names = (list) => list.slice(0, MAX_SHOWN).join(', ') + (list.length > MAX_SHOWN ? ` and ${list.length - MAX_SHOWN} more` : '');

/** The rules an element names, among all the project's: by place when it gives one, else by selector. */
function rulesFor(all, asked) {
  if (asked.file) {
    const every = [...new Set(all.map((one) => one.file))];
    // The path from the project's top when that is a file; else the one file whose path ends so (a server's /css/x.css).
    // A dev server may name the file by its whole path on disk: then the project's file that path ends with.
    const whole = every.filter((file) => asked.file.endsWith(`/${file}`)).sort((a, b) => b.length - a.length).slice(0, 1);
    const files = every.includes(asked.file) ? [asked.file] : whole.length ? whole : every.filter((file) => file.endsWith(`/${asked.file}`));
    if (files.length !== 1) throw new Error(files.length ? `${asked.file} could be ${names(files)}: give more of its path` : `no stylesheet or page of this project is called ${asked.file}`);
    const at = all.filter((one) => one.file === files[0] && one.rule.line <= asked.line && asked.line <= one.rule.lastLine);
    if (at.length === 0) throw new Error(`line ${asked.line} of ${files[0]} is not inside a rule`);
    const rule = at[at.length - 1];
    if (asked.selector && rule.rule.selector !== asked.selector && !membersOf(rule.rule.selector).includes(asked.selector)) {
      throw new Error(`line ${asked.line} of ${files[0]} is in the rule ${rule.rule.selector}, not ${asked.selector}`);
    }
    return [rule];
  }
  const found = all.filter((one) => one.rule.selector === asked.selector || membersOf(one.rule.selector).includes(asked.selector));
  if (found.length > 0) return found;
  const last = asked.selector.split(/[\s>+~]/).pop();
  const near = all.filter((one) => last && one.rule.selector.includes(last)).map((one) => `${one.rule.selector} @ ${placeOf(one)}`);
  throw new Error(`no rule here has the selector ${asked.selector}${near.length ? `; rules that mention ${last}: ${names(near)}` : ''}`);
}

/** @param {{list:Function, read:Function, write:Function}} tools the action's own tools: nothing here reaches past them */
function createCss(tools) {
  const built = /(^|\/)(dist|build|out|vendor|coverage|\.next|\.cache)\//;
  const sheets = () => tools.list().filter((file) => /\.(css|html?)$/i.test(file) && !/\.min\.css$/i.test(file) && !built.test(file));

  /**
   * Changes declarations of the one rule `element` names. `edit(property, value)` gives a declaration's new
   * value, or nothing to leave it. Exactly one rule must end up changed: none, or several, is said with their places.
   * @returns {{file:string, line:number, selector:string, changed:Array<{property:string, was:string, now:string, line:number}>}}
   */
  function change(element, edit) {
    const asked = parseElement(element);
    const texts = {};
    const all = sheets().flatMap((file) => {
      try { texts[file] = tools.read(file); } catch { return []; }
      return rulesOfFile(file, texts[file]).map((rule) => ({ file, rule }));
    });
    const wanted = rulesFor(all, asked).map((one) => ({ ...one, edits: one.rule.declarations
      .map((d) => ({ ...d, now: edit(d.property, d.value) })).filter((d) => typeof d.now === 'string' && d.now !== d.value) }));
    const hit = wanted.filter((one) => one.edits.length > 0);
    if (hit.length === 0) {
      const sets = wanted.map((one) => `${one.rule.selector} @ ${placeOf(one)} sets ${one.rule.declarations.map((d) => d.property).join(', ') || 'nothing'}`);
      throw new Error(`the rule for ${asked.selector || `${asked.file}:${asked.line}`} does not set that: ${names(sets)}`);
    }
    if (hit.length > 1) throw new Error(`${hit.length} rules for ${asked.selector} set that; say which with its place: ${names(hit.map((one) => `${one.rule.selector} @ ${placeOf(one)}`))}`);
    const [one] = hit;
    const text = one.edits.slice().sort((a, b) => b.valueStart - a.valueStart)
      .reduce((now, d) => now.slice(0, d.valueStart) + d.now + now.slice(d.valueEnd), texts[one.file]);
    tools.write(one.file, text);
    return { file: one.file, line: one.rule.line, selector: one.rule.selector, changed: one.edits.map((d) => ({ property: d.property, was: d.value, now: d.now, line: d.line })) };
  }

  return { change };
}

module.exports = { createCss, rulesIn, rulesOfFile, parseElement, membersOf };
