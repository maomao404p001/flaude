/**
 * The phone's live line to the desk (/events), kept up. A browser takes a stream up again by itself only when the
 * connection breaks; one answered with an error, as the tunnel does while Flaude starts again, it gives up for good,
 * and what was said from the phone then looked unanswered. So a stream given up is opened anew here, and one that may
 * have died while the phone was in a pocket is opened anew when the page is looked at again.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.FlaudePhoneLive = api;
})(typeof self !== 'undefined' ? self : this, function () {
  const FIRST_MS = 1000;
  const MOST_MS = 10000;
  // Away this long, a phone has usually cut the page's connections without telling it.
  const AWAY_MS = 5000;
  const CLOSED = 2;

  /**
   * @param {{open:()=>EventSource, handlers:object, onUp:()=>void, onDown:()=>void, later?:Function, drop?:Function, now?:()=>number}} deps
   */
  function create({ open, handlers, onUp, onDown, later = (fn, ms) => setTimeout(fn, ms), drop = (timer) => clearTimeout(timer), now = Date.now }) {
    let source = null;
    let timer = null;
    let wait = FIRST_MS;
    let hiddenAt = 0;

    function start() {
      drop(timer);
      timer = null;
      if (source) source.close();
      const mine = open();
      source = mine;
      Object.keys(handlers).forEach((type) => mine.addEventListener(type, (event) => { if (source === mine) handlers[type](JSON.parse(event.data)); }));
      mine.onopen = () => { if (source === mine) { wait = FIRST_MS; onUp(); } };
      mine.onerror = () => {
        if (source !== mine) return;
        onDown();
        if (mine.readyState !== CLOSED || timer) return;
        timer = later(start, wait);
        wait = Math.min(MOST_MS, wait * 2);
      };
    }

    /** The page went out of sight. */
    const hidden = () => { hiddenAt = now(); };
    /** The page is looked at again, or the network is back. */
    function seen() {
      const away = hiddenAt ? now() - hiddenAt : 0;
      hiddenAt = 0;
      if (!source || source.readyState === CLOSED || away > AWAY_MS) start();
    }

    return { start, hidden, seen };
  }

  return { create, FIRST_MS, MOST_MS, AWAY_MS };
});
