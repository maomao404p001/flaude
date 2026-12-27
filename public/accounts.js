/**
 * The person's accounts, in the sheet of the subscription's limits: which one is in use, how much of each is left,
 * and the buttons to add one, sign in, use one now or take one away (lib/accounts.js). Taking one away is asked twice.
 */
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.FlaudeAccounts = api;
})(typeof self !== 'undefined' ? self : this, function (root) {
  const Bar = typeof module === 'object' && module.exports ? require('./limitbar.js') : root.FlaudeLimitBar;
  const escapeText = (text) => String(text).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

  /** What one account's line says of it. */
  function saidOf(one, now) {
    if (one.twin) return `跟帳號 ${one.twin} 是同一個帳號，沒有用處：移除它，或重新登入另一個`;
    if (!one.loggedIn && one.email) return '登入不在了（失效，或被別的帳號換掉）：按「登入」接回來';
    if (!one.loggedIn) return '還沒登入：在打開的視窗和瀏覽器裡登入，好了這裡會自己更新';
    if (one.spentUntil > now) return `用完了，${Bar.when(one.spentUntil, now)} 恢復（還有 ${Bar.countdown(one.spentUntil - now)}）`;
    const known = Bar.linesOf({ windows: one.windows }, now).filter((line) => line.known);
    return known.length ? known.map((line) => `${line.name}剩 ${Math.max(0, 100 - line.used)}%`).join('，') : '可以用';
  }

  const button = (act, id, label) => `<button type="button" class="abtn" data-act="${act}"${id ? ` data-id="${escapeText(id)}"` : ''}>${escapeText(label)}</button>`;

  function rowHtml(one, now, asking) {
    const buttons = [
      one.loggedIn && !one.twin && !one.current ? button('use', one.id, '用這個') : '',
      one.id !== 'main' && (!one.loggedIn || one.twin) ? button('login', one.id, '登入') : '',
      one.id !== 'main' ? button('remove', one.id, asking === one.id ? '確定移除？' : '移除') : '',
    ].join('');
    return `<div class="arow${one.current ? ' on' : ''}"><b class="acct">${one.n}</b><span class="awho">${escapeText(one.email || '新帳號')}`
      + `${one.plan ? ` <i>${escapeText(one.plan)}</i>` : ''}${one.current ? ' <em>使用中</em>' : ''}<small>${escapeText(saidOf(one, now))}</small></span><span class="abtns">${buttons}</span></div>`;
  }

  /** @param {{auto:boolean, accounts:object[]}|null} view  @param {{now:number, asking?:string, note?:string}} how */
  function html(view, { now, asking = '', note = '' }) {
    if (!view) return '';
    const auto = view.accounts.length > 1
      ? `<label class="aauto"><input type="checkbox" data-act="auto"${view.auto ? ' checked' : ''}> 用完自動換下一個，恢復了再換回來</label>` : '';
    return `<span class="cap">帳號</span>${view.accounts.map((one) => rowHtml(one, now, asking)).join('')}`
      + `<div class="afoot">${button('add', '', '＋ 加一個帳號')}${auto}</div>${note ? `<p class="anote" role="status">${escapeText(note)}</p>` : ''}`;
  }

  function create(doc, { get, post, now = Date.now }) {
    const el = doc.getElementById('accounts-body');
    let view = null;
    let asking = '';
    let note = '';
    const draw = () => { el.innerHTML = html(view, { now: now(), asking, note }); };

    function set(next) { view = next || null; draw(); }
    function open() {
      asking = '';
      note = '';
      reload();
    }
    function reload() { get('/api/accounts').then(set, (err) => { note = err.message; draw(); }); }

    function act(name, id, on) {
      if (name === 'remove' && asking !== id) { asking = id; draw(); return; }
      asking = '';
      note = '';
      post(`/api/accounts/${name}`, name === 'auto' ? { on } : id ? { id } : {}).then((done) => {
        // Where Flaude cannot open a window itself, it says what to type.
        note = done.command ? `在終端機執行這一行來登入：${done.command}`
          : name === 'add' || name === 'login' ? '登入視窗打開了。瀏覽器如果自動帶入舊帳號，先在那裡換成要加的那個。' : '';
        set(done);
      }, (err) => { note = err.message; draw(); });
    }

    el.addEventListener('click', (event) => {
      const hit = event.target.closest('button[data-act]');
      if (hit) act(hit.dataset.act, hit.dataset.id || '');
    });
    el.addEventListener('change', (event) => { if (event.target.dataset.act === 'auto') act('auto', '', event.target.checked); });
    return { open, reload, set };
  }

  return { create, html, saidOf };
});
