/**
 * The 背景 panel (Alt+Shift+U, or the inbox lamp on the bar): everything running in the background, in one place,
 * each with what can be done to it. Claude's conversations (at work, kept in the background, or in a terminal),
 * the programs the person started (servers, scripts), and the services of their session. Open, pause, stop,
 * start again, from the keyboard or with the buttons on the chosen row. Stopping asks twice.
 * The rows come from /api/background (lib/background.js, lib/workspace.js list).
 */
(function (root) {
  // The rules for each row are pure, and the tests load them in Node; the panel itself runs only in the page.
  const node = typeof module === 'object' && Boolean(module.exports);
  const { faceOf, atWork } = node ? require('./preview.js') : root.FlaudePreview;
  const escapeHtml = (text) => (node ? String(text) : root.FlaudeMd.escapeHtml(text));
  const hueOf = (slot) => root.FlaudePalette.hueOf(slot);
  const REFRESH_MS = 2000;
  /** A second press of a stopping key within this long does it. */
  const ARM_MS = 4000;
  const KEYS = [['↑↓', '選'], ['Enter', '打開'], ['Alt+P', '暫停／繼續'], ['Alt+X', '停止'], ['Alt+R', '重開'], ['打字', '找'], ['Esc', '離開']];

  /** How long, in a few characters. */
  function dur(seconds) {
    const s = Math.max(0, Number(seconds) || 0);
    if (s < 60) return '不到 1 分';
    if (s < 3600) return `${Math.floor(s / 60)} 分`;
    if (s < 86400) return `${Math.floor(s / 3600)} 時`;
    return `${Math.floor(s / 86400)} 天`;
  }
  /** Bytes as people say them. */
  function size(bytes) {
    const mb = (Number(bytes) || 0) / 1048576;
    return mb >= 1024 ? `${(mb / 1024).toFixed(1)} GB` : `${Math.round(mb)} MB`;
  }
  const home = (cwd) => String(cwd || '').replace(/^\/home\/[^/]+/, '~');

  /**
   * What can be done to a row, in order: the first is Enter's. Each: [act, words, key].
   * @returns {Array<[string, string, string]>}
   */
  function actsOf(row) {
    if (!row) return [];
    if (row.kind === 'claude') {
      if (row.live || row.outside) return [['window', '跳到它的視窗', 'Enter']];
      const busy = atWork(row);
      return [['open', '打開', 'Enter'], ...(busy ? [['halt', '停這一輪', 'Alt+P']] : []), ['close', row.open ? '關掉格子' : '收掉', 'Alt+X']];
    }
    if (row.kind === 'program') {
      const web = row.ports.length && !row.self ? [['web', `開網頁 :${row.ports[0]}`, 'Enter']] : [];
      const win = row.self ? [] : [['focus', '跳到它的視窗', web.length ? 'Shift+Enter' : 'Enter']];
      if (row.self) return [];
      return [...web, ...win, [row.paused ? 'resume' : 'pause', row.paused ? '繼續' : '暫停', 'Alt+P'], ['stop', '停止', 'Alt+X']];
    }
    if (!row.active) return [['start', '啟動', 'Enter']];
    return [[row.paused ? 'resume' : 'pause', row.paused ? '繼續' : '暫停', 'Alt+P'], ['restart', '重開', 'Alt+R'], ['stop', '停止', 'Alt+X']];
  }

  /** The line under a row's name. */
  function detailOf(row) {
    if (row.kind === 'claude') {
      const where = row.live || row.outside ? '終端機' : row.open ? (row.spaceLabel || `工作區 ${Number(row.space) || 1}`) : '背景，沒有格子';
      const doing = row.asking > 0 ? '等你回答' : atWork(row) ? '在做事' : row.unreadAt > 0 ? '回覆好了，還沒看' : '閒著';
      return [where, doing, home(row.cwd)].filter(Boolean).join(' · ');
    }
    if (row.kind === 'program') {
      return [row.ports.map((port) => `:${port}`).join(' '), `CPU ${row.cpu}%`, size(row.mem), home(row.cwd)].filter(Boolean).join(' · ');
    }
    return [row.what, row.active ? `CPU ${row.cpu}% · ${size(row.mem)}` : ''].filter(Boolean).join(' · ');
  }

  /** The word at the right: its state, and for how long. */
  function tagOf(row) {
    if (row.kind === 'claude') return row.asking > 0 ? '等你' : atWork(row) ? '在跑' : row.unreadAt > 0 ? '新回覆' : row.live || row.outside ? '終端機' : '背景';
    if (row.paused) return '暫停中';
    if (row.kind === 'service' && !row.active) return row.failed ? '壞掉了' : '沒在跑';
    return Number(row.up) < 60 ? '剛開始' : `跑了 ${dur(row.up)}`;
  }

  /** Heavy enough to be pointed out: a fifth of a core, or a gigabyte. */
  const heavy = (row) => row.kind !== 'claude' && (row.cpu >= 20 || row.mem >= 1073741824);

  function rowHtml(row, n, chosen) {
    const busy = row.kind === 'claude' ? atWork(row) : row.kind === 'program' || row.active;
    const off = row.kind === 'service' && !row.active;
    const cls = ['row', chosen ? 'on' : '', row.paused ? 'paused' : '', off ? 'off' : '', row.failed ? 'failed' : '', heavy(row) ? 'heavy' : '',
      row.kind === 'claude' && atWork(row) ? 'busy' : '', row.kind === 'claude' && row.unreadAt > 0 ? 'unread' : ''].filter(Boolean).join(' ');
    const face = row.kind === 'claude' ? `<span class="face${row.live || row.outside ? ' term' : row.open ? '' : ' sq'}">${escapeHtml(faceOf(row.name))}</span>`
      : `<span class="face plain${busy && !row.paused ? ' live' : ''}">${row.kind === 'service' ? '⚙' : row.self ? 'F' : '›'}</span>`;
    const mark = row.kind === 'service' && !row.mine ? '<span class="dim">系統附的</span>' : '';
    const acts = chosen ? `<span class="acts">${actsOf(row).map(([act, words]) => `<button type="button" data-act="${act}">${escapeHtml(words)}</button>`).join('')}</span>` : '';
    return `<div class="${cls}" role="option" data-n="${n}">${face}`
      + `<div class="rb"><div class="rn">${escapeHtml(row.name)}</div><div class="ru">${escapeHtml(detailOf(row))}</div></div>`
      + `<div class="rr">${mark}<span class="ago">${escapeHtml(tagOf(row))}</span></div>${acts}</div>`;
  }

  /** @param {{get:Function, post:Function, onNotice:(message:string)=>void, onClose:()=>void}} deps */
  function create(doc, { get, post, onNotice, onClose }) {
    const $ = (id) => doc.getElementById(id);
    const find = $('bg-find');
    let data = { claude: [], programs: [], services: [] };
    let loaded = false;
    let rows = [];
    let chosenKey = '';
    let armed = { key: '', at: 0 };
    let timer = 0;
    let busy = false;

    const isOpen = () => !$('bg').hidden;
    const keyOf = (row) => (row.kind === 'claude' ? `c${row.id}` : row.key);
    const chosen = () => rows.find((row) => keyOf(row) === chosenKey) || rows[0] || null;
    const say = (text, kind = '') => { const el = $('bg-state'); el.textContent = text; el.className = kind; };

    function trays() {
      const needle = find.value.trim().toLowerCase();
      const fits = (row) => !needle || [row.name, row.cwd, row.cmd, row.what, row.unit, ...(row.ports || []).map(String)]
        .some((text) => String(text || '').toLowerCase().includes(needle));
      return [
        { title: 'Claude 對話', rows: data.claude.map((row) => ({ ...row, kind: 'claude' })).filter(fits) },
        { title: '你開的程式', rows: data.programs.filter(fits) },
        { title: '服務', rows: data.services.filter(fits) },
      ].filter((tray) => tray.rows.length > 0);
    }

    function draw() {
      const laid = trays();
      rows = laid.flatMap((tray) => tray.rows);
      if (!rows.some((row) => keyOf(row) === chosenKey)) chosenKey = rows.length ? keyOf(rows[0]) : '';
      let n = 0;
      const html = laid.map((tray) => `<div class="tray">${escapeHtml(tray.title)} <b>${tray.rows.length}</b></div>`
        + tray.rows.map((row) => { const out = rowHtml(row, n, keyOf(row) === chosenKey); n += 1; return out; }).join('')).join('');
      $('bg-rows').innerHTML = html || `<div class="none">${loaded ? (find.value.trim() ? '沒有符合的' : '背景沒有在跑的東西') : '正在看這台電腦在跑什麼…'}</div>`;
      $('bg-rows').querySelectorAll('.row').forEach((el) => {
        const row = rows[Number(el.dataset.n)];
        if (row && row.kind === 'claude' && row.slot !== undefined) el.style.setProperty('--h', hueOf(row.slot).toFixed(1));
      });
      const on = $('bg-rows').querySelector('.on');
      if (on) on.scrollIntoView({ block: 'nearest' });
      // What is running: conversations at work (one with an answer waiting is done), programs, services that are up.
      const all = data.claude.filter((row) => atWork(row)).length + data.programs.length + data.services.filter((s) => s.active).length;
      const waiting = data.claude.filter((row) => row.unreadAt > 0 && !atWork(row)).length;
      $('bg-cap').textContent = loaded ? ['背景', `${all} 個在跑`, waiting ? `${waiting} 封新回覆` : ''].filter(Boolean).join(' · ') : '背景';
      const row = chosen();
      $('bg-keys').innerHTML = (row ? actsOf(row) : []).map(([, words, key]) => `<span><b>${escapeHtml(key)}</b> ${escapeHtml(words)}</span>`).join('')
        + KEYS.filter(([key]) => ['↑↓', '打字', 'Esc'].includes(key)).map(([key, words]) => `<span><b>${escapeHtml(key)}</b> ${escapeHtml(words)}</span>`).join('');
    }

    async function refresh() {
      try {
        data = await get('/api/background');
        loaded = true;
        if (isOpen()) draw();
      } catch (err) { say(err.message, 'lost'); }
    }

    function open() {
      $('bg').hidden = false;
      find.value = '';
      say('');
      armed = { key: '', at: 0 };
      draw();
      find.focus();
      refresh();
      clearInterval(timer);
      timer = setInterval(() => { if (!busy) refresh(); }, REFRESH_MS);
    }

    function close() {
      if (!isOpen()) return;
      clearInterval(timer);
      $('bg').hidden = true;
      onClose();
    }

    const toggle = () => (isOpen() ? close() : open());

    /** Something that ends a thing is done on its second press. @returns {boolean} whether to go ahead */
    function twice(row, act, words) {
      const key = `${keyOf(row)}:${act}`;
      if (armed.key === key && Date.now() - armed.at < ARM_MS) { armed = { key: '', at: 0 }; return true; }
      armed = { key, at: Date.now() };
      const careful = row.kind === 'service' && !row.mine ? '（系統附的服務，停了那個功能就不能用）' : '';
      say(`再按一次就${words}「${row.name}」${careful}`, 'ask');
      return false;
    }

    async function doAct(act) {
      const row = chosen();
      if (!row || busy) return;
      const offered = actsOf(row).find(([one]) => one === act);
      if (!offered) {
        if (row.kind === 'claude' && (row.live || row.outside) && act !== 'window') say('終端機裡的對話，要到它的視窗按 Esc 才停得掉：按 Enter 跳過去');
        else if (row.self) say('這就是 Flaude 本身。要停它，請在終端機打 flaude stop');
        return;
      }
      const words = offered[1];
      if (['stop', 'close'].includes(act) && (act === 'stop' || atWork(row)) && !twice(row, act, words)) return;
      if (act === 'restart' && !twice(row, act, words)) return;
      busy = true;
      say(`${words}：${row.name}…`, 'sending');
      try {
        if (row.kind === 'claude') {
          if (act === 'open') { await post('/api/open', { id: row.id }); close(); return; }
          if (act === 'halt') await post('/api/stop', { id: row.id });
          if (act === 'close') await post('/api/close', { id: row.id });
          if (act === 'window') await post('/api/background/act', { kind: 'window', pid: row.pid || row.outside });
        } else if (act === 'web') {
          root.open(`http://127.0.0.1:${row.ports[0]}/`, '_blank', 'noopener');
        } else {
          await post('/api/background/act', { kind: row.kind, act, pid: row.pid, started: row.started, unit: row.unit });
        }
        say(`${words}了：${row.name}`);
        await refresh();
      } catch (err) {
        say(err.message, 'lost');
      } finally {
        busy = false;
      }
    }

    function step(by) {
      if (!rows.length) return;
      const at = Math.max(0, rows.findIndex((row) => keyOf(row) === chosenKey));
      chosenKey = keyOf(rows[(at + by + rows.length) % rows.length]);
      armed = { key: '', at: 0 };
      say('');
      draw();
    }

    /** @returns {boolean} whether the key was the panel's: while it is up, every Alt key is */
    function onKey(event) {
      if (!isOpen()) return false;
      if (event.isComposing) return false;
      if (event.key === 'Escape') { if (find.value) { find.value = ''; draw(); } else close(); return true; }
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { step(event.key === 'ArrowDown' ? 1 : -1); return true; }
      if (event.key === 'Enter') {
        const acts = actsOf(chosen());
        const pick = event.shiftKey ? acts.find(([, , key]) => key === 'Shift+Enter') : acts.find(([, , key]) => key === 'Enter');
        if (pick) doAct(pick[0]);
        else doAct('');
        return true;
      }
      if (event.altKey && !event.ctrlKey && !event.metaKey) {
        const row = chosen();
        if (event.code === 'KeyU' && event.shiftKey) { close(); return true; }
        if (event.code === 'KeyP') doAct(row && row.kind === 'claude' ? 'halt' : row && row.paused ? 'resume' : 'pause');
        else if (event.code === 'KeyX') doAct(row && row.kind === 'claude' ? 'close' : 'stop');
        else if (event.code === 'KeyR') doAct('restart');
        return true;
      }
      return false;
    }

    find.addEventListener('input', () => { armed = { key: '', at: 0 }; draw(); });
    $('bg-rows').addEventListener('click', (event) => {
      const el = event.target.closest('.row');
      if (!el) return;
      const row = rows[Number(el.dataset.n)];
      if (!row) return;
      const button = event.target.closest('button[data-act]');
      if (keyOf(row) !== chosenKey) { chosenKey = keyOf(row); armed = { key: '', at: 0 }; say(''); draw(); }
      if (button) doAct(button.dataset.act);
      find.focus();
    });
    $('bg-rows').addEventListener('dblclick', (event) => {
      if (event.target.closest('button')) return;
      const first = actsOf(chosen())[0];
      if (first && first[2] === 'Enter') doAct(first[0]);
    });
    $('bg').addEventListener('mousedown', (event) => { if (event.target === $('bg')) close(); });

    return { open, close, toggle, isOpen, onKey };
  }

  const api = { create, actsOf, detailOf, tagOf, dur, size };
  if (node) module.exports = api;
  else root.FlaudeBackground = api;
})(typeof self !== 'undefined' ? self : this);
