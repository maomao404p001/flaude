/**
 * One conversation on the phone: its thread (drawn as the desk draws it, public/view.js), the line to say
 * something, a stop button while it works, and the question it asks, answered with a tap. A permission is
 * allowed once or not at all: "always" is for the desk. A long press on a block copies it or quotes it.
 */
(function (root) {
  const Face = root.FlaudePhoneFace;
  const A = root.FlaudeAsking;
  const { createList } = root.FlaudeView;
  const escapeText = (text) => String(text).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const BLOCK = 'p, pre, li, blockquote, table, h1, h2, h3, h4, .msg.user';
  const LINE_PX = 26;
  const LINE_PAD = 28;
  // How often a conversation running in a terminal is read again while it is open here.
  const TERM_LOOK_MS = 4000;

  /**
   * @param {Document} doc
   * @param {{get:Function, post:Function, card:object, onNotice:(text:string)=>void, rowOf:(id:string)=>object|null}} deps
   */
  function create(doc, { get, post, card, onNotice, rowOf, carry = () => {} }) {
    const $ = (id) => doc.getElementById(id);
    const thread = $('thread');
    const line = $('say');
    let id = '';
    let items = [];
    let partial = false;
    let quote = '';
    let answering = { askId: '', state: null };
    let sending = false;
    // Pictures and files going with the next sentence: a picture as the desk pastes one, a file kept on the desk.
    let atts = [];
    const MAX_ATTS = 8;
    const PIC_SIDE = 2048;
    const FILE_MAX = 25 * 1024 * 1024;
    const list = createList(thread, { scroller: $('thread-scroll'), askState: (ask) => (ask.askId === answering.askId ? answering.state : null) });

    const row = () => rowOf(id);
    const nearEnd = () => { const el = $('thread-scroll'); return el.scrollHeight - el.scrollTop - el.clientHeight < 80; };

    function draw(follow) {
      list.drawAll(items, 0);
      // The desk's "always" choice is not offered here (the server refuses it from a phone anyway).
      const open = A.openAsk(items);
      if (open && open.form === 'permit' && open.always) thread.querySelectorAll('.ask.open button[data-pick="2"]').forEach((button) => button.closest('li').remove());
      $('thread-cut').hidden = !partial;
      // 帶去做事 is no button here: the chat asks, and a 要 typed back carries it over by itself.
      const live = root.FlaudeOffer.liveOffer(items, row());
      thread.querySelectorAll('.offerp').forEach((one) => { if (!one.querySelector('.rep')) one.remove(); });
      if (live) {
        const holder = thread.querySelector(`[data-id="${CSS.escape(String(live.id))}"]`);
        const where = live.name ? ` ${escapeText(live.name)} ` : '專案';
        if (holder) holder.insertAdjacentHTML('beforeend', `<p class="carry-ask">要帶去${where}做事嗎？回「要」就自動開好，直接跳過去。</p>`);
      }
      drawBar();
      // Again after the frame: the view finishes some blocks (code, diffs) only once they are on the page.
      if (follow) { const end = () => { $('thread-scroll').scrollTop = $('thread-scroll').scrollHeight; }; end(); root.requestAnimationFrame(end); }
    }

    /** Under the thread: the open question's buttons, the quote going along, stop while it works. */
    function drawBar() {
      const open = A.openAsk(items);
      const choices = Face.phoneChoices(open);
      $('ask-bar').innerHTML = choices.map((one) => `<button type="button" class="ask-act ${one.choice}" data-choice="${one.choice}">${escapeText(one.says)}</button>`).join('');
      $('ask-bar').hidden = choices.length === 0;
      $('quote-chip').hidden = !quote;
      $('quote-text').textContent = quote;
      const busy = Boolean(row()) && row().mode && row().mode !== 'idle';
      $('stop').hidden = !busy;
      const can = Face.canSay(row());
      $('composer').hidden = !can;
      $('read-only').hidden = can || !id;
      const app = row() && row().app;
      $('read-only').innerHTML = app
        ? `這一場是 Claude App 開的，在那邊回。 <a class="to-app" href="${escapeText(app)}">到 Claude App 回覆 →</a>`
        : '這一場開在終端機裡，手機上只能看。';
      const live = !open && root.FlaudeOffer.liveOffer(items, row());
      line.placeholder = open ? A.askHint(open).replace(/Enter/g, '送出') : live ? '回「要」就帶去做事' : '說點什麼';
    }

    /** A conversation in a terminal sends nothing here as it goes: its record is read again, now and then. */
    async function refresh() {
      const at = id;
      if (!at || !Face.inTerminal(row()) || root.document.hidden) return;
      try {
        const got = await get(`/api/peek?id=${encodeURIComponent(at)}`);
        if (at !== id || !got.items) return;
        if (JSON.stringify(got.items) === JSON.stringify(items)) return;
        const follow = nearEnd();
        items = got.items;
        draw(follow);
      } catch { /* the next look tries again */ }
    }
    setInterval(refresh, TERM_LOOK_MS);

    async function open(next) {
      id = next;
      quote = '';
      dropAtts();
      answering = { askId: '', state: null };
      items = [];
      partial = false;
      draw(true);
      const r = row();
      $('thread-name').textContent = r ? r.name : '';
      const kept = root.FlaudePhone && root.FlaudePhone.itemsOf(id);
      if (kept) { items = kept; draw(true); } else {
        try {
          const got = await get(`/api/peek?id=${encodeURIComponent(id)}`);
          if (id !== next) return;
          items = got.items || [];
          partial = true;
          draw(true);
        } catch (err) { onNotice(err.message); }
      }
      if (Face.canSay(r)) post('/api/read', { id }).catch(() => undefined);
    }

    function fit() {
      line.style.setProperty('height', 'auto');
      const size = Face.lineHeightFor(line.scrollHeight, LINE_PX, LINE_PAD);
      line.style.setProperty('height', `${size.px}px`);
      line.classList.toggle('scrolls', size.scrolls);
    }

    async function answer(send) {
      const open = A.openAsk(items);
      if (!open || sending) return;
      sending = true;
      try { await post('/api/answer', { conv: id, ask: open.askId, ...send }); onNotice(''); } catch (err) { onNotice(err.message); }
      sending = false;
    }

    /** The send button, or Enter on a keyboard that has one. With a question open, the words answer it. */
    async function say() {
      const text = line.value.trim();
      const open = A.openAsk(items);
      if (open && text) {
        const step = A.askStep(open, answering.askId === open.askId ? answering.state : A.startState(open), { key: 'Enter', typed: text });
        if (step.send) { line.value = ''; fit(); await answer(step.send); return; }
      }
      if (!text && !quote && !atts.length) return;
      if (sending) return;
      if (atts.some((one) => one.loading)) { onNotice('圖片還在處理，等一下再送'); return; }
      const live = !open && !quote && !atts.length && Face.saysYes(text) && root.FlaudeOffer.liveOffer(items, row());
      if (live) { line.value = ''; fit(); carry(id, live.name); return; }
      sending = true;
      try {
        const term = Face.inTerminal(row());
        // Pictures go along as the desk's pasted ones ([圖1]…); files, and every picture into a terminal, are kept
        // on the desk first and named by their path for Claude to read there.
        const pics = term ? [] : atts.filter((one) => one.pic);
        const kept = [];
        for (const one of atts.filter((att) => !pics.includes(att))) {
          if (atts.length > 1) onNotice(`正在傳 ${one.name}…`);
          kept.push((await post('/api/upload', { name: one.name, data: one.data })).path);
        }
        const marks = pics.map((one, i) => `[圖${i + 1}]`).join(' ');
        const files = kept.map((where) => `附檔：${where}`).join('\n');
        const said = [text, marks, files].filter(Boolean).join('\n') || (pics.length ? '看這張圖' : '');
        if (term) {
          // Into the terminal it runs in, as typed there; a quote goes along in front of the words.
          const words = quote ? `${quote.split('\n').map((l) => `> ${l}`).join('\n')}\n\n${said}` : said;
          await post('/api/termsay', { id, text: words });
          setTimeout(refresh, 1500);
        } else await post('/api/send', { conv: id, text: said, typed: true, ...(quote ? { quote } : {}), ...(pics.length ? { images: pics.map((one) => ({ type: one.type, data: one.data })) } : {}) });
        onNotice('');
        line.value = '';
        quote = '';
        dropAtts();
        fit();
        drawBar();
      } catch (err) { onNotice(err.message); }
      sending = false;
    }

    function pick(n) {
      const open = A.openAsk(items);
      if (!open) return;
      const state = answering.askId === open.askId ? answering.state : A.startState(open);
      const step = A.askStep(open, state, { key: String(n), typed: '' });
      if (!step.handled) return;
      if (step.send && step.send.choice === 'always') { onNotice('手機上只能允許這一次'); return; }
      answering = { askId: open.askId, state: step.state };
      if (step.send) answer(step.send); else draw(false);
    }

    /** A long press on a block: copy it, or say something about it. */
    function onHold(target) {
      const block = target.closest ? target.closest(BLOCK) : null;
      if (!block || !thread.contains(block)) return;
      const text = block.innerText.trim();
      if (!text) return;
      const copy = { label: '複製', run: () => navigator.clipboard.writeText(text).then(() => onNotice('複製了'), () => onNotice('這個瀏覽器不讓網頁複製')) };
      const ask = { label: '問這一段', run: () => { quote = text.slice(0, 20000); drawBar(); line.focus(); } };
      card.open({ title: '這一段', note: text.length > 140 ? `${text.slice(0, 140)}…` : text, actions: Face.canSay(row()) ? [ask, copy] : [copy] });
    }

    // ----- what comes from the server -----
    function onItems(conv, next) { if (conv === id) { const follow = partial || items.length === 0 || nearEnd(); items = next; partial = false; draw(follow); } }
    function onItem(conv, item) { if (conv === id) { const follow = nearEnd(); items = Face.withItem(items, item); draw(follow); } }
    function onDelta(conv, itemId, text) { if (conv === id) { const follow = nearEnd(); items = Face.withDelta(items, itemId, text); draw(follow); } }
    function onConv(summary) { if (summary && summary.id === id) { $('thread-name').textContent = summary.name; drawBar(); } }

    /** A picture made small enough to send (a phone photo is several MB): its longest side at most PIC_SIDE, as JPEG. */
    function shrink(file) {
      return new Promise((resolve, reject) => {
        const img = new Image();
        const url = URL.createObjectURL(file);
        img.onload = () => {
          const scale = Math.min(1, PIC_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
          const canvas = doc.createElement('canvas');
          canvas.width = Math.round(img.naturalWidth * scale);
          canvas.height = Math.round(img.naturalHeight * scale);
          canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
          URL.revokeObjectURL(url);
          resolve(canvas.toDataURL('image/jpeg', 0.85).split(',')[1]);
        };
        img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('這張圖打不開')); };
        img.src = url;
      });
    }
    const asBase64 = (file) => new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
      reader.onerror = () => reject(new Error('讀不到這個檔案'));
      reader.readAsDataURL(file);
    });

    function drawAtts() {
      $('att-chips').hidden = atts.length === 0;
      $('att-chips').innerHTML = atts.map((one, n) => `<span class="att${one.pic ? ' pic' : ''}">`
        + (one.pic ? `<img src="${one.url}" alt="">` : `<i>📄</i><b>${escapeText(one.name)}</b>`)
        + `${one.loading ? '<em>…</em>' : ''}<button type="button" data-drop="${n}" aria-label="不傳這個">×</button></span>`).join('');
    }
    function dropAtts() { atts.forEach((one) => one.url && URL.revokeObjectURL(one.url)); atts = []; drawAtts(); }

    async function addFiles(files) {
      for (const file of files) {
        if (atts.length >= MAX_ATTS) { onNotice(`一次最多 ${MAX_ATTS} 個`); break; }
        if (file.size > FILE_MAX) { onNotice(`${file.name} 太大（最多 25 MB）`); continue; }
        const pic = /^image\/(png|jpe?g|gif|webp|heic|heif)$/i.test(file.type);
        const one = { pic, name: file.name || (pic ? 'photo.jpg' : 'file'), type: pic ? 'image/jpeg' : file.type, data: '', url: pic ? URL.createObjectURL(file) : '', loading: true };
        atts = atts.concat(one);
        drawAtts();
        try {
          // A GIF keeps its frames; every other picture is sent as a smaller JPEG.
          if (pic && file.type === 'image/gif' && file.size < 5 * 1024 * 1024) { one.type = 'image/gif'; one.data = await asBase64(file); }
          else one.data = pic ? await shrink(file) : await asBase64(file);
          if (pic && !/\.(jpe?g|gif)$/i.test(one.name)) one.name = `${one.name.replace(/\.[^.]*$/, '') || 'photo'}.${one.type === 'image/gif' ? 'gif' : 'jpg'}`;
          one.loading = false;
        } catch (err) { onNotice(err.message); atts = atts.filter((other) => other !== one); }
        drawAtts();
      }
    }
    $('attach').addEventListener('click', () => $('attach-input').click());
    $('attach-input').addEventListener('change', () => { const files = Array.from($('attach-input').files || []); $('attach-input').value = ''; addFiles(files); });
    $('att-chips').addEventListener('click', (event) => {
      const button = event.target.closest('[data-drop]');
      if (!button) return;
      const [gone] = atts.splice(Number(button.dataset.drop), 1);
      if (gone && gone.url) URL.revokeObjectURL(gone.url);
      drawAtts();
    });

    line.addEventListener('input', fit);
    line.addEventListener('keydown', (event) => { if (event.key === 'Enter' && !event.shiftKey && !event.isComposing && root.matchMedia('(hover: hover)').matches) { event.preventDefault(); say(); } });
    $('send').addEventListener('click', say);
    $('stop').addEventListener('click', () => post(Face.inTerminal(row()) ? '/api/termstop' : '/api/stop', { id }).catch((err) => onNotice(err.message)));
    $('quote-drop').addEventListener('click', () => { quote = ''; drawBar(); });
    $('ask-bar').addEventListener('click', (event) => { const button = event.target.closest('[data-choice]'); if (button) answer({ choice: button.dataset.choice }); });
    thread.addEventListener('click', (event) => { const button = event.target.closest('button[data-pick]'); if (button) pick(Number(button.dataset.pick)); });
    root.FlaudePhoneCard.onLongPress(thread, onHold);

    return { open, onItems, onItem, onDelta, onConv, current: () => id };
  }

  root.FlaudePhoneThread = { create };
})(self);
