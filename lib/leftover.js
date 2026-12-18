/**
 * The claude processes Flaude let go of that are still there. Closing its stdin asks claude to exit, and
 * it does so only when nothing it started runs any more, so one can stay for as long as a preview server
 * does. Such a process is Flaude's own, never "a terminal"; before its session is resumed it is ended, so
 * that one conversation is never run in two places. State lives inside createLeftover().
 */

/** @param {{fleet:{own:(sessionId:string)=>Array}, takeover:{take:Function}, live:(id:string)=>object|undefined}} deps */
function createLeftover({ fleet, takeover, live }) {
  let clearing = {};

  async function end(conv, sessionId) {
    for (const held of fleet.own(sessionId)) {
      const done = await takeover.take(held, { force: true });
      if (!done.ok) return { error: `這場對話上一個 Claude 程序（PID ${held.pid}）還沒退完，這句沒有送出去。等幾秒再送一次。` };
    }
    conv.forgetLeft(sessionId);
    return null;
  }

  /**
   * To be waited for before a conversation's claude is started again. Sentences said meanwhile wait for the same end,
   * and so go on in the order they were said.
   * @returns {null|Promise<null|{error:string}>} null when the way is free: at once when nothing is left there
   */
  function clear(id) {
    if (clearing[id]) return clearing[id];
    const conv = live(id);
    const sessionId = conv ? conv.sessionId() : '';
    if (!conv || conv.hasProcess() || !conv.leftOn(sessionId)) return null;
    const ending = end(conv, sessionId).finally(() => { const { [id]: done, ...rest } = clearing; clearing = rest; });
    clearing = { ...clearing, [id]: ending };
    return ending;
  }

  /** Goes on with `then` when the way is free: in this same moment when nothing is left there. */
  function before(id, then) {
    const ending = clear(id);
    return ending ? ending.then((stuck) => stuck || then()) : then();
  }

  return { clear, before };
}

module.exports = { createLeftover };
