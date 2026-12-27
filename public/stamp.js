/**
 * When things were said, as a chat shows it: a small time beside every sentence of the person's, "14:35 · 做了
 * 3 分鐘" at the end of an answer that took longer than a minute (the server notes that, lib/roundend.js), and
 * the date where the day turns. What has no time of its own (a talk from before there were any) shows none.
 */
(function (root, factory) {
  const inNode = typeof module === 'object' && module.exports;
  const api = factory(inNode ? require('./live.js') : root.FlaudeLive);
  if (inNode) module.exports = api;
  else root.FlaudeStamp = api;
})(typeof self !== 'undefined' ? self : this, function ({ madeAt }) {
  // An id that only looks like it carries a time reads as one long before there was a Flaude.
  const EARLIEST = Date.UTC(2020, 0, 1);
  const MIN_MS = 60000;
  const WEEK = ['週日', '週一', '週二', '週三', '週四', '週五', '週六'];
  const pad = (n) => String(n).padStart(2, '0');

  const clock = (ms) => { const d = new Date(ms); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
  const dayKey = (ms) => new Date(ms).toDateString();

  /** "12月20日 週日", with the year when it is not this one. */
  function dayText(ms, now) {
    const d = new Date(ms);
    const year = d.getFullYear() === new Date(now).getFullYear() ? '' : `${d.getFullYear()}年`;
    return `${year}${d.getMonth() + 1}月${d.getDate()}日 ${WEEK[d.getDay()]}`;
  }

  /** "3 分鐘", "1 小時 20 分" */
  function workedText(ms) {
    const mins = Math.floor(ms / MIN_MS);
    if (mins < 60) return `${mins} 分鐘`;
    return `${Math.floor(mins / 60)} 小時${mins % 60 ? ` ${mins % 60} 分` : ''}`;
  }

  /** When an item was said: noted on it (a talk read from Claude Code's record), or carried by its id; 0 when not known. */
  function saidAt(item) {
    const ms = Number(item.saidAt) || madeAt(item);
    return ms >= EARLIEST ? ms : 0;
  }

  /** A sentence of the person's: said to Claude, or done by Flaude itself (public/actcard.js). */
  const isSaid = (item) => item.kind === 'user' || (item.kind === 'act' && Boolean(item.said) && !item.offer);

  // The words are in an attribute and drawn by prose.css, so copying or quoting the sentence does not take the time along.
  function saidHtml(item) {
    const ms = saidAt(item);
    return ms ? `<time class="sat" data-t="${clock(ms)}" datetime="${new Date(ms).toISOString()}"></time>` : '';
  }

  /** "14:35 · 做了 3 分鐘", or '' for an item that did not end a long round. */
  const endText = (item) => (item.ended ? `${clock(item.ended.at)} · 做了 ${workedText(item.ended.took)}` : '');
  const endHtml = (item) => (item.ended ? `<p class="dat" data-t="${endText(item)}"></p>` : '');

  /**
   * The sentences a date stands before: the first of each day, but none when the talk began today.
   * @param {object[]} items a thread, oldest first  @returns {Object<string,string>} item id → the date's words
   */
  function dayPlan(items, now) {
    const timed = items.filter((item) => isSaid(item) && !(item.queued && !item.unsent) && saidAt(item));
    return Object.fromEntries(timed.filter((item, i) => dayKey(saidAt(item)) !== dayKey(i ? saidAt(timed[i - 1]) : now))
      .map((item) => [item.id, dayText(saidAt(item), now)]));
  }

  return { dayPlan, dayText, workedText, saidHtml, endText, endHtml, isSaid };
});
