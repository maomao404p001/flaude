/**
 * Look's answer to "which rule sets this?": for an element Claude names by selector and the properties it asks
 * about, the winning rule of the page's own styles with its file and line (lib/looksources.js, as for layout
 * problems), and that rule written as an action's `element` blank (lib/actioncss.js), ready to give to Act.
 * A property the element only inherits is traced to the ancestor's rule it comes from.
 */
const { winners, placeOf } = require('./looksources');

const MAX_SETS = 6;
const MAX_PROPS = 8;
const MAX_SELECTOR = 200;
const PROPERTY = /^-{0,2}[a-zA-Z][a-zA-Z0-9-]{0,60}$/;
// What a child takes from its parent when nothing sets it on the child itself.
const INHERITED = ['color', 'font', 'font-family', 'font-size', 'font-weight', 'font-style', 'line-height', 'letter-spacing', 'text-align',
  'text-transform', 'white-space', 'word-spacing', 'visibility', 'cursor', 'list-style', 'direction'];

/** @returns {Array<{selector:string, properties:string[]}>} what of `sets` can be asked; the rest is dropped */
function checkSets(raw) {
  return (Array.isArray(raw) ? raw : []).filter((one) => one && typeof one === 'object' && typeof one.selector === 'string' && one.selector.trim() && one.selector.length <= MAX_SELECTOR)
    .map((one) => ({ selector: one.selector.trim(), properties: (Array.isArray(one.properties) ? one.properties : []).filter((p) => typeof p === 'string' && PROPERTY.test(p.trim())).map((p) => p.trim()).slice(0, MAX_PROPS) }))
    .filter((one) => one.properties.length > 0).slice(0, MAX_SETS);
}

/** The rule as an `element` blank: its selector, and its place when that is a file of the project's. */
function elementOf(win, where) {
  if (!win.selector) return '';
  const selector = win.selector.replace(/\s+/g, ' ').trim();
  // A sheet from another site is not a file of the project: no action can change it.
  if (/^https?:/i.test(where)) return '';
  return /:\d+$/.test(where) && !/\s/.test(where) ? `${selector} @ ${where}` : selector;
}

/** One line for one property of one element. */
function lineOf(selector, prop, matched, headers, pageUrl) {
  const own = winners(matched, [prop])[0];
  const from = own ? null : (INHERITED.includes(prop) || prop.startsWith('--')) && (matched.inherited || []).map((up) => winners(up, [prop])[0]).find(Boolean);
  const win = own || from;
  if (!win) return `${selector}: ${prop} is not set by the page's own styles for this element (the browser's default${INHERITED.includes(prop) ? '' : ', or a shorthand sets it: ask for that'}).`;
  const where = win.sheet ? placeOf(headers[win.sheet], win.line, pageUrl) : 'the style attribute';
  const element = win.sheet ? elementOf(win, where) : '';
  return `${selector}: ${prop}: ${win.value.slice(0, 80)}${win.important ? ' !important' : ''} ${from ? 'inherited, set' : 'set'} in ${where}${win.selector ? ` (rule ${win.selector.slice(0, 80)})` : ''}`
    + `${element ? `; as an action's element: ${element}` : win.sheet ? '' : '; it is in the markup, not in a stylesheet rule'}`;
}

/**
 * @param {{page:object, contextId:number, sets:Array, headers:object, pageUrl:string}} deps  page: of lib/headless.js, with DOM and CSS enabled
 * @returns {Promise<string[]>}
 */
async function setLines({ page, contextId, sets, headers, pageUrl }) {
  let lines = [];
  for (const one of sets) {
    const found = await page.send('Runtime.evaluate', { expression: `(function () { try { return document.querySelector(${JSON.stringify(one.selector)}); } catch (e) { return null; } })()`, contextId }).catch(() => null);
    const objectId = found && found.result ? found.result.objectId : '';
    const node = objectId ? await page.send('DOM.requestNode', { objectId }).catch(() => null) : null;
    const matched = node && node.nodeId ? await page.send('CSS.getMatchedStylesForNode', { nodeId: node.nodeId }).catch(() => null) : null;
    lines = lines.concat(matched ? one.properties.map((prop) => lineOf(one.selector, prop, matched, headers, pageUrl)) : [`${one.selector}: nothing on the page matches.`]);
  }
  return lines;
}

module.exports = { checkSets, setLines, lineOf, elementOf, MAX_SETS };
