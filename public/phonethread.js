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
      if (!text && !quote) return;
      if (sending) return;
      const live = !open && !quote && Face.saysYes(text) && root.FlaudeOffer.liveOffer(items, row());
      if (live) { line.value = ''; fit(); carry(id, live.name); return; }
      sending = true;
      try {
        if (Face.inTerminal(row())) {
          // Into the terminal it runs in, as typed there; a quote goes along in front of the words.
          const words = quote ? `${quote.split('\n').map((l) => `> ${l}`).join('\n')}\n\n${text}` : text;
          await post('/api/termsay', { id, text: words });
          setTimeout(refresh, 1500);
        } else await post('/api/send', { conv: id, text, typed: true, ...(quote ? { quote } : {}) });
        line.value = '';
        quote = '';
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
