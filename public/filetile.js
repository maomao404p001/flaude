/**
 * A file tile: a file of his in the workspace, beside the tile it was opened from. Markdown shows rendered
 * (Ctrl+Shift+V flips to its source and back, as in VS Code); other text opens in the editor (Monaco, in a
 * frame of Flaude's own: public/editorframe.js); a picture shows as itself; anything else says what it is.
 * Ctrl+S saves (a person's key, as the `!` line's); a save the disk has moved on from shows both sides.
 * A change on disk is taken in place when nothing is unsaved, and asked about when something is.
 * It answers the same calls a conversation tile does (public/tile.js), most of them by doing nothing.
 */
(function (root) {
  const T = root.FlaudeFileText;
  const SMALL = 520;
  const DRAFT = 'flaude.filedraft.';
  const DRAFT_MS = 500;
  const HTML = '<div class="frame"><div class="cut" aria-hidden="true"><div class="edge"></div></div><header class="th"><span class="where"><b class="kind">檔案</b><span class="wn"></span></span>'
    + '<span class="st"></span><span class="fflip" role="button" hidden></span><span class="fcopy" role="button" title="複製這個檔案的完整路徑">複製路徑</span></header>'
    + '<div class="fbar" role="status" hidden></div><div class="fbody"></div>'
    + '<div class="box fask" hidden><div class="line"><span class="prompt">&gt;</span><input type="text" aria-label="問這個檔"></div></div></div>'
    + '<div class="label"><i class="dot"></i><span class="nm"></span><span class="pl"></span></div>';
  const escapeText = (text) => String(text).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const live = new Set();

  /** Flaude's palette as the editor takes it, read from the page as it is drawn now. */
  function lookOf(doc) {
    const probe = doc.createElement('i');
    probe.hidden = true;
    doc.body.appendChild(probe);
    const colour = (name) => { probe.style.color = `var(--${name})`; return T.hexOf(getComputedStyle(probe).color); };
    const vars = Object.fromEntries(['bg', 'fg', 'dim', 'faint', 'mid', 'accent', 'green', 'yellow', 'red', 'line', 'soft', 'tc'].map((name) => [name, colour(name)]));
    probe.remove();
    const rgb = vars.bg.match(/[0-9a-f]{2}/g).map((pair) => parseInt(pair, 16));
    const dark = (rgb[0] * 299 + rgb[1] * 587 + rgb[2] * 114) / 1000 < 128;
    const seen = getComputedStyle(doc.documentElement);
    const scroll = doc.querySelector('.tile .scroll');
    return { theme: T.themeOf(vars, dark), font: seen.getPropertyValue('--mono').trim() || 'monospace', size: Math.round(parseFloat(getComputedStyle(scroll || doc.body).fontSize) || 14),
      changed: `${vars.yellow}33`, changedEdge: vars.yellow };
  }

  // A theme chosen (html[data-theme]) is the editors' too, at once.
  if (typeof MutationObserver === 'function' && root.document) {
    new MutationObserver(() => requestAnimationFrame(() => live.forEach((tile) => tile.retheme()))).observe(root.document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'style', 'class'] });
  }

  async function fetchJson(url, options) {
    const res = await fetch(url, options).catch(() => { throw new Error('連不到 Flaude（它沒在跑）'); });
    const data = await res.json().catch(() => ({}));
    return { ok: res.ok, status: res.status, data };
  }
  const PAGE = { 'x-flaude': 'page' };

  /** @param {{file:string, onNotice:(text:string, quiet?:boolean)=>void, onFocus:(id:string)=>void}} deps */
  /** onAsk(question): sends it to the conversation the file belongs to; resolves to that tile's name, or rejects. */
  function create(doc, id, { file, onNotice, onFocus, onAsk, askWhere = () => null }) {
    const el = doc.createElement('section');
    el.className = 'tile filet';
    el.dataset.id = id;
    el.innerHTML = HTML;
    root.FlaudeFrameCut.attach(el.querySelector('.frame'), el.querySelector('.label'));
    const q = (selector) => el.querySelector(selector);
    const body = q('.fbody');
    const cut = Math.max(file.lastIndexOf('\\'), file.lastIndexOf('/')) + 1;
    // The name first: a long folder gives way at the end, never the name.
    q('.wn').innerHTML = `${escapeText(file.slice(cut))}<span class="fdir"> ${escapeText(file.slice(0, cut))}</span>`;
    q('.wn').title = file;
    q('.nm').textContent = file.slice(cut);
    let info = null;
    let version = '';
    let frame = null;
    let editor = null;
    let dirty = false;
    let mode = '';
    let conflict = null;
    let line = 1;
    // His unsaved text while a markdown file is shown rendered (the editor is gone then).
    let unsaved = null;
    let draftTimer = 0;

    const say = (words, bad = false) => { q('.st').textContent = words; q('.st').className = `st${bad ? ' bad' : ''}`; };
    const drawState = () => { if (!conflict) say(dirty ? '沒存 · Ctrl+S 存' : ''); el.classList.toggle('dirty', dirty); };

    function bar(html) {
      q('.fbar').hidden = !html;
      q('.fbar').innerHTML = html || '';
    }

    function keepDraft() {
      clearTimeout(draftTimer);
      draftTimer = setTimeout(() => {
        try {
          if (dirty && textNow() !== null) sessionStorage.setItem(DRAFT + id, JSON.stringify({ version, text: textNow() }));
          else sessionStorage.removeItem(DRAFT + id);
        } catch { /* kept in this page only */ }
      }, DRAFT_MS);
    }

    function draftFor(now) {
      try {
        const kept = JSON.parse(sessionStorage.getItem(DRAFT + id) || 'null');
        return kept && kept.version === now ? kept.text : null;
      } catch { return null; }
    }

    // What the editor frame tells the tile: its keys are Flaude's (Alt), the pointer moving over it, a change.
    const textNow = () => (editor ? editor.text() : unsaved);

    const host = {
      key: (event) => doc.dispatchEvent(new KeyboardEvent('keydown', { key: event.key, code: event.code, altKey: true, shiftKey: event.shiftKey, bubbles: true, cancelable: true })),
      save: () => save(),
      flip: () => flip(),
      pointer: (x, y, buttons) => {
        if (!frame) return;
        const box = frame.getBoundingClientRect();
        frame.dispatchEvent(new MouseEvent('mousemove', { clientX: box.left + x, clientY: box.top + y, buttons, bubbles: true }));
      },
      pressed: () => onFocus(id),
      changed: (now) => { dirty = now; drawState(); keepDraft(); },
    };

    // The header's word for the other way of seeing a markdown file: the same as Ctrl+Shift+V.
    const drawFlip = () => {
      const flipper = q('.fflip');
      flipper.hidden = !(info && info.kind === 'text' && T.isMarkdown(file));
      flipper.textContent = mode === 'read' ? '編輯' : '看排版';
      flipper.title = `${mode === 'read' ? '改這個檔' : '看排好的樣子'}（Ctrl+Shift+V）`;
    };

    const ask = q('.fask input');
    // Said again whenever it may have changed: which tile gets it is the one thing to know before Enter.
    const drawAsk = () => { ask.placeholder = T.askWordsOf(askWhere(), held ? held.text : ''); };
    ask.addEventListener('focus', drawAsk);

    /** What he picked in the file: in the editor with its lines, in the rendering as the words. */
    function pickedNow() {
      if (mode === 'edit' && editor && editor.picked) return editor.picked();
      const chosen = doc.getSelection();
      const read = body.querySelector('.fread');
      if (!chosen || chosen.isCollapsed || !read || !read.contains(chosen.anchorNode)) return null;
      return { text: chosen.toString(), from: 0, to: 0 };
    }

    // A part handed over by 問 AI (or Alt+Q) on the file: asked about with the next question.
    let held = null;
    const holdPart = (quote) => {
      held = quote && quote.text ? { text: quote.text, from: 0, to: 0 } : null;
      drawAsk();
      if (held) ask.focus();
    };

    async function sendAsk() {
      const asked = T.askOf({ file, picked: pickedNow() || held, question: ask.value });
      if (!asked || !onAsk) return;
      const typed = ask.value;
      const part = held;
      ask.value = '';
      holdPart(null);
      try {
        const where = await onAsk(asked);
        onNotice(`問題送去「${where}」了，答案在那一格`, true);
      } catch (err) {
        // What was typed and the part handed over are put back, to be sent again.
        if (!ask.value) { ask.value = typed; if (part) holdPart(part); }
        onNotice(err.message, true);
      }
    }

    function showRendered(text) {
      mode = 'read';
      // Drawn as an answer is (public/md.js, prose.css): the same markdown, the same look.
      body.innerHTML = `<div class="fread" tabindex="-1"><div class="thread">${root.FlaudeMd.render(text, {}).html}</div></div>`;
      drawFlip();
    }

    function openEditor(text) {
      mode = 'edit';
      drawFlip();
      body.innerHTML = '';
      frame = doc.createElement('iframe');
      frame.className = 'fedit';
      frame.title = `編輯 ${file.slice(cut)}`;
      frame.src = '/editor.html';
      body.appendChild(frame);
      return new Promise((resolve) => {
        frame.addEventListener('load', async () => {
          editor = frame.contentWindow.FlaudeEditor;
          await editor.open({ text, file, look: lookOf(doc) }, host);
          const kept = unsaved !== null ? unsaved : draftFor(version);
          unsaved = null;
          if (kept !== null && kept !== text) editor.restore(kept);
          if (line > 1) editor.reveal(line);
          if (el.classList.contains('focused')) editor.focus();
          resolve();
        }, { once: true });
      });
    }

    async function showPicture() {
      const res = await fetch(`/api/file/image?path=${encodeURIComponent(file)}`, { headers: PAGE });
      if (!res.ok) { body.innerHTML = `<p class="fwhat">${escapeText(T.describe(info))}</p>`; return; }
      const url = URL.createObjectURL(await res.blob());
      body.innerHTML = `<div class="fpic"><img alt="${escapeText(file.slice(cut))}" src="${url}"></div><p class="fwhat dim">${escapeText(T.describe(info))}</p>`;
    }

    async function load() {
      const got = await fetchJson(`/api/file?path=${encodeURIComponent(file)}`, { headers: PAGE });
      if (!got.ok) { body.innerHTML = `<p class="fwhat">${escapeText(got.data.error || '打不開')}</p>`; return; }
      info = got.data;
      version = info.version || '';
      if (info.kind === 'image') { await showPicture(); return; }
      if (info.kind !== 'text') { body.innerHTML = `<p class="fwhat">${escapeText(T.describe(info))}</p>`; return; }
      // A text file can be asked about; a picture or anything else cannot be read by the question.
      q('.fask').hidden = !onAsk;
      drawAsk();
      const kept = draftFor(version);
      if (T.isMarkdown(file) && kept === null) showRendered(info.text);
      else await openEditor(info.text);
    }

    /** Ctrl+Shift+V on a markdown file: its rendering and its source, where it was. */
    async function flip() {
      if (!info || info.kind !== 'text' || !T.isMarkdown(file)) return;
      // Both sides shown: settled first (the rendering has no room for two).
      if (conflict) { onNotice('先決定兩邊要用哪一個（Ctrl+S 用你的，或改用磁碟上的），再切換', true); return; }
      if (mode === 'read') { await openEditor(info.text); return; }
      line = editor ? editor.line() : 1;
      const text = editor ? editor.text() : info.text;
      unsaved = dirty ? text : null;
      if (dirty) onNotice('看的是改過還沒存的樣子；Ctrl+S 照樣存', true);
      frame = null;
      editor = null;
      showRendered(text);
      body.querySelector('.fread').focus();
    }

    async function save() {
      const text = textNow();
      if (text === null || !info || info.kind !== 'text') return;
      const against = conflict ? conflict.version : version;
      const got = await fetchJson('/api/file/save', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path: file, text, version: against, typed: true }) });
      if (got.ok) {
        version = got.data.version;
        info = { ...info, text, version };
        if (conflict) { conflict = null; editor.closeBoth(); bar(''); }
        if (editor) editor.saved(); else { unsaved = null; dirty = false; keepDraft(); }
        say('已存');
        setTimeout(drawState, 1500);
        return;
      }
      if (got.status === 409 && got.data.disk) { if (!editor) await openEditor(info.text); showConflict(got.data.disk); return; }
      say(got.data.error || '存不進去', true);
    }

    function showConflict(disk) {
      conflict = disk;
      editor.showBoth(disk.text);
      say('兩邊不一樣', true);
      bar('磁碟上的檔案在你打開之後改過了：左邊是磁碟上的，右邊是你的（還可以改）。'
        + '<b>Ctrl+S</b> 用右邊存檔 · <button type="button" class="ftake">改用磁碟上的</button>');
    }

    function takeDisk() {
      if (!conflict) return;
      version = conflict.version;
      info = { ...info, text: conflict.text, version };
      editor.takeDisk(conflict.text);
      conflict = null;
      bar('');
      drawState();
    }

    /** The file changed on disk (lib/fileroutes.js watches it). */
    async function onDisk(change) {
      if (!info || change.version === version || conflict) return;
      if (change.kind !== 'text' || info.kind !== 'text') { await load(); return; }
      const got = await fetchJson(`/api/file?path=${encodeURIComponent(file)}`, { headers: PAGE });
      if (!got.ok || got.data.kind !== 'text' || got.data.version === version) return;
      const disk = got.data;
      if (dirty) {
        bar('磁碟上的檔案改了，你這裡還有沒存的修改。<button type="button" class="fboth">看兩邊</button> · <button type="button" class="fload">載入磁碟上的（丟掉你的）</button> · <button type="button" class="fkeep">先不管</button>');
        q('.fbar').dataset.disk = JSON.stringify({ text: disk.text, version: disk.version });
        return;
      }
      version = disk.version;
      info = disk;
      if (mode === 'read') { showRendered(disk.text); onNotice(`${file.slice(cut)} 在磁碟上改了，已更新`, true); return; }
      const range = editor ? editor.applyDisk(disk.text) : null;
      if (range) onNotice(`${file.slice(cut)} 在磁碟上改了第 ${range.from}${range.toAfter > range.from ? `–${range.toAfter}` : ''} 行，已更新`, true);
    }

    el.addEventListener('click', (event) => {
      if (event.target.closest('.fcopy')) {
        navigator.clipboard.writeText(file).then(() => onNotice(`已複製路徑：${file}`, true), () => onNotice(file, true));
        return;
      }
      if (event.target.closest('.fflip')) { flip(); return; }
      if (event.target.closest('.ftake')) { takeDisk(); return; }
      const held = q('.fbar').dataset.disk ? JSON.parse(q('.fbar').dataset.disk) : null;
      if (event.target.closest('.fkeep')) { bar(''); return; }
      if (held && event.target.closest('.fboth')) { bar(''); showConflict(held); return; }
      if (held && event.target.closest('.fload')) { conflict = held; takeDisk(); }
    });
    el.addEventListener('mousedown', () => onFocus(id));
    el.addEventListener('keydown', (event) => {
      if (event.target === ask) {
        // The ask line: Enter sends it, Esc goes back to the file; Ctrl+S still saves the file.
        if (event.key === 'Enter' && !event.isComposing && !event.shiftKey) { event.preventDefault(); sendAsk(); return; }
        if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); api.focus(true); return; }
        if (T.forwards(event) === 'save') { event.preventDefault(); save(); }
        return;
      }
      // Typing a letter on the rendering starts a question (it has nothing else to type into).
      if (mode === 'read' && !q('.fask').hidden && event.key.length === 1 && !event.ctrlKey && !event.altKey && !event.metaKey) { ask.focus(); return; }
      // In the rendering (the editor frame takes its own keys): the flip, and Ctrl+S for what is unsaved.
      const which = T.forwards(event);
      if (which === 'flip') { event.preventDefault(); flip(); }
      if (which === 'save') { event.preventDefault(); save(); }
    });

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

    const api = {
      el, id, file, kind: 'file', setRect, onDisk,
      setPlace: (place) => { q('.pl').textContent = place; },
      // Alt+W on unsaved edits: said once, and the second Alt+W closes (what was typed is then gone).
      mayClose: () => {
        if (!dirty || el.dataset.warned === '1') return true;
        el.dataset.warned = '1';
        say('還沒存：Ctrl+S 存，再按一次 Alt+W 就不存關掉', true);
        setTimeout(() => { delete el.dataset.warned; drawState(); }, 4000);
        return false;
      },
      setFocused: (on) => { el.classList.toggle('focused', on); drawAsk(); },
      // The ask line keeps the keys while he is typing in it (a click there focuses this tile too).
      focus: (toFile = false) => {
        if (!toFile && doc.activeElement === ask) return;
        if (editor && mode === 'edit') editor.focus();
        else { const read = body.querySelector('.fread'); if (read && doc.activeElement !== read) read.focus({ preventScroll: true }); }
      },
      retheme: () => { if (editor && mode === 'edit') editor.retheme(lookOf(doc)); },
      remove: () => {
        live.delete(api);
        clearTimeout(draftTimer);
        try { sessionStorage.removeItem(DRAFT + id); } catch { /* nothing was kept */ }
        el.remove();
      },
      // A file tile runs no conversation: what the page asks of one is answered by doing nothing.
      setSetup: () => {}, setWelcome: () => {}, setSummary: () => {}, setItems: () => {}, onItem: () => {}, onDelta: () => {},
      redecorate: () => {}, toggleProcess: () => {}, latest: () => {}, setQuote: holdPart, setCarry: () => {}, carrying: () => null,
      escape: () => {}, offer: () => null, summary: () => null, latestAnswer: () => null, noteSent: () => {},
      draft: () => ({ id, text: '', quote: null, pics: 0 }), setDraft: () => {},
    };
    live.add(api);
    load().catch((err) => { body.innerHTML = `<p class="fwhat">${escapeText(err.message)}</p>`; });
    return api;
  }

  root.FlaudeFileTile = { create, lookOf };
})(self);
