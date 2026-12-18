/**
 * One Look at a page, in a fresh page of the headless browser (lib/headless.js): at each width asked for, the
 * page is loaded, left to settle, read with the same reading as the Html tool (lib/harness.js `readPage`, run in
 * a world of its own so the page's scripts never see it), and photographed. Along the way the DevTools
 * protocol gives what a sandboxed frame could not: console messages and uncaught errors with their source
 * places, failed requests and error statuses, and the stylesheet rule behind each deciding value
 * (lib/looksources.js). A navigation that leaves this machine, and any request to Flaude itself, is stopped.
 */
const { readPageExpression } = require('./harness');
const { setLines } = require('./looksets');
const { isLoopback, portOf } = require('./lookargs');
const { sourceLines } = require('./looksources');
const { createLookLog } = require('./looklog');

const NAV_MS = 20000;
const SETTLE_MS = 600;
const POLL_MS = 100;
const SHOT_HEIGHT = 2400;
const MAX_SHOT = 900 * 1024;
const PHONE_BELOW = 768;
const WORLD = 'flaude-look';
const READ_EACH = 2000;
const READ_ALL = 12000;
const READ_ELEMENTS = 100;

/**
 * The text of every element each selector matches, read in Look's own world: as a person sees it (innerText),
 * with runs of spaces made one, each element and each selector held to a size. What is not shown is said so.
 */
function readTextExpression(selectors) {
  return `(() => ${JSON.stringify(selectors)}.map((selector) => {
    let found;
    try { found = Array.from(document.querySelectorAll(selector)); } catch (err) { return { selector, error: 'not a selector' }; }
    let room = ${READ_ALL};
    const texts = found.slice(0, ${READ_ELEMENTS}).map((el) => {
      const shown = el.getClientRects().length > 0;
      const text = (shown ? el.innerText : el.textContent).replace(/\\s+/g, ' ').trim().slice(0, Math.max(0, Math.min(${READ_EACH}, room)));
      room -= text.length;
      return { text, shown };
    });
    return { selector, count: found.length, texts };
  }))()`;
}
const STASH = '__flaudeLookElements';

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const timeout = (ms, what) => new Promise((_, reject) => setTimeout(() => reject(new Error(what)), ms));

/** Why a request must not go, or '' to let it: Flaude's own port, or a page leaving this machine. */
function refusal(raw, resourceType, ownPort) {
  let url;
  try { url = new URL(raw); } catch { return ''; }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return resourceType === 'Document' ? 'not an http or https page' : '';
  if (isLoopback(url) && portOf(url) === Number(ownPort)) return 'Flaude itself';
  if (resourceType === 'Document' && !isLoopback(url)) return 'not on this machine';
  return '';
}

/** Every request passes here first; the ones refused fail as blocked, and are said. */
async function guard(page, ownPort, log) {
  page.on((e) => {
    if (e.method !== 'Fetch.requestPaused') return;
    const { requestId, request, resourceType } = e.params;
    const why = refusal(request.url, resourceType, ownPort);
    if (why) log.stop(request.url, why);
    const sent = why ? page.send('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' }) : page.send('Fetch.continueRequest', { requestId });
    sent.catch(() => {});
  });
  await page.send('Fetch.enable', { patterns: [{ urlPattern: '*', requestStage: 'Request' }] });
}

/** Loads the page; resolves when its load event has fired, or says why it did not. */
async function navigate(page, url) {
  const loaded = page.once('Page.loadEventFired');
  const nav = await page.send('Page.navigate', { url });
  if (nav.errorText) return { error: nav.errorText };
  try { await Promise.race([loaded, timeout(NAV_MS, 'load')]); } catch { return { error: `the page did not finish loading within ${NAV_MS / 1000} s` }; }
  return { error: '' };
}

async function evaluate(page, expression, contextId) {
  const out = await page.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, ...(contextId ? { contextId } : {}) });
  if (out.exceptionDetails) throw new Error(out.exceptionDetails.exception ? out.exceptionDetails.exception.description : out.exceptionDetails.text);
  return out.result.value;
}

/** After the load: a quiet moment, then the selector or the time asked for (capped). */
async function settle(page, waitFor) {
  await wait(SETTLE_MS);
  if (!waitFor) return '';
  if (waitFor.ms) { await wait(waitFor.ms); return ''; }
  const end = Date.now() + 10000;
  const test = `!!document.querySelector(${JSON.stringify(waitFor.selector)})`;
  while (Date.now() < end) {
    if (await evaluate(page, test).catch(() => false)) return '';
    await wait(POLL_MS);
  }
  return `wait_for: ${waitFor.selector} did not appear within 10 s; read as it was.`;
}

