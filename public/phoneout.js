/**
 * What the person wrote on the phone and the desk does not have yet, each with the conversation it was written in:
 * the drafts, and the sentences on their way. A sentence is shown in its thread the moment it is sent and stays there
 * until the desk's own copy of it comes; one that did not go stays too, and is sent again by one press. Every try
 * carries the same key, and the desk takes a key once (lib/conversation.js), so an answer lost on the way back never
 * makes a sentence said twice. Both outlast the page being loaded again (a phone drops pages it does not show);
 * pictures do not, they are too large to keep there.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.FlaudePhoneOut = api;
})(typeof self !== 'undefined' ? self : this, function () {
  const DRAFTS = 'flaude.phone.drafts';
  const OUT = 'flaude.phone.out';
  // Conversations whose drafts are kept: the ones written in last.
  const MAX_DRAFTS = 50;
  // No answer for this long counts as not sent: a phone that lost its network may wait minutes for the browser to say so.
  const WAIT_MS = 20000;
  const PICS_WAIT_MS = 120000;
  const NO_ANSWER = '電腦上的 Flaude 沒有回應';
  const PAGE_GONE = '頁面重開過，不確定有沒有送到';

  /** The phone's own storage, read anew each time (another tab may have written), or this visit's memory where it takes nothing (a private window). */
  function createStore(storage) {
    let memory = {};
    const read = (name, none) => {
      if (name in memory) return memory[name];
      try { return JSON.parse(storage.getItem(name)) || none; } catch { return none; }
    };
    const write = (name, value) => {
      const { [name]: was, ...rest } = memory;
      try { storage.setItem(name, JSON.stringify(value)); memory = rest; } catch { memory = { ...rest, [name]: value }; }
    };
    return { read, write };
  }

  function createDrafts(store) {
    const none = { text: '', quote: '' };
    const get = (conv) => ({ ...none, ...store.read(DRAFTS, {})[conv] });
    /** @param {{text?:string, quote?:string}} part what changed */
    function set(conv, part) {
      if (!conv) return;
      const next = { ...get(conv), ...part };
      const { [conv]: was, ...rest } = store.read(DRAFTS, {});
      const all = next.text || next.quote ? { ...rest, [conv]: next } : rest;
      store.write(DRAFTS, Object.fromEntries(Object.entries(all).slice(-MAX_DRAFTS)));
    }
    return { get, set };
  }

  const newKey = () => `${Date.now().toString(36)}-${Array.from(crypto.getRandomValues(new Uint8Array(8)), (one) => one.toString(16).padStart(2, '0')).join('')}`;

  /**
   * @param {object} deps
   * @param {(one:object)=>Promise<{id:string}>} deps.send  one sentence to the desk; rejects with why it did not go
   * @param {{read:Function, write:Function}} deps.store
   * @param {(conv:string, one:object|null)=>void} deps.onChange  something about a conversation's sentences changed; `one` when it just failed
   * @param {(pics:object[])=>void} [deps.onDone]  the pictures of a sentence that is through, no longer shown
   */
  function createOut({ send, store, onChange, onDone = () => {}, keyOf = newKey, later = (fn, ms) => setTimeout(fn, ms), drop = (timer) => clearTimeout(timer) }) {
    // Sentences found from before the page was loaded: whether they went is not known, and the same key makes asking again safe.
    let all = store.read(OUT, []).map((one) => ({ ...one, state: 'failed', why: PAGE_GONE, pics: [], tries: 0 }));
    // Every sentence this page has had: what else is kept is another tab's, and is left as it is.
    let mine = all.map((one) => one.key);
    let chains = {};

    const find = (key) => all.find((one) => one.key === key);
    const of = (conv) => all.filter((one) => one.conv === conv);
    const keep = () => store.write(OUT, store.read(OUT, []).filter((one) => !mine.includes(one.key))
      .concat(all.filter((one) => one.state !== 'sent').map(({ key, conv, text, quote, pics, lost }) => ({ key, conv, text, quote, lost: lost || pics.length }))));
    function put(next, conv, failed = null) { all = next; keep(); onChange(conv, failed); }
    const patch = (one, part, failed) => put(all.map((other) => (other.key === one.key ? { ...other, ...part } : other)), one.conv, failed ? { ...one, ...part } : null);

    function attempt(key) {
      const one = find(key);
      if (!one || one.state !== 'going') return Promise.resolve();
      return new Promise((settled) => {
        // Only this try's own end: one given up may still fail while the next is on its way.
        const failed = (why) => { const now = find(key); if (now && now.state === 'going' && now.tries === one.tries) patch(now, { state: 'failed', why }, true); settled(); };
        const timer = later(() => failed(NO_ANSWER), one.pics.length ? PICS_WAIT_MS : WAIT_MS);
        send(one).then((got) => {
          drop(timer);
          // An answer that comes after it was given up is an answer all the same.
          const now = find(key);
          if (now) patch(now, { state: 'sent', id: (got && got.id) || '' });
          settled();
        }, (err) => { drop(timer); failed(err.message); });
      });
    }

    /** One after another in a conversation, in the order they were said. */
    function go(one) {
      chains = { ...chains, [one.conv]: (chains[one.conv] || Promise.resolve()).then(() => attempt(one.key)) };
      return chains[one.conv];
    }

    function add({ conv, text, quote = '', pics = [] }) {
      const one = { key: keyOf(), conv, text, quote, pics, state: 'going', why: '', lost: 0, tries: 1 };
      mine = mine.concat(one.key);
      put(all.concat(one), conv);
      return go(one);
    }

    /** 重送: the same sentence under the same key. One already on its way is left to it. */
    function again(key) {
      const one = find(key);
      if (!one || one.state !== 'failed') return Promise.resolve();
      patch(one, { state: 'going', why: '', tries: one.tries + 1 });
      return go(one);
    }

    /** Taken back into the line to be changed. @returns {object|null} null when it is on its way or gone */
    function takeBack(key) {
      const one = find(key);
      if (!one || one.state !== 'failed') return null;
      put(all.filter((other) => other !== one), one.conv);
      return one;
    }

    /**
     * What the desk has of a conversation: its copy of a sentence takes the place of the one shown here.
     * @param {boolean} [whole] everything the desk has now: what it said it took is in there, or has gone by
     */
    function settle(conv, items, whole = false) {
      const there = (one) => one.conv === conv && ((whole && one.state === 'sent') || items.some((item) => item.key === one.key || (one.id && item.id === one.id)));
      const through = all.filter(there);
      if (!through.length) return;
      all = all.filter((one) => !through.includes(one));
      keep();
      through.forEach((one) => onDone(one.pics));
    }

    return { add, again, takeBack, settle, of };
  }

  return { createStore, createDrafts, createOut, WAIT_MS, PICS_WAIT_MS };
});
