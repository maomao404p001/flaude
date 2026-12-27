/**
 * A site tile: a site he visits as his LocalMonkey serves it, with the userscript Claude wrote for it put in
 * (lib/sitetool.js), beside the conversation. It reloads when LocalMonkey has the script's new version.
 *
 * The site is someone else's code, run on LocalMonkey's origin (another port of this machine): a frame of its
 * own origin, never Flaude's, that may not move the page it is in (no allow-top-navigation). The one way out of
 * it is a message: { flaude: 'take', text } from that very frame and that origin, taken as plain text (never
 * HTML, never a command), held to a size and shown here, where he decides: into the conversation as a quote,
 * or saved to <data>/docs. Nothing it says is done by itself.
 */
(function (root) {
  const TAKE_MAX = 20000;
  const SMALL = 520;
  const HTML = '<div class="frame"><div class="cut" aria-hidden="true"><div class="edge"></div></div><header class="th"><span class="where"><b class="kind">網站</b><span class="wn"></span></span>'
    + '<span class="st"></span><span class="sreload" role="button" title="重新載入這個網站">重新載入</span></header>'
    + '<div class="sbody"><iframe class="ssite" sandbox="allow-scripts allow-same-origin allow-forms allow-popups" referrerpolicy="no-referrer"></iframe></div>'
    + '<div class="stake" hidden><p class="stfrom"></p><pre class="sttext"></pre><p class="stdo"><button type="button" class="stin">帶進對話</button>'
    + '<button type="button" class="stkeep">存檔</button><button type="button" class="stdrop">不要</button></p></div></div>'
    + '<div class="label"><i class="dot"></i><span class="nm"></span><span class="pl"></span></div>';

  /** What a framed page may hand over: plain text, from that frame and that origin, cut to size; null otherwise. */
  function takenOf(event, frameWindow, origin) {
    if (!event || event.source !== frameWindow || event.origin !== origin) return null;
    const data = event.data;
    if (!data || typeof data !== 'object' || data.flaude !== 'take' || typeof data.text !== 'string') return null;
    const text = data.text.replace(/\r\n?/g, '\n').trim();
    return text ? { text: text.slice(0, TAKE_MAX), cut: text.length > TAKE_MAX } : null;
  }

  /**
   * @param {{file:string, site:string, post:Function, onNotice:(text:string, quiet?:boolean)=>void, onFocus:(id:string)=>void,
   *   onTake:(text:string, site:string)=>boolean}} deps  onTake: the text as a quote of the conversation beside; false when there is none
   */
  function create(doc, id, { file, site, post, onNotice, onFocus, onTake }) {
    const el = doc.createElement('section');
    el.className = 'tile filet sitet';
    el.dataset.id = id;
    el.innerHTML = HTML;
    root.FlaudeFrameCut.attach(el.querySelector('.frame'), el.querySelector('.label'));
    const q = (selector) => el.querySelector(selector);
    const url = new URL(site);
    const frame = q('.ssite');
    const name = file ? file.split(/[\\/]/).pop() : '';
    q('.wn').textContent = name ? `${url.host} · ${name}` : url.host;
    q('.wn').title = site;
    q('.nm').textContent = url.host;
    frame.title = url.host;
    frame.src = site;
    let held = null;

    const say = (words, bad = false) => { q('.st').textContent = words; q('.st').className = `st${bad ? ' bad' : ''}`; };
    const reload = () => { frame.src = site; say('重新載入了'); setTimeout(() => say(''), 1500); };

    function show(taken) {
      held = taken;
      q('.stake').hidden = !taken;
      if (!taken) return;
      q('.stfrom').textContent = `${url.host} 交過來的${taken.cut ? `（太長，只留前 ${TAKE_MAX} 字）` : ''}：`;
      // As text: whatever the page put in it is shown, never read as markup.
      q('.sttext').textContent = taken.text;
    }

    function onMessage(event) {
      const taken = takenOf(event, frame.contentWindow, url.origin);
      if (taken) { show(taken); onNotice(`${url.host} 交過來一段字，在它的格子裡`, true); }
    }
    root.addEventListener('message', onMessage);

    el.addEventListener('click', (event) => {
      if (event.target.closest('.sreload')) { reload(); return; }
      if (!held) return;
      if (event.target.closest('.stdrop')) { show(null); return; }
      if (event.target.closest('.stin')) {
        if (onTake(held.text, site)) show(null); else onNotice('旁邊沒有對話可以帶進去', true);
        return;
      }
      if (event.target.closest('.stkeep')) {
        post('/api/site/keep', { text: held.text, url: site, typed: true })
          .then((got) => { onNotice(`存好了：${got.path}`, true); show(null); }, (err) => onNotice(err.message));
      }
    });
    el.addEventListener('mousedown', () => onFocus(id));

    function setRect(rect) {
      el.hidden = rect.hidden;
      el.style.left = `${rect.x}px`;
      el.style.top = `${rect.y}px`;
      el.style.width = `${rect.w}px`;
      el.style.height = `${rect.h}px`;
      el.classList.toggle('small', rect.w < SMALL);
      el.classList.toggle('off', Boolean(rect.off));
      el.classList.toggle('part', Boolean(rect.part));
    }

    return {
      el, id, file, site, kind: 'site', setRect,
      /** LocalMonkey has the script's new version (lib/sitetool.js), or could not take it. */
      onSite: (change) => { if (change.error) say(change.error, true); else reload(); },
      setPlace: (place) => { q('.pl').textContent = place; },
      mayClose: () => true,
      setFocused: (on) => el.classList.toggle('focused', on),
      focus: () => {},
      retheme: () => {},
      remove: () => { root.removeEventListener('message', onMessage); el.remove(); },
      // A site tile runs no conversation: what the page asks of one is answered by doing nothing.
      setSetup: () => {}, setWelcome: () => {}, setSummary: () => {}, setItems: () => {}, onItem: () => {}, onDelta: () => {},
      redecorate: () => {}, toggleProcess: () => {}, latest: () => {}, setQuote: () => {}, setCarry: () => {}, carrying: () => null,
      escape: () => {}, offer: () => null, summary: () => null, latestAnswer: () => null, noteSent: () => {},
      draft: () => ({ id, text: '', quote: null, pics: 0 }), setDraft: () => {}, onDisk: () => {},
    };
  }

  const api = { create, takenOf, TAKE_MAX };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.FlaudeSiteTile = api;
})(typeof self !== 'undefined' ? self : this);
