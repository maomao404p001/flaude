/**
 * Notices on the phone, turned on by a tap in 更多 (a browser asks for that permission only after a tap). The
 * phone's browser subscribes with this Flaude's public key; Flaude keeps only the push address and knocks on it
 * when a conversation waits for an answer or is done (lib/phonepush.js). On an iPhone this works only once
 * Flaude is on the home screen: Safari in a tab cannot get notices.
 */
(function (root) {
  const fromText = (text) => Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

  /** @returns {'none'|'install'|'denied'|'ready'} what the phone can do now */
  function canNotify(nav, win) {
    if (!('serviceWorker' in nav) || !('PushManager' in win) || !('Notification' in win)) {
      const iphone = /iPhone|iPad/.test(nav.userAgent || '');
      const standalone = win.matchMedia && win.matchMedia('(display-mode: standalone)').matches;
      return iphone && !standalone ? 'install' : 'none';
    }
    return win.Notification.permission === 'denied' ? 'denied' : 'ready';
  }

  const SAYS = {
    none: '這個瀏覽器收不到通知。',
    install: '先把 Flaude 放到主畫面（分享 → 加入主畫面），從那裡打開，才收得到通知。',
    denied: '通知被擋了。到手機的設定裡打開這個網站的通知。',
  };

  /**
   * @param {Document} doc
   * @param {{get:Function, post:Function, onNotice:(text:string)=>void, onOpen:(conv:string)=>void}} deps
   */
  function create(doc, { get, post, onNotice, onOpen }) {
    const button = doc.getElementById('push-toggle');
    const note = doc.getElementById('push-note');
    let on = false;

    function draw(state) {
      button.hidden = state !== 'ready';
      button.textContent = on ? '關掉通知' : '打開通知';
      note.textContent = state === 'ready' ? (on ? '有對話在等你回答、或做完了，手機會跳通知。' : '有對話在等你回答、或做完了的時候，讓手機跳通知。') : SAYS[state];
    }

    async function start() {
      const state = canNotify(navigator, root);
      if (state !== 'ready') { draw(state); return; }
      try {
        await navigator.serviceWorker.register('/phonesw.js', { scope: '/' });
        on = (await get('/api/push/key')).on === true;
      } catch (err) { onNotice(err.message); }
      draw(state);
    }

    async function turnOn() {
      if (await Notification.requestPermission() !== 'granted') { draw(canNotify(navigator, root)); return; }
      const worker = await navigator.serviceWorker.ready;
      const { key } = await get('/api/push/key');
      const sub = (await worker.pushManager.getSubscription()) || await worker.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: fromText(key) });
      await post('/api/push/on', { endpoint: sub.endpoint });
      on = true;
    }

    async function turnOff() {
      const worker = await navigator.serviceWorker.ready;
      const sub = await worker.pushManager.getSubscription();
      if (sub) await sub.unsubscribe();
      await post('/api/push/off', {});
      on = false;
    }

    button.addEventListener('click', () => {
      button.disabled = true;
      (on ? turnOff() : turnOn()).catch((err) => onNotice(err.message)).finally(() => { button.disabled = false; draw(canNotify(navigator, root)); });
    });
    // A tap on a notice while the page is open: the worker says which conversation.
    if ('serviceWorker' in navigator) navigator.serviceWorker.addEventListener('message', (event) => { if (event.data && event.data.open) onOpen(event.data.open); });

    start();
  }

  /** The conversation a tapped notice opened the page at (#c=<id>), once. */
  function convFromHash(loc, hist) {
    const found = /^#c=([A-Za-z0-9_-]{1,64})$/.exec(loc.hash || '');
    if (found) hist.replaceState(null, '', '/');
    return found ? found[1] : '';
  }

  const api = { create, canNotify, convFromHash, fromText };
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.FlaudePhonePush = api;
})(typeof self !== 'undefined' ? self : globalThis);
