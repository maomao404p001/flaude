/**
 * Look's "which rule sets this?" (lib/looksets.js), from answers shaped like CSS.getMatchedStylesForNode's: the
 * winning rule is named with its place and given as an action's `element`; an inherited value is traced to the
 * ancestor's rule; what is in the markup, from another site, or not set at all is said as that.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { checkSets, setLines, lineOf, elementOf } = require('../lib/looksets');
const { parseElement } = require('../lib/actioncss');
const { checkLook } = require('../lib/lookargs');
const { lookBack } = require('../lib/lookback');

const prop = (name, value, line, extra = {}) => ({ name, value, range: { startLine: line, startColumn: 2, endLine: line, endColumn: 9 }, ...extra });
const rule = (selector, sheet, props, origin = 'regular') => ({ rule: { selectorList: { text: selector }, origin, styleSheetId: sheet, style: { cssProperties: props } } });
const PAGE = 'http://localhost:5173/';
const HEADERS = { s1: { sourceURL: 'http://localhost:5173/css/style.css', startLine: 0 }, in: { sourceURL: PAGE, isInline: true, startLine: 4 }, cdn: { sourceURL: 'https://cdn.example.com/x.css', startLine: 0 } };
const MATCHED = {
  matchedCSSRules: [
    rule('button', 'ua', [prop('background', 'buttonface', 0)], 'user-agent'),
    rule('.btn,\n  .btn-primary', 's1', [prop('background', '#b45309', 3), prop('padding', '8px 16px', 4)]),
    rule('.note', 'in', [prop('margin', '0', 1)]),
    rule('.x', 'cdn', [prop('outline', '0', 2)]),
  ],
  inlineStyle: { cssProperties: [prop('width', '90%', 0)] },
  inherited: [{ matchedCSSRules: [rule('.card', 's1', [prop('padding', '99px', 20)])] }, { matchedCSSRules: [rule('body', 's1', [prop('color', '#1c1917', 0), prop('font-size', '17px', 1)])] }],
};

test('looksets: what may be asked is held to a few elements and plain property names', () => {
  assert.deepEqual(checkSets([{ selector: ' .buy ', properties: ['background', 'font-size', 'x;y', 7] }, { selector: '.a', properties: [] }, { selector: 5, properties: ['color'] }, 'x']),
    [{ selector: '.buy', properties: ['background', 'font-size'] }]);
  assert.equal(checkSets(Array.from({ length: 9 }, (unused, n) => ({ selector: `.a${n}`, properties: ['color'] }))).length, 6);
  assert.deepEqual(checkSets('nope'), []);
  const look = checkLook({ url: 'localhost:3000', sets: [{ selector: '.buy', properties: ['color'] }] }, 4497);
  assert.deepEqual(look.value.sets, [{ selector: '.buy', properties: ['color'] }]);
});

test('looksets: the winning rule is named with its place, and written as the element an action takes', () => {
  const line = lineOf('button.buy', 'background', MATCHED, HEADERS, PAGE);
  assert.equal(line, 'button.buy: background: #b45309 set in /css/style.css:4 (rule .btn,\n  .btn-primary); as an action\'s element: .btn, .btn-primary @ /css/style.css:4');
  assert.deepEqual(parseElement(line.split('element: ')[1]), { selector: '.btn,.btn-primary', file: 'css/style.css', line: 4 }, 'and lib/actioncss.js reads it back');
  assert.match(lineOf('button.buy', 'margin', MATCHED, HEADERS, PAGE), /margin: 0 set in a <style> in the page, line 6 \(rule \.note\); as an action's element: \.note$/);
  assert.match(lineOf('button.buy', 'width', MATCHED, HEADERS, PAGE), /width: 90% set in the style attribute; it is in the markup, not in a stylesheet rule$/);
  assert.match(lineOf('button.buy', 'outline', MATCHED, HEADERS, PAGE), /set in https:\/\/cdn\.example\.com\/x\.css:3 \(rule \.x\)$/, 'a sheet from another site is no element of the project');
  assert.equal(elementOf({ selector: '' }, '/a.css:1'), '');
});

test('looksets: a value the element only inherits is traced to the nearest ancestor rule; a box property is not', () => {
  assert.match(lineOf('button.buy', 'color', MATCHED, HEADERS, PAGE), /color: #1c1917 inherited, set in \/css\/style\.css:1 \(rule body\); as an action's element: body @ \/css\/style\.css:1$/);
  assert.match(lineOf('button.buy', 'border', MATCHED, HEADERS, PAGE), /border is not set by the page's own styles for this element \(the browser's default, or a shorthand sets it: ask for that\)\.$/);
  assert.match(lineOf('p', 'padding', { matchedCSSRules: [], inherited: MATCHED.inherited }, HEADERS, PAGE), /padding is not set/, 'padding is not inherited, whatever the parent has');
});

test('looksets: each element is found on the page and asked about; one that is not there is said so; the read-back has the section', async () => {
  const sent = [];
  const page = { send: async (method, params) => {
    sent.push(method);
    if (method === 'Runtime.evaluate') return { result: params.expression.includes('.gone') ? { subtype: 'null' } : { objectId: 'o1' } };
    if (method === 'DOM.requestNode') return { nodeId: 7 };
    return MATCHED;
  } };
  const lines = await setLines({ page, contextId: 3, sets: [{ selector: 'button.buy', properties: ['background', 'color'] }, { selector: '.gone', properties: ['color'] }], headers: HEADERS, pageUrl: PAGE });
  assert.equal(lines.length, 3);
  assert.match(lines[0], /^button\.buy: background: #b45309 set in/);
  assert.equal(lines[2], '.gone: nothing on the page matches.');
  assert.equal(sent.filter((method) => method === 'CSS.getMatchedStylesForNode').length, 1);
  const report = { doc: { width: 1280, height: 900 }, problems: [], measured: [], outline: [], text: '', counts: { elements: 1, imagesLoaded: 0, imagesBroken: 0 } };
  const back = lookBack({ url: PAGE, height: 900, result: { widths: [{ width: 1280, mobile: false, pageUrl: PAGE, report, sources: [], sets: lines, shot: null, read: [], notes: [] }], log: { errors: [], failed: [], stopped: [], console: [] } } });
  assert.match(back, /Which rule sets what was asked[^\n]*:\n {2}button\.buy: background: #b45309 set in \/css\/style\.css:4/);
});
