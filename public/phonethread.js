/**
 * One conversation on the phone: its thread (drawn as the desk draws it, public/view.js), the line to say
 * something, a stop button while it works, and the question it asks, answered with a tap. A permission is
 * allowed once or not at all: "always" is for the desk. A long press on a block copies it or quotes it.
 */
(function (root) {
  const Face = root.FlaudePhoneFace;
  const A = root.FlaudeAsking;
  const Out = root.FlaudePhoneOut;
  const { createList } = root.FlaudeView;
  const escapeText = (text) => String(text).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const BLOCK = 'p, pre, li, blockquote, table, h1, h2, h3, h4, .msg.user';
  // 帶去做事. 開新的 beside it makes a folder, which only the desk may (public/phone.css hides it).
  const OFFER = '.offer:not(.rep):not(.new)';
  // Scrolled up by more than this, the way back to the end is offered.
  const AWAY_PX = 240;
  const LINE_PX = 26;
  const LINE_PAD = 28;
  // How often a conversation running in a terminal is read again while it is open here.
  const TERM_LOOK_MS = 4000;
  // How many of the last exchanges a conversation the desk has not open shows (lib/workspace.js peek).
  const ROUNDS = 10;
  // And this soon after something was typed into it from here.
  const TERM_SAID_MS = 1500;

  /**
   * @param {Document} doc
   * @param {{get:Function, post:Function, card:object, onNotice:(text:string)=>void, rowOf:(id:string)=>object|null, carry:(id:string, name:string, where?:object)=>Promise<void>}} deps
   *   carry: a chat's conclusion taken to work; done when the work is there, or it did not go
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
    // The chats whose conclusion is being taken to work now: the hand-off is written first, which takes a while.
    let carrying = [];
    const list = createList(thread, { scroller: $('thread-scroll'), onMore: () => { drawSteps(true); foldAgain(); }, askState: (ask) => (ask.askId === answering.askId ? answering.state : null) });

    // The tools it used are one line, 做了 N 步, opened by a tap; while it works, the step it is at stands under it.
    const steps = root.FlaudeFold.createFolds(thread, { min: 1, going: true, words: (fold) => `做了 ${fold.steps} 步` });
    const drawSteps = (force) => steps.apply(items, isBusy(), force);

    const pics = root.FlaudePhonePics.create(doc, { card, onNotice, line });

    // Said instead of typed: the words come into the line of the conversation they were said in, to be sent by him.
    const voice = root.FlaudePhoneVoice.create(doc, { post, onNotice, conv: () => id, onText: (conv, text) => {
      if (conv === id) { setLine(root.FlaudePhoneVoice.joined(line.value, text)); return; }
      drafts.set(conv, { text: root.FlaudePhoneVoice.joined(drafts.get(conv).text, text) });
      onNotice(`剛才說的字放在「${Face.subjectOf(rowOf(conv)) || '對話'}」的輸入框裡`);
    } });

    const store = Out.createStore(root.localStorage);
    const drafts = Out.createDrafts(store);
    const out = Out.createOut({ store, onChange: onOut, onDone: pics.release,
      send: deliver });
    const shotsOf = (one) => one.pics.filter((pic) => !pic.name);
    // Where the desk kept a file, by its number: a sentence sent again does not send its files again.
    const kept = new Map();
    async function keepOnDesk(pic) {
      if (!kept.has(pic.n)) kept.set(pic.n, (await post('/api/upload', { name: pic.name || `photo.${pic.type.split('/').pop()}`, data: pic.data })).path);
      return kept.get(pic.n);
    }

    /**
     * One sentence to the desk. A file is kept there and named by its path for Claude to read; so is a picture going
     * into a terminal, where the words are typed in (lib/termsay.js) with their quote in front.
     */
    async function deliver(one) {
      const term = Face.inTerminal(rowOf(one.conv));
      const paths = [];
      for (const pic of one.pics.filter((other) => term || other.name)) paths.push(`附檔：${await keepOnDesk(pic)}`);
      const shots = term ? [] : shotsOf(one);
      const text = [Face.withMarks(one.text, shots.length)].concat(paths).filter(Boolean).join('\n');
      if (!term) return post('/api/send', { conv: one.conv, text, typed: true, key: one.key, ...(one.quote ? { quote: one.quote } : {}), ...Face.picsBody(shots) });
      await post('/api/termsay', { id: one.conv, text: quoted(one.quote) + text });
      setTimeout(refresh, TERM_SAID_MS);
      return {};
    }
    const quoted = (words) => (words ? `${words.split('\n').map((text) => `> ${text}`).join('\n')}\n\n` : '');

    const row = () => rowOf(id);
    const isBusy = () => Boolean(row() && row().mode && row().mode !== 'idle');
    const below = () => { const el = $('thread-scroll'); return el.scrollHeight - el.scrollTop - el.clientHeight; };
    const nearEnd = () => below() < 80;
    /** 回到最下面 is there while the end is out of sight. */
    const drawEnd = () => { $('to-end').hidden = below() < AWAY_PX; };

    const nodesInSight = () => Array.from(thread.children).filter((one) => one.dataset.id && one.offsetHeight > 0);
    /**
     * The items from the top of the screen on and where they stand, so a thread drawn again can be put back under the
     * reader's eyes: by the first of them that is not folded away meanwhile.
     */
    function placeRead() {
      const top = $('thread-scroll').getBoundingClientRect().top;
      const seen = nodesInSight().map((one) => ({ id: one.dataset.id, box: one.getBoundingClientRect() }));
      const from = seen.findIndex((one) => one.box.bottom > top);
      return from === -1 ? [] : seen.slice(from).map((one) => ({ id: one.id, at: one.box.top }));
    }
    function backTo(places) {
      const byId = new Map(nodesInSight().map((one) => [one.dataset.id, one]));
      const place = places.find((one) => byId.has(one.id));
      if (place) $('thread-scroll').scrollTop += byId.get(place.id).getBoundingClientRect().top - place.at;
    }

    const toolsOf = (node) => Array.from(node.querySelectorAll('details'));
    /** What he opened or folded himself (a tool's result, a helper's steps), by item and by its place in it. */
    let folds = [];
    function onFold(summary) {
      const one = summary.parentElement;
      const holder = summary.closest('[data-id]');
      if (!holder || one.tagName !== 'DETAILS') return;
      const mine = { id: holder.dataset.id, n: toolsOf(holder).indexOf(one), open: !one.open };
      folds = folds.filter((other) => other.id !== mine.id || other.n !== mine.n).concat(mine);
    }
    function foldAgain() {
      if (!folds.length) return;
      const byId = new Map(Array.from(thread.children).map((node) => [node.dataset.id, node]));
      folds.forEach(({ id: item, n, open: was }) => { const one = byId.has(item) ? toolsOf(byId.get(item))[n] : null; if (one) one.open = was; });
    }
    const toEnd = () => { $('thread-scroll').scrollTop = $('thread-scroll').scrollHeight; };

    /** 帶去做事 under a chat's answer, the desk's own button (public/offer.js): the latest answer's can be pressed. */
    function drawOffers() {
      const live = root.FlaudeOffer.liveOffer(items, row());
      root.FlaudeOffer.markOffers(thread, live ? live.id : '', null);
      const going = carrying.find((one) => one.at === id);
      const button = going ? Array.from(thread.querySelectorAll(OFFER)).pop() : null;
      if (!button) return;
      button.disabled = true;
      button.classList.add('going');
      button.querySelector('.ow').textContent = going.name ? `正在帶去 ${going.name}…` : '正在帶過去…';
    }

    /** @param {string} at the chat  @param {string} name the project, '' to pick one  @param {{cwd:string}} [where] the one picked */
    async function takeToWork(at, name, where) {
      if (carrying.some((one) => one.at === at)) return;
      carrying = carrying.concat({ at, name });
      drawOffers();
      await carry(at, name, where);
      carrying = carrying.filter((one) => one.at !== at);
      // Drawn from the start: its words may still say it is on its way.
      if (id === at) draw(nearEnd());
    }

    /** The sentences on their way, under the thread, drawn as the desk's own copy of them will be. */
    function outHtml(one) {
      const files = one.pics.filter((pic) => pic.name).map((pic) => `附檔：${pic.name}`);
      const shots = shotsOf(one).map((pic, i) => `<img alt="圖${i + 1}" src="${pic.url}">`).join('');
      const words = root.FlaudeView.describe({ kind: 'user', text: quoted(one.quote) + [Face.withMarks(one.text, shotsOf(one).length)].concat(files).filter(Boolean).join('\n') }).html;
      const lost = one.lost ? `（原本的 ${one.lost} 個圖片或檔案不在了，重送只帶字）` : '';
      const why = one.state === 'failed' ? `<div class="out-why"><p>沒送出：${escapeText(one.why)}${lost}</p><button type="button" data-again="${one.key}">重送</button><button type="button" class="quiet" data-back="${one.key}">拿回來改</button></div>` : '';
      return `<div class="msg user out ${one.state}">${words}${shots ? `<span class="shots">${shots}</span>` : ''}</div>${why}`;
    }
    function drawOut() { $('outbox').innerHTML = out.of(id).map(outHtml).join(''); }
    function onOut(conv, failed) {
      const looking = conv === id && !$('view-thread').hidden;
      if (conv === id) { const follow = nearEnd(); drawOut(); if (follow) toEnd(); }
      if (failed && !looking) onNotice(`「${Face.subjectOf(rowOf(conv)) || '對話'}」有一句沒送出，點進去重送`);
    }

    /** The line's words, and what is kept of them for when this conversation is opened again. */
    function setLine(text) { line.value = text; drafts.set(id, { text }); fit(); }
    function setQuote(text) { quote = text; drafts.set(id, { quote }); drawBar(); }

    function draw(follow) {
      const place = follow ? null : placeRead();
      list.drawAll(items, 0, { keep: !follow });
      drawSteps(true);
      list.fill();
      foldAgain();
      // The desk's "always" choice is not offered here (the server refuses it from a phone anyway).
      const open = A.openAsk(items);
      if (open && open.form === 'permit' && open.always) thread.querySelectorAll('.ask.open button[data-pick="2"]').forEach((button) => button.closest('li').remove());
      $('thread-cut').hidden = !partial;
      drawOffers();
      drawOut();
      drawBar();
      // Again after the frame: the view finishes some blocks (code, diffs) only once they are on the page.
      if (follow) { toEnd(); root.requestAnimationFrame(toEnd); }
      else backTo(place);
      drawEnd();
    }

    /** Over the thread, as in the list: work's project first, what it is about under it. Work has a ground of its own above and below. */
    function drawHead(r) {
      const kind = Face.kindOf(r);
      const about = r ? Face.subjectOf(r) : '';
      $('thread-name').textContent = kind.work ? kind.place : about;
      $('thread-kind').innerHTML = kind.work ? `<b>${kind.word}</b> ${escapeText(about)}` : kind.word;
      $('view-thread').classList.toggle('work', kind.work);
    }

    /** Under the thread: the open question's buttons, the quote going along, stop while it works. */
    function drawBar() {
      const open = A.openAsk(items);
      const choices = Face.phoneChoices(open);
      $('ask-bar').innerHTML = choices.map((one) => `<button type="button" class="ask-act ${one.choice}" data-choice="${one.choice}">${escapeText(one.says)}</button>`).join('');
      $('ask-bar').hidden = choices.length === 0;
      $('quote-chip').hidden = !quote;
      $('quote-text').textContent = quote;
      const busy = isBusy();
      const can = Face.canSay(row());
      $('composer').hidden = !can;
      // The stop button takes width from the line: what is typed there wraps anew.
      if ($('stop').hidden === busy) { $('stop').hidden = !busy; fit(); }
      $('read-only').hidden = can || !id;
      const app = row() && row().app;
      $('read-only').innerHTML = app
        ? `這一場是 Claude App 開的，在那邊回。 <a class="to-app" href="${escapeText(app)}">到 Claude App 回覆 →</a>`
        : '這一場沒有開著，手機上只能看。';
      line.placeholder = open ? A.askHint(open).replace(/Enter/g, '送出') : Face.kindOf(row()).hint;
    }

    /** A conversation in a terminal sends nothing here as it goes: its record is read again, now and then. */
    async function refresh() {
      const at = id;
      if (!at || !Face.inTerminal(row()) || root.document.hidden) return;
      try {
        const got = await get(`/api/peek?id=${encodeURIComponent(at)}&rounds=${ROUNDS}`);
        if (at !== id || !got.items) return;
        if (JSON.stringify(got.items) === JSON.stringify(items)) return;
        const follow = nearEnd();
        items = got.items;
        out.settle(at, items, true);
        draw(follow);
      } catch { /* the next look tries again */ }
    }
    setInterval(refresh, TERM_LOOK_MS);

    async function open(next) {
      if (next !== id) voice.leave();
      id = next;
      pics.show(id);
      const draft = drafts.get(id);
      quote = draft.quote;
      line.value = draft.text;
      answering = { askId: '', state: null };
      items = [];
      folds = [];
      partial = false;
      fit();
      draw(true);
      const r = row();
      drawHead(r);
      const kept = root.FlaudePhone && root.FlaudePhone.itemsOf(id);
      if (kept) { items = kept; out.settle(id, items, true); draw(true); } else {
        try {
          const got = await get(`/api/peek?id=${encodeURIComponent(id)}&rounds=${ROUNDS}`);
          if (id !== next) return;
          items = got.items || [];
          partial = true;
          out.settle(id, items, true);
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

    /** @returns {Promise<boolean>} whether the answer went */
    async function answer(send) {
      const open = A.openAsk(items);
      if (!open || sending) return false;
      sending = true;
      let went = true;
      try { await post('/api/answer', { conv: id, ask: open.askId, ...send }); onNotice(''); } catch (err) { went = false; onNotice(err.message); }
      sending = false;
      return went;
    }

    /** The send button, or Enter on a keyboard that has one. With a question open, the words answer it. */
    async function say() {
      const text = line.value.trim();
      const open = A.openAsk(items);
      if (open && text) {
        const step = A.askStep(open, answering.askId === open.askId ? answering.state : A.startState(open), { key: 'Enter', typed: text });
        if (step.send) {
          const typed = line.value;
          const at = id;
          setLine('');
          const went = await answer(step.send);
          // Not sent: the words are put back where they were written, and why stays on the screen.
          if (!went && !drafts.get(at).text) { if (at === id) setLine(typed); else drafts.set(at, { text: typed }); }
          // An answer is words only: the pictures wait for the next sentence, and that is said.
          if (went && pics.count()) onNotice('回答只帶字，圖和檔案還留著，下一句再送');
          return;
        }
      }
      if (!text && !quote && !pics.count()) return;
      if (pics.reading()) { onNotice('還在處理圖片或檔案，等一下再送'); return; }
      const live = !open && !quote && !pics.count() && Face.saysYes(text) && root.FlaudeOffer.liveOffer(items, row());
      if (live) { setLine(''); takeToWork(id, live.name); return; }
      const said = { conv: id, text, quote, pics: pics.take() };
      setLine('');
      setQuote('');
      out.add(said);
      toEnd();
    }

    /** 重送 and 拿回來改 under a sentence that did not go. */
    function onOutPress(event) {
      const button = event.target.closest('button');
      if (!button) return;
      if (button.dataset.again) { out.again(button.dataset.again); return; }
      if (line.value.trim() || quote || pics.count()) { onNotice('輸入框裡還有字，先送出或清掉再拿回來'); return; }
      const one = out.takeBack(button.dataset.back);
      if (!one) return;
      pics.putBack(one.pics);
      setLine(one.text);
      setQuote(one.quote);
      line.focus();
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
      const ask = { label: '問這一段', run: () => { setQuote(text.slice(0, 20000)); line.focus(); } };
      card.open({ title: '這一段', note: text.length > 140 ? `${text.slice(0, 140)}…` : text, actions: Face.canSay(row()) ? [ask, copy] : [copy] });
    }

    // ----- what comes from the server -----
    function onItems(conv, next) { out.settle(conv, next, true); if (conv === id) { const follow = partial || items.length === 0 || nearEnd(); items = next; partial = false; draw(follow); } }
    function onItem(conv, item) { out.settle(conv, [item]); if (conv === id) { const follow = nearEnd(); items = Face.withItem(items, item); draw(follow); } }
    /** Words arriving touch their own item only: a long thread is not drawn again for each of them. */
    function onDelta(conv, itemId, text) {
      if (conv !== id) return;
      const follow = nearEnd();
      items = Face.withDelta(items, itemId, text);
      const item = items.find((one) => one.id === itemId);
      if (!item) return;
      list.draw(item, 0);
      drawOffers();
      if (follow) toEnd();
      drawEnd();
    }
    function onConv(summary) {
      if (!summary || summary.id !== id) return;
      const follow = nearEnd();
      const place = follow ? [] : placeRead();
      drawHead(summary);
      drawBar();
      drawOffers();
      drawSteps(false);
      if (follow) toEnd(); else backTo(place);
    }
    /** The line to the desk is up again: what came meanwhile in a conversation the desk has no tile of is asked for. */
    async function onBack() {
      const at = id;
      if (!at) return;
      try {
        const got = await get(`/api/peek?id=${encodeURIComponent(at)}&rounds=${ROUNDS}`);
        const fresh = got.items || [];
        out.settle(at, fresh, true);
        if (at !== id) return;
        const follow = nearEnd();
        items = fresh.reduce(Face.withItem, items);
        draw(follow);
      } catch { /* the next time it is up */ }
    }

    line.addEventListener('input', () => { drafts.set(id, { text: line.value }); fit(); });
    line.addEventListener('keydown', (event) => { if (event.key === 'Enter' && !event.shiftKey && !event.isComposing && root.matchMedia('(hover: hover)').matches) { event.preventDefault(); say(); } });
    $('thread-scroll').addEventListener('scroll', drawEnd, { passive: true });
    $('to-end').addEventListener('click', toEnd);
    $('send').addEventListener('click', say);
    $('stop').addEventListener('click', () => post(Face.inTerminal(row()) ? '/api/termstop' : '/api/stop', { id }).catch((err) => onNotice(err.message)));
    $('quote-drop').addEventListener('click', () => setQuote(''));
    $('outbox').addEventListener('click', onOutPress);
    $('ask-bar').addEventListener('click', (event) => { const button = event.target.closest('[data-choice]'); if (button) answer({ choice: button.dataset.choice }); });
    thread.addEventListener('click', (event) => { const summary = event.target.closest('summary'); if (summary) onFold(summary); });
    thread.addEventListener('click', (event) => { const button = event.target.closest(OFFER); if (button && !button.disabled) takeToWork(id, button.dataset.name); });
    thread.addEventListener('click', (event) => { const button = event.target.closest('button[data-pick]'); if (button) pick(Number(button.dataset.pick)); });
    root.FlaudePhoneCard.onLongPress(thread, onHold);

    return { open, onItems, onItem, onDelta, onConv, onBack, takeToWork, current: () => id,
      atEnd: nearEnd, toEnd };
  }

  root.FlaudePhoneThread = { create };
})(self);