/** A world of Look's own in the page's main frame: the page's scripts cannot see or change what runs there. */
async function ownWorld(page) {
  const { frameTree } = await page.send('Page.getFrameTree');
  const { executionContextId } = await page.send('Page.createIsolatedWorld', { frameId: frameTree.frame.id, worldName: WORLD });
  // The DOM domain gives node ids (for the matched styles) only once the document has been asked for.
  await page.send('DOM.getDocument', { depth: 0 });
  return { contextId: executionContextId, pageUrl: frameTree.frame.url };
}

/**
 * The matched styles of one element of problem `i`, as kept in Look's world by the reading: `where` is 'chain'
 * (the element and its ancestors) or 'also' (others reaching the same edge), `j` its place there.
 */
function matchedOf(page, contextId) {
  return async (i, where, j) => {
    const { result } = await page.send('Runtime.evaluate', { expression: `((window.${STASH}[${i}] || {})[${JSON.stringify(where)}] || [])[${j}] || null`, contextId });
    if (!result || !result.objectId) return null;
    const { nodeId } = await page.send('DOM.requestNode', { objectId: result.objectId });
    return nodeId ? page.send('CSS.getMatchedStylesForNode', { nodeId }) : null;
  };
}

/**
 * The page as it is, as a picture: from the top, as tall as the document up to a cap, and as wide as it reaches
 * (up to twice the width), so what sticks out is in it. PNG, or else JPEG.
 */
async function photograph(page, width, doc, viewHeight) {
  const height = Math.max(1, Math.min(Math.max(doc.height, viewHeight), SHOT_HEIGHT));
  const clip = { x: 0, y: 0, width: Math.min(Math.max(width, doc.width), width * 2), height, scale: 1 };
  const png = await page.send('Page.captureScreenshot', { format: 'png', clip, captureBeyondViewport: true });
  if (png.data.length <= MAX_SHOT) return { mime: 'image/png', data: png.data, height };
  for (const scale of [1, 0.6, 0.4]) {
    const jpeg = await page.send('Page.captureScreenshot', { format: 'jpeg', quality: 70, clip: { ...clip, scale }, captureBeyondViewport: true });
    if (jpeg.data.length <= MAX_SHOT) return { mime: 'image/jpeg', data: jpeg.data, height };
  }
  return null;
}

async function enable(page) {
  await Promise.all(['Page.enable', 'Runtime.enable', 'Network.enable', 'DOM.enable', 'Log.enable'].map((m) => page.send(m)));
  await page.send('CSS.enable');
}

/**
 * @param {object} page a page of lib/headless.js
 * @param {{url:string, viewports:number[], height:number, measure:string[], waitFor:object|null, steps:Array, ownPort:number,
 *   runSteps?:(page:object, steps:Array, log:object)=>Promise<string[]>}} ask
 * @returns {Promise<{widths:Array, log:object}>}
 */
async function lookAt(page, ask) {
  const log = createLookLog(page);
  await enable(page);
  await guard(page, ask.ownPort, log);
  let widths = [];
  for (const [n, width] of ask.viewports.entries()) {
    await page.send('Emulation.setDeviceMetricsOverride', { width, height: ask.height, deviceScaleFactor: 1, mobile: width < PHONE_BELOW });
    const nav = await navigate(page, ask.url);
    if (nav.error) return { widths, log: log.done(), failed: { url: ask.url, error: nav.error } };
    const notes = [await settle(page, ask.waitFor)].filter(Boolean);
    const stepped = ask.runSteps && ask.steps.length ? await ask.runSteps(page, ask.steps, log) : [];
    const { contextId, pageUrl } = await ownWorld(page);
    const report = await evaluate(page, readPageExpression({ measure: ask.measure, name: STASH }), contextId);
    const sources = n === 0 && report && Array.isArray(report.problems) && report.problems.length
      ? await sourceLines({ problems: report.problems, matchedOf: matchedOf(page, contextId), headers: log.sheets(), pageUrl }) : [];
    const read = n === 0 && ask.read && ask.read.length ? await evaluate(page, readTextExpression(ask.read), contextId) : [];
    // Which rule sets a property of an element Claude named (lib/looksets.js), at the first width.
    const sets = n === 0 && ask.sets && ask.sets.length ? await setLines({ page, contextId, sets: ask.sets, headers: log.sheets(), pageUrl }) : [];
    const shot = await photograph(page, width, report && report.doc ? report.doc : { width, height: 0 }, ask.height);
    widths = widths.concat({ width, mobile: width < PHONE_BELOW, pageUrl, report, sources, sets, shot, read, notes: notes.concat(stepped) });
  }
  return { widths, log: log.done() };
}

module.exports = { lookAt, refusal, readTextExpression, PHONE_BELOW, SHOT_HEIGHT };
