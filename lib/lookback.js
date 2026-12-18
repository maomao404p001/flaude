/**
 * What Claude reads back from a Look: plain text in the order of the Html read-back (lib/readback.js), from
 * the same reading, with what only the DevTools protocol knows added: the rule and file:line behind each
 * deciding value, errors and console lines with their places, failed requests, and what Look stopped.
 */
const { checkReport, problemLines, measuredLines, section, MAX_TEXT } = require('./readback');
const { outlineText } = require('./causes');
const { SHOT_HEIGHT } = require('./lookpage');

const sizeOf = (one, height) => `${one.width}×${height}${one.mobile ? ' as a phone (mobile viewport)' : ''}`;

/** Why a page could not be read, with the likely reason when the browser's error tells it. */
function failedText(url, error, stopped) {
  if (stopped.length) return `Look stopped at ${stopped[0].url}: ${stopped[0].why === 'Flaude itself' ? 'that is Flaude itself' : 'it is not a page on this machine, so Look does not follow it there'}. Opening ${url} led there (a redirect or a script). Nothing else was read.`;
  if (/ERR_CONNECTION_REFUSED/.test(error)) return `Nothing answered at ${url} (${error}): the server for that port is not running, or listens on another port.`;
  return `${url} could not be loaded: ${error}. Nothing was read.`;
}

function logLines(log) {
  return [
    ...(log.errors.length ? section(`Errors (${log.errors.length})`, log.errors.map((e) => `${e.where ? `${e.where} ` : ''}${e.message}`)) : ['No uncaught errors.']),
    ...section('Failed requests', log.failed.map((f) => `${f.method} ${f.url} → ${f.why}${f.type ? ` (${f.type})` : ''}`)),
    ...section('Stopped by Look (it opens no page off this machine and nothing of Flaude itself)', log.stopped.map((s) => `${s.url}: ${s.why}`)),
    ...section('Console', log.console.map((c) => `[${c.level}] ${c.text}${c.where ? ` (${c.where})` : ''}`)),
  ];
}

/** What `read` found: each selector's elements, in order, numbered. */
function readLines(read) {
  return (Array.isArray(read) ? read : []).flatMap((one) => {
    if (one.error) return [`Text of ${one.selector}: ${one.error}.`];
    if (!one.count) return [`Text of ${one.selector}: nothing matches.`];
    const more = one.count > one.texts.length ? ` (the first ${one.texts.length} read)` : '';
    return [`Text of ${one.selector} (${one.count} matched${more}):`, ...one.texts.map((t, i) => `  ${i + 1}. ${t.shown ? '' : '(not shown) '}${t.text}`)];
  });
}

/**
 * @param {{url:string, height:number, result:{widths:Array, log:object, failed?:{error:string}}}} look
 * @returns {string}
 */
function lookBack({ url, height, result }) {
  const { widths, log } = result;
  if (!widths.length) return failedText(url, result.failed ? result.failed.error : 'unknown', log.stopped);
  const [main, ...rest] = widths;
  const r = checkReport(main.report);
  const shots = widths.filter((one) => one.shot).length;
  const lines = [
    `Looked at ${url}${main.pageUrl && main.pageUrl !== url ? ` (it ended at ${main.pageUrl})` : ''} in a headless Chrome at ${sizeOf(main, height)}; the document is ${r.doc.width}×${r.doc.height}.`
      + ` ${shots ? `${shots === 1 ? 'The screenshot' : `The ${shots} screenshots (one per width, in order)`} below ${shots === 1 ? 'is' : 'are'} real pixels, from the top (at most ${SHOT_HEIGHT} px tall), as wide as the document reaches.` : 'No screenshot could be taken.'}`,
    ...main.notes,
    ...problemLines(r, 8),
    ...section('Where the deciding values are set (the winning rule of the page\'s own styles, file:line)', main.sources),
    ...section('Which rule sets what was asked (`sets`; the winning rule of the page\'s own styles, file:line)', main.sets || []),
    ...rest.flatMap((one) => {
      const other = checkReport(one.report);
      return [`At ${sizeOf(one, height)}; the document is ${other.doc.width}×${other.doc.height}:`, ...one.notes.map((n) => `  ${n}`), ...problemLines(other, 4).map((line) => `  ${line}`)];
    }),
    ...(result.failed ? [`At the next width the page could not be loaded again: ${result.failed.error}.`] : []),
    ...readLines(main.read),
    ...logLines(log),
    ...measuredLines(r.measured),
    ...section('Structure as laid out (tag, id, classes, [x,y w×h]; up to 80 elements and 8 levels)', outlineText(r.outline, r.outlineLeft)),
    `Text on screen: ${r.text ? `"${r.text}"` : '(none)'}`,
    `Counts: ${r.counts.elements} elements; images: ${r.counts.imagesLoaded} loaded, ${r.counts.imagesBroken} broken.`,
  ];
  const text = lines.join('\n');
  return text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT - 20)}\n…(read-back cut)` : text;
}

/** The quiet line under the screenshot in the tile. */
function quietOf(result) {
  const main = result.widths[0];
  if (!main) return { errors: 1, line: result.log.stopped.length ? '停在離開本機的網址' : '打不開' };
  const r = checkReport(main.report);
  const bits = [`${main.width}×${r.doc.height}`];
  if (r.problems.length) bits.push(`${r.problems.length + r.extraProblems} 個版面問題`);
  if (result.log.errors.length) bits.push(`${result.log.errors.length} 個錯誤`);
  if (result.log.failed.length) bits.push(`${result.log.failed.length} 個請求失敗`);
  if (result.log.stopped.length) bits.push(`擋下 ${result.log.stopped.length} 個`);
  return { errors: result.log.errors.length, line: bits.join(' · ') };
}

module.exports = { lookBack, quietOf };
