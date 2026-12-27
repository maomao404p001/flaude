/**
 * Which of Claude's words in a thread are the answer. A turn of work says several things on its way ("the
 * check passed, now pushing"), and only what it says last is what the person asked for. That last piece is
 * drawn as a card (prose.css, .msg.text.answer); what was said on the way stays small beside the tool lines.
 *
 * A piece of text is the answer while nothing of its turn stands after it: so the words being written now
 * are the card, and they step back to a quiet line the moment the work goes on.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.FlaudeAnswer = api;
})(typeof self !== 'undefined' ? self : this, function () {
  // Not in sight (a tool line its question stands for), or not of this turn yet (a sentence waiting its turn).
  const passedOver = (item) => (item.kind === 'tool' && item.asked === true) || (item.kind === 'user' && item.queued === true);
  // What a turn ends at: the thread's end, the next thing the person said or ran themselves (a `!` command), a relay or a stop.
  const endsTurn = (item) => !item || item.kind === 'user' || item.kind === 'line' || item.kind === 'handed' || item.kind === 'act' || (item.kind === 'tool' && item.own === true);

  /**
   * The thread in the order its turns happened. A sentence said while a turn was at work stands where it
   * was said, in the middle of that turn; the server notes on it the last thing that turn did (heardAfter,
   * lib/conversation.js), and here it is counted from there.
   */
  function inTurnOrder(items) {
    const ids = new Set(items.map((item) => item.id));
    const waited = items.filter((item) => item.kind === 'user' && item.heardAfter && ids.has(item.heardAfter));
    const late = new Set(waited.map((item) => item.id));
    const moved = waited.filter((item) => !late.has(item.heardAfter));
    if (moved.length === 0) return items;
    const going = new Set(moved.map((item) => item.id));
    return items.filter((item) => !going.has(item.id)).flatMap((item) => [item].concat(moved.filter((one) => one.heardAfter === item.id)));
  }

  /** A sentence still waiting its turn: it waits above the line, not in the thread. */
  const waiting = (item) => item.kind === 'user' && item.queued === true && !item.unsent;

  /**
   * The thread as it is drawn: one sentence, then what answered it, then the next. A sentence said while a turn
   * was at work stands where its own turn began, and one still waiting is not in it yet.
   */
  const shownOrder = (items) => inTurnOrder(items).filter((item) => !waiting(item));

  /** @param {Array<{id:string, kind:string}>} items a thread, oldest first  @returns {string[]} the ids of the answers */
  function answersOf(thread) {
    const items = inTurnOrder(thread);
    const found = [];
    let after = null;
    for (let i = items.length - 1; i >= 0; i -= 1) {
      const item = items[i];
      if (passedOver(item)) continue;
      if (item.kind === 'text' && endsTurn(after)) found.unshift(item.id);
      after = item;
    }
    return found;
  }

  /** Marks the answers among the rows drawn in `container`; a row that is one no longer loses the mark. */
  function mark(container, ids) {
    const wanted = new Set(ids);
    container.querySelectorAll(':scope > .msg.text').forEach((row) => row.classList.toggle('answer', wanted.has(row.dataset.id)));
  }

  return { answersOf, mark, inTurnOrder, shownOrder, waiting };
});
