/**
 * Desktop notices: a tile's turn ended, or it is waiting on the person, while Flaude's window is not the one in
 * use. Off until the person turns them on with a key (Alt+Shift+N), and that key is the only thing that ever asks
 * the browser's permission: never the page loading. The choice is kept in this browser, as the permission is.
 * A click on a notice brings the window and that tile up.
 *
 * The first half is plain logic, also run by the tests; `create` is the page's.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.FlaudeNotify = api;
})(typeof self !== 'undefined' ? self : this, function () {
  const KEY = 'flaude.notify';
  const ICON = '/icons/192.png';

  // A piece of work is called by what it is for, as its tile's title is (public/preview.js titleOf).
  const calledOf = (summary) => (!summary.chat && summary.job && summary.job.goal) || summary.name;
  const stateOf = (summary) => ({ busy: summary.mode !== 'idle', asking: Number(summary.asking) > 0 });
  const folder = (cwd) => String(cwd || '').split(/[\\/]/).filter(Boolean).pop() || '';
  const where = (summary) => `${summary.spaceLabel || `工作區 ${Number(summary.space) || 1}`} · ${summary.chat ? '聊天' : folder(summary.cwd)}`;

  /**
   * One conversation's summary as it comes in. What was already so when the page came is not news; a tile
   * that is not open, or one with a sentence queued behind the turn that ended, says nothing.
   * @param {Object<string, {busy:boolean, asking:boolean}>} seen what each conversation was last time
   * @returns {{seen:object, notice:null|{id:string, kind:'ask'|'done', title:string, body:string}}}
   */
  function step(seen, summary) {
    const now = stateOf(summary);
    const was = seen[summary.id];
    const next = { ...seen, [summary.id]: now };
    if (!was || !summary.open) return { seen: next, notice: null };
    const say = (kind, title) => ({ seen: next, notice: { id: summary.id, kind, title, body: where(summary) } });
    if (now.asking && !was.asking) return say('ask', `${calledOf(summary)} 在等你回答`);
    if (was.busy && !now.busy && !now.asking && !summary.queued) return say('done', `${calledOf(summary)} 做完了`);
    return { seen: next, notice: null };
  }

  /**
   * @param {{Notif:Function|undefined, win:{focus:Function}, hasFocus:()=>boolean, storage:{get:Function, set:Function},
   *   onOpen:(id:string)=>void, setNotice:(words:string, quiet?:boolean)=>void}} deps
   */
  function create({ Notif, win, hasFocus, storage, onOpen, setNotice }) {
    let on = storage.get(KEY) === 'on';
    let seen = {};
    const allowed = () => Boolean(Notif) && Notif.permission === 'granted';

    function show(notice) {
      try {
        // One notice a tile: a newer one takes its place, and a second Flaude page showing the same news adds nothing.
        const shown = new Notif(notice.title, { body: notice.body, tag: `flaude-${notice.id}`, icon: ICON });
        shown.onclick = () => { win.focus(); shown.close(); if (notice.kind) onOpen(notice.id); };
      } catch { /* the tile shows it anyway */ }
    }

    function onConv(summary) {
      const out = step(seen, summary);
      seen = out.seen;
      if (out.notice && on && allowed() && !hasFocus()) show(out.notice);
    }

    async function toggle() {
      if (on) {
        on = false;
        storage.set(KEY, 'off');
        setNotice('桌面通知：關', true);
        return;
      }
      if (!Notif) { setNotice('這個瀏覽器不能發桌面通知'); return; }
      const answer = Notif.permission === 'default' ? await Notif.requestPermission() : Notif.permission;
      if (answer !== 'granted') { setNotice('瀏覽器沒有允許通知：網址列左邊的網站設定裡可以打開，再按一次 Alt+Shift+N'); return; }
      on = true;
      storage.set(KEY, 'on');
      // The page cannot see whether the system lets the browser's notices through (Windows can turn them off):
      // it says so once, and sends one now, so whether it arrives is plain at once.
      setNotice('桌面通知：開，剛送了一則試試。沒跳出來：Windows 設定 → 系統 → 通知 要允許這個瀏覽器', true);
      show({ id: 'test', title: '通知開了', body: 'Flaude 不在前面時，格子做完或在等你回答會跳通知' });
    }

    return { onConv, toggle, isOn: () => on };
  }

  return { KEY, step, create };
});
