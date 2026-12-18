/**
 * Alt+Shift+M: the phones paired with this Flaude (lib/deviceroutes.js). Enter makes a pairing code, shown as a
 * QR code for the phone's camera (good once, for two minutes); X signs the chosen phone out, Shift+X all of them.
 * While any phone is paired, a small mark stays on the bar, so it is never forgotten that one is.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.FlaudePairSheet = api;
})(typeof self !== 'undefined' ? self : this, function () {
  const escapeText = (text) => String(text).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const WARNING = '配好的手機能看你的對話和檔案，也能叫 Claude 在這台電腦上做事。不用了就登出它。';
  const HINTS_ON = [['Enter', '出配對碼'], ['↑↓', '選手機'], ['X', '登出這支'], ['Shift+X', '全部登出'], ['Esc', '關掉']];
  const HINTS_OFF = [['↑↓', '選手機'], ['X', '登出這支'], ['Shift+X', '全部登出'], ['Esc', '關掉']];

  /** The QR code as one SVG path of unit squares, with the quiet zone of four modules around it. */
  function qrSvg(rows) {
    const quiet = 4;
    const size = rows.length + quiet * 2;
    const squares = rows.flatMap((row, y) => [...row].map((on, x) => (on === '1' ? `M${x + quiet} ${y + quiet}h1v1h-1z` : ''))).join('');
    return `<svg class="qr" viewBox="0 0 ${size} ${size}" role="img" aria-label="配對用的 QR 碼" shape-rendering="crispEdges"><rect class="qr-bg" width="${size}" height="${size}"/><path class="qr-fg" d="${squares}"/></svg>`;
  }

  function when(at, now) {
    if (!at) return '';
    const minutes = Math.round((now - at) / 60000);
    if (minutes < 1) return '剛剛';
    if (minutes < 60) return `${minutes} 分鐘前`;
    const hours = Math.round(minutes / 60);
    return hours < 48 ? `${hours} 小時前` : `${Math.round(hours / 24)} 天前`;
  }

  function deviceHtml(device, n, at, now) {
    return `<div class="row${n === at ? ' on' : ''}" role="option" data-n="${n}"><div class="rb"><div class="rn">${escapeText(device.name)}</div>`
      + `<div class="ru">配對於 ${escapeText(when(device.paired, now))} · 上次用 ${escapeText(when(device.lastSeen, now))}${device.lastAddr ? ` · ${escapeText(device.lastAddr)}` : ''}</div></div></div>`;
  }

  /**
   * @param {Document} doc
   * @param {{get:Function, post:Function, onNotice:(message:string)=>void, onClose:()=>void}} deps
   */
  function create(doc, { get, post, onNotice, onClose }) {
    const $ = (id) => doc.getElementById(id);
    let view = { on: false, devices: [] };
    let code = null;
    let at = 0;
    let timer = null;

    const isOpen = () => !$('pair').hidden;

    function drawCode() {
      if (!view.on) { $('pair-code').innerHTML = `<p class="pair-off">${escapeText(view.error ? `${view.error}。` : '')}${escapeText(view.off || '')}</p>`; return; }
      if (!code || Date.now() >= code.until) { code = null; $('pair-code').innerHTML = '<p class="pair-ask">按 Enter 出一個配對碼，用手機的相機掃它。</p>'; return; }
      const left = Math.max(0, Math.ceil((code.until - Date.now()) / 1000));
      $('pair-code').innerHTML = `${qrSvg(code.rows)}<p class="pair-left">${left} 秒內有效，只能用一次 · ${escapeText(code.url.replace(/#.*/, ''))}</p>`;
    }

    function draw() {
      const now = Date.now();
      drawCode();
      $('pair-rows').innerHTML = view.devices.length ? view.devices.map((device, n) => deviceHtml(device, n, at, now)).join('') : '<div class="none">沒有配對的手機。</div>';
      $('pair-keys').innerHTML = (view.on ? HINTS_ON : HINTS_OFF).map(([keys, does]) => `<span><b>${escapeText(keys)}</b> ${escapeText(does)}</span>`).join('');
    }

    async function refresh() {
      view = await get('/api/devices');
      at = Math.min(at, Math.max(0, view.devices.length - 1));
      draw();
    }

    async function open() {
      $('pair').hidden = false;
      $('pair-warn').textContent = WARNING;
      $('pair').querySelector('.sheet').focus();
      try { await refresh(); } catch (err) { onNotice(err.message); close(); }
      clearInterval(timer);
      timer = setInterval(() => { if (code) drawCode(); }, 1000);
    }

    function close() {
      if (!isOpen()) return;
      $('pair').hidden = true;
      clearInterval(timer);
      code = null;
      onClose();
    }

    // His own Enter or click: the server makes no code without it.
    async function makeCode() {
      if (!view.on) return;
      try { code = await post('/api/devices/code', { typed: true }); drawCode(); } catch (err) { onNotice(err.message); }
    }

    async function signOut(all) {
      const chosen = view.devices[at];
      if (!all && !chosen) return;
      try { view = await post('/api/devices/remove', all ? { all: true } : { id: chosen.id }); at = 0; draw(); } catch (err) { onNotice(err.message); }
    }

    function onKey(event) {
      if (!isOpen()) return false;
      const count = view.devices.length;
      if (event.key === 'Escape') close();
      else if (event.key === 'Enter') makeCode();
      else if (event.code === 'KeyX') signOut(event.shiftKey);
      else if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && count) { at = (at + (event.key === 'ArrowDown' ? 1 : -1) + count) % count; draw(); }
      return true;
    }

    /** A phone was paired or signed out: the bar's mark, and the sheet if it is open (the code is used up). */
    function onPaired(count) {
      $('phone-mark').hidden = !(count > 0);
      if (isOpen()) { code = null; refresh().catch(() => undefined); }
    }

    $('pair-code').addEventListener('click', (event) => { if (event.target.closest('.pair-ask')) makeCode(); });
    $('pair-rows').addEventListener('click', (event) => {
      const el = event.target.closest('.row');
      if (el) { at = Number(el.dataset.n); draw(); }
    });
    $('pair').addEventListener('mousedown', (event) => { if (event.target === $('pair')) close(); });
    $('phone-mark').addEventListener('click', () => open());

    return { open, close, isOpen, onKey, onPaired };
  }

  return { create, qrSvg, WARNING };
});
