/**
 * The end of a round, noted on what it said last, so the page can say "14:35 · 做了 3 分鐘" (public/stamp.js).
 * Only a round longer than a minute is noted: one answered at once ended when its sentence was said. The time a
 * question of its stood open is the person's, not work, and is left out.
 */
const { madeAt } = require('../public/live.js');

const NOTED_MS = 60000;
const SAYS = ['text', 'line', 'error'];

/** How long at least one question was open, until now at the latest; two open at once are waited on once. */
function waitedMs(asks, now) {
  const spans = asks.map((item) => [madeAt(item), item.until || now]).sort((a, b) => a[0] - b[0]);
  return spans.reduce(({ sum, end }, [from, to]) => ({ sum: sum + Math.max(0, to - Math.max(from, end)), end: Math.max(end, to) }), { sum: 0, end: 0 }).sum;
}

/**
 * @param {object[]} items the thread, oldest first  @param {{from:number, now:number}} round when it began, and now
 * @returns {{id:string, ended:{at:number, took:number}}|null} the item to note it on; null when there is nothing to note
 */
function endOf(items, { from, now }) {
  const mine = items.filter((item) => madeAt(item) >= from);
  const took = now - from - waitedMs(mine.filter((item) => item.kind === 'ask'), now);
  if (!(from > 0) || took <= NOTED_MS) return null;
  const did = mine.filter((item) => !['user', 'ask', 'act'].includes(item.kind) && !item.own && !item.asked);
  // Its last words, also with a stop's line or an error after them; else that line; after a bare tool, nothing.
  const step = did.map((item) => item.kind === 'line' || item.kind === 'error').lastIndexOf(false);
  const last = did[step] && did[step].kind === 'text' ? did[step] : did[did.length - 1];
  return last && SAYS.includes(last.kind) ? { id: last.id, ended: { at: now, took } } : null;
}

module.exports = { endOf };
