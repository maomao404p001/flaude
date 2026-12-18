/**
 * The page a phone opens from the desk's QR code: https://<tunnel>/pair#<code>. The code is read from the
 * address and taken out of it at once (so it is not left in the history), then sent once with a name for the
 * phone. The answer sets the phone's own key as a cookie this page never sees.
 */
(function () {
  const code = location.hash.slice(1);
  if (code) history.replaceState(null, '', location.pathname);
  const $ = (id) => document.getElementById(id);
  const say = (text) => { $('said').textContent = text; };

  // A first guess at a name, from what kind of phone this is; he can change it.
  const guess = () => (/iPhone/.test(navigator.userAgent) ? 'iPhone' : /iPad/.test(navigator.userAgent) ? 'iPad' : /Android/.test(navigator.userAgent) ? 'Android' : '手機');

  async function pair() {
    $('go').disabled = true;
    say('配對中…');
    try {
      const res = await fetch('/pair', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Flaude': 'page' },
        body: JSON.stringify({ code, name: $('name').value }) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || '沒有配成');
      $('ask').hidden = true;
      say(`配好了：${data.name}。`);
      setTimeout(() => location.replace('/'), 800);
    } catch (err) {
      $('go').disabled = false;
      say(`${err.message}。在電腦上再按一次 Alt+Shift+M，掃新的 QR 碼。`);
    }
  }

  if (!code) return;
  $('scan').hidden = true;
  $('ask').hidden = false;
  $('name').value = guess();
  $('go').addEventListener('click', pair);
  $('name').addEventListener('keydown', (event) => { if (event.key === 'Enter') pair(); });
})();
