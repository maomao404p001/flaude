/**
 * One tile: one conversation, with its own thread, its own line to type in and its own counters.
 * The frame carries the title in its top edge, as a TUI's does; the label on the bottom edge has the
 * name and the tile's place, filled in when the tile is the focused one.
 */
(function (root) {
  const { createList, baseName } = root.FlaudeView;
  const { hueOf } = root.FlaudePalette;
  const { escapeHtml } = root.FlaudeMd;
  const A = root.FlaudeAsking;
  const { stepsFor, showing } = root.FlaudeWelcome;
  const PIC_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];
  const MAX_PICS = 8;
  const MAX_PIC_BYTES = 5 * 1024 * 1024;
  const SMALL = 560;
  const SETUP = {
    missing: ['這台電腦還沒裝 Claude Code。', '在終端機執行 <code>npm install -g @anthropic-ai/claude-code</code> 裝好，再執行 <code>claude auth login</code> 用你的訂閱登入，然後重新整理這一頁。'],
    login: ['Claude Code 還沒登入。', '在終端機執行 <code>claude auth login</code>，登入後重新整理這一頁。'],
  };
  const HTML = '<div class="frame">'
    // The frame's line and its light while the tile works (style.css), cut where the header stands (public/framecut.js).
    + '<div class="cut" aria-hidden="true"><div class="edge"></div><div class="glow"></div></div>'
    + '<header class="th"><span class="where"><b class="kind"></b><span class="wn"></span></span><span class="st"></span><span class="mdl" title="這一格用的模型。打 /model 換"></span><span class="pm" role="button" tabindex="0" data-tip="pm"></span><span class="turns" tabindex="0" data-tip="turns"></span><span class="bag" tabindex="0" data-tip="bag"></span></header>'
    + '<div class="scroll" tabindex="-1"><div class="col"><div class="hello"></div><div class="thread"></div><div class="dobar" hidden></div><div class="trybar" hidden><button type="button" class="ac-key trygo">還沒做的，挑幾件去做 <b>Alt+Shift+J</b></button></div></div><div class="room"></div>'
    // The end out of sight, said at the bottom of the view (public/follow.js); it takes no room itself.
    + '<div class="tailbox"><button type="button" class="tail" hidden></button></div></div>'
    // The working line: out of the thread, so however far it is scrolled the line stays above the input.
    + '<div class="pulse" role="status" hidden><div class="col"><i class="pd"></i><span class="pw"></span><span class="secs"></span><span class="pk">Esc 停</span></div></div>'
    // What is out in copies of the project (public/picks.js): here until it is taken, however far its card has scrolled.
    + '<div class="outbar" hidden><div class="col"></div></div>'
    // Sentences waiting their turn (public/answer.js): here, not in the thread, until their turn begins.
    // A piece of work handed over (public/jobbar.js): what it is for, what Claude picked by itself, 收下.
    + '<div class="jobbar" hidden><div class="col"></div></div>'
    + '<div class="qwait" hidden><div class="col"></div></div>'
    + '<div class="box"><div class="col">'
    + '<div class="quote" hidden><span class="qt"></span><button class="qd" type="button" title="Esc">不引用</button></div>'
    + '<div class="carry" hidden><span class="ct"></span><button class="cd" type="button" title="Esc">不帶了</button></div>'
    + '<div class="pics" hidden></div>'
    + '<div class="line"><span class="prompt">&gt;</span><textarea rows="1" aria-label="訊息" placeholder="說點什麼"></textarea></div>'
    + '</div></div></div>'
    + '<div class="label"><i class="dot"></i><span class="nm"></span><span class="jb"></span><span class="pl"></span><button type="button" class="ub" title="這個回覆還沒讀。點一下標為已讀（Alt+A）">未讀</button></div>';

  const mark = (n) => `[圖${n}]`;
  // The empty line of a tile that works in a project: the second key, which no button names until something is done.
  const WORK_LINE = '說點什麼　　Ctrl+Enter 另外在副本裡做';
  const SENT_PICS = 5;
  // What a long line leaves of the thread above it, in px.
  const THREAD_LEFT = 56;

  /** The first minute: what this is in a sentence, and a few things to try that tick off as they are done. */
  function welcomeHtml(welcome, hasModels) {
    const steps = stepsFor(hasModels).map((step) => `<li class="${welcome.done[step.id] ? 'done' : ''}"><span class="tick">${welcome.done[step.id] ? '[x]' : '[ ]'}</span>`
      + `<span class="td">${escapeHtml(step.does)}</span><kbd>${escapeHtml(step.keys)}</kbd></li>`).join('');
    return root.FlaudeMark.html()
      + '<p class="lead">跟 Claude 說話、叫它做事。你只要按 Enter，它做完一步會自己接下一步。</p>'
      + `<p class="dim">試試這幾件事，做過的會打勾：</p><ul class="todo">${steps}</ul>`
      + '<p class="dim">先在聊天裡想清楚（輕、便宜），有結論再按 <kbd>Alt+G</kbd> 帶去專案裡動手；做到一半想討論方向，也是 <kbd>Alt+G</kbd> 帶去旁邊聊。</p>'
      + '<p class="dim">都做過就不再出現。右上角的 <kbd>?</kbd> 隨時能再看說明。<button type="button" class="wx">不用了，收起來</button></p>';
  }

  /** An empty tile says what kind it is, in one line. */
  function helloHtml(summary, setup, welcome, hasModels) {
    const trouble = SETUP[setup];
    if (trouble) return `<p class="lead">${trouble[0]}</p><p>${trouble[1]}</p>`;
    if (summary && !summary.chat) {
      return `<p>做事：在 <b>${escapeHtml(baseName(summary.cwd))}</b> 這個資料夾裡動手，帶著你的規則和工具。說要做什麼就開始。</p>`
        + '<p class="dim">要討論方向時按 <kbd>Alt+G</kbd>：旁邊開一格聊天（輕、便宜），談完再按一次帶回這一格。</p>';
    }
    if (showing(welcome)) return welcomeHtml(welcome, hasModels);
    return '<p>聊天：輕、便宜，只能讀檔和上網查。有結論再按 <kbd>Alt+G</kbd> 帶去專案裡做事。</p>';
  }

  /**
   * @param {{get:Function, post:Function, onNotice:(message:string)=>void, onFocus:(id:string)=>void, onDid:(step:string)=>void, onDismiss:()=>void}} deps
   */
  function create(doc, id, { get, post, onNotice, onFocus, onDid, onDismiss, memory, offers = { names: () => Promise.resolve(null), carry: () => {}, fresh: () => {}, hand: () => Promise.resolve(), open: () => {} },
    delivery = { can: () => false, send: () => {} }, onCarries = () => {} }) {
    const el = doc.createElement('section');
    el.className = 'tile';
    el.dataset.id = id;
    el.innerHTML = HTML;
    root.FlaudeFrameCut.attach(el.querySelector('.frame'), el.querySelector('.label'));
    const q = (selector) => el.querySelector(selector);
    const input = q('textarea');
    const scroller = q('.scroll');
    const list = createList(q('.thread'), { askState: (ask) => work.stateFor(ask), scroller, onMore: () => drawFolds(true) });
    // A finished turn's tool lines fold into one line (public/fold.js).
    const folds = root.FlaudeFold.createFolds(q('.thread'));
    // 複製 · 編輯 · 送去 on a block, 存檔 on the answer card (public/blockedit.js); an edit never reaches the conversation.
    const textOf = (itemId) => (items[itemId] && typeof items[itemId].text === 'string' ? items[itemId].text : '');
    const answers = root.FlaudeBlockEdit.create(q('.thread'), {
      textOf,
      // The blocks as drawn; an answer not drawn yet (above what is shown) is split here.
      blocksOf: (itemId) => { const drawnBlocks = list.blocksOf(itemId); return drawnBlocks.length ? drawnBlocks : root.FlaudeMd.render(textOf(itemId), {}).blocks; },
      quoteHtml: (text) => { const box = doc.createElement('div'); box.innerHTML = root.FlaudeMd.render(text, {}).html; const quote = box.querySelector('blockquote'); return quote ? quote.innerHTML : ''; },
      canSend: () => delivery.can(),
      onSend: (text, card) => delivery.send({ text, tile: id, card }),
      setEdit: (msg, i, text) => post('/api/blockedit', { id, msg, i, text }),
      onSave: (msg) => saveAnswer(msg),
      onError: onNotice,
    });

    // 交給 cards (public/handcard.js): a job for another project, one press away.
    const hands = root.FlaudeHandCard.create(q('.thread'), { textAt: answers.textAt, names: offers.names,
      onGo: (card) => offers.hand({ id, ...card }), onOpen: (other) => offers.open(other) });
    const decorate = () => { answers.decorate(); hands.draw(); drawWaiting(); drawDoAll(); };

    /**
     * One sentence, then what answered it: a sentence waiting its turn goes above the line, and comes into the thread
     * where its turn begins, after the last thing the turn before did (heardAfter, lib/conversation.js).
     */
    function placeSentences() {
      const thread = q('.thread');
      const strip = q('.qwait .col');
      const nodeOf = (key) => el.querySelector(`.msg[data-id="${CSS.escape(key)}"]`);
      let held = 0;
      order.forEach((key) => {
        const item = items[key];
        const node = item && item.kind === 'user' ? nodeOf(key) : null;
        if (!node) return;
        if (root.FlaudeAnswer.waiting(item)) { held += 1; if (node.parentElement !== strip) strip.appendChild(node); return; }
        const anchor = item.heardAfter ? thread.querySelector(`:scope > [data-id="${CSS.escape(item.heardAfter)}"]`) : null;
        // A date may stand between them (public/stamp.js).
        const next = anchor ? anchor.nextElementSibling : null;
        const beside = next && next.dataset.id === `day-${key}` ? next.nextElementSibling : next;
        if (anchor) { if (beside !== node) anchor.after(node); } else if (node.parentElement !== thread) thread.appendChild(node);
      });
      list.placeDays();
      q('.qwait').hidden = held === 0;
    }

    /** A sentence waiting its turn says so, with where else it can go: done now in a copy, or not at all. */
    function drawWaiting() {
      const canMove = Boolean(summary) && !summary.chat;
      el.querySelectorAll('.thread > .msg.user, .qwait .msg.user').forEach((bubble) => {
        const was = bubble.querySelector(':scope > .qmv');
        const wanted = bubble.parentElement === q('.qwait .col');
        if (!wanted) { if (was) was.remove(); return; }
        if (was) return;
        const bar = doc.createElement('span');
        bar.className = 'qmv';
        // Flaude's own 繼續 (lib/onward.js): it goes by itself in a moment; × keeps it from going.
        const own = bubble.classList.contains('auto');
        const item = items[bubble.dataset.id];
        const at = item && Number(item.at) > 0 ? Number(item.at) : Date.now();
        bar.innerHTML = own ? `<span class="dim qleft" data-at="${at}"></span><button type="button" class="qx" title="不要自動接續，停在這裡（Esc 也可以）">×</button>`
          : `<span class="dim">排隊中</span>${canMove ? '<button type="button" class="qgo" title="不等了：帶著這場說過的話，在專案的一份副本裡現在就做">改去副本做</button>' : ''}<button type="button" class="qx" title="不說這句了">×</button>`;
        bubble.appendChild(bar);
      });
      countDown();
    }

    /** The seconds left before Flaude's own 繼續 goes, counted down while one waits. */
    let counting = null;
    function countDown() {
      const left = () => el.querySelectorAll('.qwait .qleft');
      const tick = () => {
        const shown = left();
        if (shown.length === 0 || !el.isConnected) { clearInterval(counting); counting = null; return; }
        shown.forEach((span) => {
          const secs = Math.max(0, Math.ceil((Number(span.dataset.at) - Date.now()) / 1000));
          span.textContent = secs > 0 ? `它說要接著做，${secs} 秒後自動送出` : '送出中…';
        });
      };
      tick();
      if (!counting && left().length) counting = setInterval(tick, 250);
    }

    /** 都做: under an answer that waits on yeses, one press says yes to them all in one sentence (public/nod.js). */
    function drawDoAll() {
      const last = order.length ? items[order[order.length - 1]] : null;
      const still = Boolean(summary) && summary.mode === 'idle' && !sending;
      const yeses = still && last && last.kind === 'text' && root.FlaudeNod ? root.FlaudeNod.yesesOf(last.text) : [];
      const bar = q('.dobar');
      bar.hidden = yeses.length === 0;
      // In a work tile the yes hands the work over whole (lib/job.js): it goes on to the end by itself.
      const words = handsOver() ? `${yeses.length > 1 ? `都做（${yeses.length} 件）` : '好'}，交給它做完` : yeses.length > 1 ? `都做（${yeses.length} 件）` : '好，照做';
      const html = yeses.length ? `<button type="button" class="ac-key dogo" title="${escapeHtml(yeses.map((one, i) => `${i + 1}. ${one.quote}`).join('\n'))}">${words}</button>` : '';
      if (bar.dataset.html !== html) { bar.innerHTML = html; bar.dataset.html = html; }
    }

    /** A yes here starts a piece of work handed over: a work tile with none going on. */
    const handsOver = () => Boolean(summary) && !summary.chat && !summary.job;

    async function doAll() {
      const last = order.length ? items[order[order.length - 1]] : null;
      const saying = last && last.kind === 'text' ? root.FlaudeNod.doAllOf(last.text) : null;
      if (!saying || sending) return;
      if (input.value.trim() || pics.length || carrying) { onNotice('輸入框那邊還有東西沒送：先送出或清掉，再按'); input.focus(); return; }
      sending = true;
      decorate();
      try {
        const said = { text: saying.text, ...(saying.quote ? { quote: saying.quote } : {}) };
        // Handed over (lib/job.js): the work goes on in a tile beside this one, and this one stays to talk in.
        if (handsOver()) await post('/api/handover', { id, ...said }); else await post('/api/send', { conv: id, ...said });
        onNotice(handsOver() ? '已交辦到旁邊那格，這一格可以接著聊' : '');
        onDid('nod');
      } catch (err) { onNotice(err.message); }
      sending = false;
      decorate();
    }

    /** 改去副本做 or × on a sentence waiting its turn. */
    async function moveWaiting(button) {
      const bubble = button.closest('.msg.user');
      if (!bubble) return;
      const toCopy = button.classList.contains('qgo');
      if (toCopy) onNotice('正在開副本…');
      try {
        await post(toCopy ? '/api/tries/move' : '/api/tries/unqueue', { id, item: bubble.dataset.id });
        onNotice('');
      } catch (err) { onNotice(err.message); }
    }

    /** 存檔: the answer into a markdown file of its own; a second press says where it is. */
    async function saveAnswer(msg) {
      try {
        const done = await post('/api/saveanswer', { id, msg, typed: true });
        onNotice(done.already ? `已經存過了：${done.path}` : `已存檔 · ${done.name}`, true);
      } catch (err) { onNotice(err.message); }
    }
    let summary = null;
    let setup = 'ok';
    let hasModels = false;
    let welcome = { done: {}, off: true };
    let items = {};
    let order = [];
    let pics = [];
    let quote = null;
    // Whose views (the other models') go to Claude with the next sentence; null when none do.
    let carrying = null;
    let sending = false;
    let dirty = {};
    let frame = 0;
    let busySince = 0;
    // Whether the tile was at work when last drawn; unknown until the first summary, so a page just opened never plays a landing.
    let wasBusy;
    let timer = 0;

    // Where the thread stands while Claude writes: it does not chase the answer (public/follow.js).
    // Thinking: at work, and his sentence is still the last thing in the thread, so nothing is below to go to.
    const thinking = () => order.length > 0 && items[order[order.length - 1]].kind === 'user';
    const follow = root.FlaudeFollow.create(scroller, q('.thread'), { room: q('.room'), pill: q('.tail'), busy: () => Boolean(summary) && summary.mode !== 'idle', thinking });
    const lastUserId = () => { const users = order.filter((key) => items[key].kind === 'user'); return users.length ? users[users.length - 1] : ''; };

    /**
     * The working line, pinned above the input while Claude is at work: the step happening now (the running
     * tool's own short description), the seconds, and Esc to stop (public/working.js). Between sending and the
     * first word (a chat looks things up first) it is what says the sentence was heard.
     */
    function drawPulse() {
      const busy = Boolean(summary) && summary.mode !== 'idle';
      // A sub-agent in the background keeps its time counting after the round itself has ended.
      const ticking = busy || Boolean(summary && summary.tasks > 0);
      if (busy && !busySince) busySince = Date.now();
      if (!busy) busySince = 0;
      if (ticking && !timer) timer = setInterval(drawPulse, 1000);
      if (!ticking && timer) { clearInterval(timer); timer = 0; }
      self.FlaudeAgents.tick(q('.thread'), Date.now());
      const working = root.FlaudeWorking.workingOf(summary, order.map((key) => items[key]));
      q('.pulse').hidden = !working;
      if (!working) return;
      if (q('.pw').textContent !== working.words) q('.pw').textContent = working.words;
      q('.pk').hidden = !working.stop;
      q('.pulse').classList.toggle('asking', !working.stop);
      // From when the turn began (its sentence's id carries the time), so a reload or a second page agrees with the tool line.
      const asked = order.map((key) => items[key]).filter((item) => item.kind === 'user').pop();
      const since = Math.min(busySince, (asked && root.FlaudeLive.madeAt(asked)) || busySince);
      q('.secs').textContent = root.FlaudeLive.elapsedText(Date.now() - since) || '0 秒';
    }

    /** The empty line says what Enter would do when that is not the usual thing. */
    function drawPlaceholder() {
      const lost = lostSentence();
      const words = work.placeholder() || picks.placeholder() || (lost ? (lost.cut ? '上一輪被重新啟動打斷了，按 Enter 把那句再送一次' : '上一句沒送到，按 Enter 再送一次') : summary && summary.hint ? `${summary.hint}　　Tab 帶入` : summary && !summary.chat && doc.activeElement === input ? WORK_LINE : '說點什麼');
      if (input.placeholder !== words) input.placeholder = words;
    }

    function drawChrome() {
      if (!summary) return;
      const busy = summary.mode !== 'idle';
      el.style.setProperty('--h', hueOf(summary.slot).toFixed(1));
      // A work tile says so, filled in its colour, with the project's name: nobody has to wonder which kind a tile is.
      const project = summary.chat ? '' : baseName(summary.cwd);
      q('.kind').textContent = summary.chat ? '' : '做事';
      q('.wn').textContent = summary.chat ? '聊天' : project;
      q('.where').title = summary.chat ? '聊天：輕、便宜，不帶規則和工具，只能讀檔和上網查' : `做事：在 ${summary.cwd} 裡動手`;
      el.classList.toggle('work', !summary.chat);
      const failed = summary.relay === 'failed' ? '接力失敗，留在原本的對話' : '';
      const relaying = summary.mode === 'relay' ? '接力中' : '';
      q('.st').textContent = [failed, relaying, summary.queued ? `排隊 ${summary.queued}` : '', summary.tasks ? `背景 ${summary.tasks}` : ''].filter(Boolean).join(' · ');
      const mode = A.modeOf(summary.permMode);
      q('.pm').textContent = summary.chat ? '' : mode.name;
      q('.pm').dataset.tipText = `權限：${mode.name}，${mode.says}。Shift+Tab 換下一種。`;
      q('.pm').className = `pm${mode.id === 'auto' ? '' : ' on'}`;
      q('.mdl').textContent = summary.chat || !summary.model ? '' : summary.model.replace(/^claude-/, '');
      el.classList.toggle('held', Boolean(summary.outside));
      drawPlaceholder();
      q('.st').className = `st${failed ? ' bad' : ''}`;
      q('.turns').textContent = summary.turns ? `${summary.turns} 回合` : '';
      // The baggage as a small gauge (public/turnline.js); the frame at work, waiting, or landing.
      root.FlaudeTurnLine.drawGauge(q('.bag'), summary);
      drawFrame(busy);
      drawPulse();
      const called = root.FlaudePreview.titleOf(summary);
      q('.nm').textContent = project && called !== project ? `${project} › ${called}` : called;
      q('.nm').title = called !== summary.name ? `${called}\n${summary.name}` : '';
      const badge = root.FlaudePreview.badgeOf(summary);
      q('.jb').textContent = badge.text;
      q('.jb').className = badge.cls ? `jb ${badge.cls}` : 'jb';
      el.classList.toggle('busy', busy);
      el.classList.toggle('unread', summary.unreadAt > 0);
      drawHello();
    }

    /**
     * The frame says the tile is at work (moving in its colour), waiting on the person (steady in the asking
     * colour), or still; when a turn ends it gives one short pulse. A page just opened never plays a landing.
     */
    function drawFrame(busy) {
      const state = root.FlaudeWorking.frameState(summary);
      el.classList.toggle('working', state === 'work');
      el.classList.toggle('asking', state === 'ask');
      if (root.FlaudeTurnLine.phaseOf(wasBusy, busy) === 'land') {
        el.classList.remove('landed');
        void el.offsetWidth;
        el.classList.add('landed');
      }
      if (busy) el.classList.remove('landed');
      wasBusy = busy;
    }

    function drawHello() {
      const empty = order.length === 0;
      q('.hello').hidden = !empty;
      const html = empty ? helloHtml(summary, setup, welcome, hasModels) : '';
      if (q('.hello').dataset.html !== html) { q('.hello').innerHTML = html; q('.hello').dataset.html = html; }
    }

    /** Folds what is finished; the row being read stays where it is (public/follow.js). */
    function drawFolds(force) {
      placeSentences();
      const all = root.FlaudeAnswer.shownOrder(order.map((key) => items[key]));
      folds.apply(all, Boolean(summary) && summary.mode !== 'idle', force);
      // What the turn says last is its answer, drawn as a card (public/answer.js).
      root.FlaudeAnswer.mark(q('.thread'), root.FlaudeAnswer.answersOf(all));
      decorate();
      follow.settle();
    }

    function drawItem(itemId) {
      list.draw(items[itemId], summary ? summary.era : 0);
      placeSentences();
      decorate();
      follow.settle();
    }

    function flush() {
      frame = 0;
      const ids = Object.keys(dirty);
      dirty = {};
      ids.forEach(drawItem);
      drawFolds();
    }

    function setSummary(next) {
      const eraChanged = summary && next.era !== summary.era;
      summary = next;
      if (eraChanged) list.setEra(next.era);
      answers.fromServer(next.blockEdits, next.saved);
      hands.fromServer(next.handed);
      drawChrome();
      drawOffer();
      drawLine();
      drawFolds();
      jobs.draw();
    }

    /** The chat's latest answer, when it offers to take the work to a project and nothing has followed it. */
    const offerNow = () => root.FlaudeOffer.liveOffer(order.map((key) => items[key]), summary);

    // Only the live button can be pressed; a name not among this machine's projects reads as the plain 帶去做事.
    function drawOffer() {
      picks.draw();
      const live = offerNow();
      const thread = q('.thread');
      root.FlaudeOffer.markOffers(thread, live ? live.id : '', null);
      root.FlaudeOffer.markReports(thread);
      if (live && live.name) offers.names().then((known) => root.FlaudeOffer.markOffers(thread, live.id, known), () => {});
      markCarried(thread);
    }

    /**
     * 帶去做事 once pressed: its button says ✓ 已帶到 <project> → and opens the work conversation, in place of the
     * line 已帶到 under it (hidden by prose.css when it names where it went).
     */
    function markCarried(thread) {
      order.forEach((key, i) => {
        const line = items[key];
        if (line.kind !== 'line' || !line.to) return;
        const from = order.slice(0, i).reverse().map((one) => items[one]).find((one) => one.kind === 'text' || one.kind === 'user');
        if (!from || from.kind !== 'text') return;
        const button = thread.querySelector(`[data-id="${CSS.escape(from.id)}"] .offer:not(.rep):not(.new)`);
        if (!button) return;
        const name = (/^已帶到 (.+) 做事$/.exec(line.text) || [])[1] || '';
        const words = `✓ 已帶到 ${name} →`;
        button.classList.add('done');
        button.classList.remove('live');
        button.disabled = false;
        button.dataset.to = line.to;
        button.title = '打開那一場做事的對話';
        const label = button.querySelector('.ow');
        if (label && label.textContent !== words) label.textContent = words;
      });
    }

    function setItems(all) {
      items = Object.fromEntries(all.map((item) => [item.id, item]));
      order = all.map((item) => item.id);
      // The thread is drawn anew: what waited above the line is drawn anew with it, not twice.
      q('.qwait .col').textContent = '';
      list.drawAll(all, summary ? summary.era : 0);
      drawFolds(true);
      drawOffer();
      drawHello();
      drawPlaceholder();
      follow.settle();
    }

    function onItem(item) {
      if (!items[item.id]) order = order.concat(item.id);
      items = { ...items, [item.id]: item };
      drawItem(item.id);
      drawFolds();
      drawOffer();
      drawPulse();
      if (['ask', 'user', 'act'].includes(item.kind)) drawPlaceholder();
      if (order.length === 1) drawHello();
    }

    function onDelta(itemId, text) {
      const item = items[itemId];
      if (!item) return;
      items = { ...items, [itemId]: { ...item, text: item.text + text } };
      dirty = { ...dirty, [itemId]: true };
      if (!frame) frame = requestAnimationFrame(flush);
    }

    /**
     * The line grows with what is typed and the thread gives way, so all of it is in sight: only a text taller than
     * the tile scrolls, and the line never reaches past the tile. Measuring must not move what either is scrolled to.
     */
    function fit() {
      const at = { line: input.scrollTop, thread: scroller.scrollTop };
      input.style.height = 'auto';
      const room = scroller.clientHeight + input.clientHeight;
      input.style.height = `${Math.min(input.scrollHeight, Math.max(input.clientHeight, room - Math.min(THREAD_LEFT, room * 0.15)))}px`;
      input.scrollTop = at.line;
      scroller.scrollTop = at.thread;
    }

    /** Something above the line came or went (a quote, pictures), or the tile changed size: a line with text in it is measured again. */
    const refit = () => { if (input.value) fit(); };

    /** @param {null|{text:string, source:string}} next the passage being asked about, selected in this thread or in a side column (public/askabout.js) */
    function setQuote(next, quiet = false) {
      quote = next;
      q('.quote').hidden = !quote;
      q('.qt').textContent = quote ? (quote.source ? `${quote.source}：` : '') + (root.FlaudePreview ? root.FlaudePreview.plain(quote.text) : quote.text) : '';
      refit();
      if (quote && !quiet) input.focus();
    }

    /**
     * Alt+C: what the other models said beside this tile goes with the next sentence; Enter sends, even with nothing typed.
     * @param {Array<{name:string, forId:string}>|null} chosen the views on the page when the key was pressed: those and no others
     */
    function setCarry(chosen) {
      carrying = chosen && chosen.length ? chosen.slice() : null;
      q('.carry').hidden = !carrying;
      q('.ct').textContent = carrying ? `帶 ${carrying.map((one) => one.name).join('、')} 的看法給 Claude　Enter 送出，也可以先加一句` : '';
      refit();
      if (carrying) input.focus();
    }

    function drawPics() {
      const holder = q('.pics');
      holder.hidden = pics.length === 0;
      holder.textContent = '';
      pics.forEach((pic) => {
        const chip = doc.createElement('span');
        chip.className = 'pic';
        const img = doc.createElement('img');
        // A picture still being fetched back (a pasted copy) has its name before its face.
        if (pic.url) img.src = pic.url;
        img.alt = '';
        const name = doc.createElement('b');
        name.textContent = `圖${pic.n}`;
        chip.append(img, name);
        holder.appendChild(chip);
      });
      refit();
    }

    function setPics(next) {
      pics.filter((pic) => !next.includes(pic)).forEach((pic) => URL.revokeObjectURL(pic.url));
      pics = next;
      drawPics();
    }

    function insertAtCaret(text) {
      const from = input.selectionStart;
      input.value = input.value.slice(0, from) + text + input.value.slice(input.selectionEnd);
      input.selectionStart = from + text.length;
      input.selectionEnd = from + text.length;
      fit();
    }

    /** A pasted picture stands in the line as [圖1]; taking the mark out of the line takes the picture out. */
    function addPic(file) {
      if (!PIC_TYPES.includes(file.type)) { onNotice('只收 png、jpg、gif、webp 的圖'); return; }
      if (file.size > MAX_PIC_BYTES) { onNotice('圖片太大（一張最多 5 MB）'); return; }
      if (pics.length >= MAX_PICS) { onNotice(`一句最多 ${MAX_PICS} 張圖`); return; }
      const n = pics.reduce((most, pic) => Math.max(most, pic.n), 0) + 1;
      insertAtCaret(mark(n));
      pics = pics.concat({ n, type: file.type, data: '', url: URL.createObjectURL(file) });
      drawPics();
      const reader = new FileReader();
      reader.onload = () => {
        const data = String(reader.result).split(',')[1] || '';
        pics = pics.map((pic) => (pic.n === n ? { ...pic, data } : pic));
        // Set aside while an older sentence is looked at: it is filled in there too.
        if (draftPics) draftPics = draftPics.map((pic) => (pic.n === n && pic.type === file.type && !pic.data ? { ...pic, data } : pic));
      };
      reader.readAsDataURL(file);
      onNotice('');
    }

    /** A picture of a sentence copied in another tile, fetched back from where the page shows it, as [圖n]. */
    async function fetchPic(n, id) {
      // Only this paste's own place: its mark may be gone and the number taken by another picture meanwhile.
      const mine = (pic) => pic.n === n && pic.from === id && !pic.data;
      const drop = () => { pics = pics.filter((pic) => !mine(pic)); drawPics(); };
      try {
        const res = await fetch(root.FlaudePicClip.addressOf(id));
        const blob = res.ok ? await res.blob() : null;
        if (!blob || !PIC_TYPES.includes(blob.type) || blob.size > MAX_PIC_BYTES) throw new Error('gone');
        const data = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
          reader.onerror = reject;
          reader.readAsDataURL(blob);
        });
        // Set aside while an older sentence is looked at (↑): it is filled in there too.
        if (draftPics) draftPics = draftPics.map((pic) => (mine(pic) ? { ...pic, type: blob.type, data } : pic));
        // Its mark may have been taken out of the line meanwhile: then the picture is not wanted.
        if (!pics.some(mine)) return;
        pics = pics.map((pic) => (mine(pic) ? { ...pic, type: blob.type, data, url: URL.createObjectURL(blob) } : pic));
        drawPics();
      } catch {
        if (draftPics) draftPics = draftPics.filter((pic) => !mine(pic));
        if (!pics.some(mine)) return;
        drop();
        onNotice(`圖${n} 拿不回來了（Flaude 重開過，圖已經不在），只剩 [圖${n}] 這幾個字`);
      }
    }

    /** Words copied from a sentence with pictures (public/picclip.js): the pictures come along, numbered after those in the line. */
    function pasteCopied(event) {
      const data = event.clipboardData;
      // What is pasted over goes, and its pictures with it, before the new ones are counted.
      const left = input.value.slice(0, input.selectionStart) + input.value.slice(input.selectionEnd);
      const top = pics.filter((pic) => left.includes(mark(pic.n))).reduce((most, pic) => Math.max(most, pic.n), 0);
      const plan = data ? root.FlaudePicClip.pasteOf(data.getData('text/plain'), data.getData('text/html'), top) : null;
      if (!plan || plan.pics.length === 0) return false;
      event.preventDefault();
      setPics(pics.filter((pic) => left.includes(mark(pic.n))));
      const room = Math.max(0, MAX_PICS - pics.length);
      if (plan.pics.length > room) onNotice(`一句最多 ${MAX_PICS} 張圖，多的只留下字`);
      insertAtCaret(plan.text);
      const taken = plan.pics.slice(0, room);
      pics = pics.concat(taken.map(({ n, id }) => ({ n, type: '', data: '', url: '', from: id })));
      drawPics();
      taken.forEach(({ n, id }) => fetchPic(n, id));
      return true;
    }

    function onPaste(event) {
      const found = Array.from(event.clipboardData ? event.clipboardData.items : [])
        .filter((entry) => entry.kind === 'file' && entry.type.startsWith('image/')).map((entry) => entry.getAsFile()).filter(Boolean);
      if (found.length === 0) { pasteCopied(event); return; }
      event.preventDefault();
      found.forEach(addPic);
    }

    /** The sentence as it is sent: only the pictures whose mark is still in it, numbered again from 1 in the order they stand. */
    function outgoing(typed) {
      const used = pics.filter((pic) => typed.includes(mark(pic.n)))
        .sort((a, b) => typed.indexOf(mark(a.n)) - typed.indexOf(mark(b.n)));
      const held = used.reduce((text, pic, i) => text.split(mark(pic.n)).join(`\u0000${i + 1}\u0000`), typed);
      return { text: held.replace(/\u0000(\d+)\u0000/g, '[圖$1]').trim(), used };
    }

    /** The last sentence, when the server holds it as never arrived or cut off by a restart. */
    function lostSentence() {
      const last = order.slice().reverse().find((key) => items[key].kind === 'user');
      return last && (items[last].unsent || items[last].cut) ? items[last] : null;
    }

    /** Enter on an empty line says such a sentence again: the same bubble. */
    async function sayAgain(item) {
      sending = true;
      try { await post('/api/resend', { conv: id, item: item.id }); onNotice(''); } catch (err) { onNotice(err.message); }
      sending = false;
    }

    // The pictures that went with the last few sentences, so a sentence brought back with the up arrow has them again.
    let sentPics = [];
    const revive = (pic) => {
      const bytes = Uint8Array.from(atob(pic.data), (letter) => letter.charCodeAt(0));
      return { ...pic, url: URL.createObjectURL(new Blob([bytes], { type: pic.type })) };
    };
    // The pictures of what was being typed, set aside while an older sentence stands in the line.
    let draftPics = null;
    const bare = ({ n, type, data }) => ({ n, type, data });
    function onRecalled(text, backAtDraft) {
      drawLine();
      if (backAtDraft) { setPics((draftPics || []).filter((pic) => text.includes(mark(pic.n))).map(revive)); draftPics = null; fit(); return; }
      // A picture still being fetched back keeps where from, so it is filled in while set aside (fetchPic).
      if (draftPics === null) draftPics = pics.map((pic) => ({ ...bare(pic), ...(pic.from ? { from: pic.from } : {}) }));
      setPics(root.FlaudeRecall.picsFor(sentPics, text).filter((pic) => text.includes(mark(pic.n))).map(revive));
      fit();
    }
    const recall = root.FlaudeRecall.attach(input, { memory, line: 'tile', mode: 'plain', onSet: onRecalled });

    /** The line shows whether it holds a `!` command (public/bang.js). */
    const drawLine = () => root.FlaudeBang.markLine(q('.line'), q('.prompt'), root.FlaudeBang.commandMode(input.value, summary));

    /** A `!` line: the person's own command, sent marked as typed (a chat answers it in one line); quote and pictures stay in the line. */
    async function sendCommand(typed) {
      recall.record(typed);
      sending = true;
      follow.sent(lastUserId());
      input.value = '';
      fit();
      drawLine();
      try {
        await post('/api/send', { conv: id, text: typed.trim(), typed: true });
        onNotice('');
      } catch (err) {
        onNotice(err.message);
        if (!input.value) { input.value = typed; fit(); drawLine(); }
      }
      sending = false;
    }

    /** @param {{here?:boolean}} [opts] here: said in this tile, whatever it is doing (a copy could not be made) */
    async function send(opts = {}) {
      const typed = input.value;
      // /memory has no menu in this mode: it opens the sheet of what this tile's Claude carries instead.
      if (/^\/memory\s*$/.test(typed.trim())) { input.value = ''; fit(); drawLine(); onCarries(id); return; }
      if (root.FlaudeBang.sendsAsCommand(typed, summary) && !sending) { sendCommand(typed); return; }
      // Enter on an empty line under an offer to keep a change as an action accepts it (public/actcard.js).
      if (!typed.trim() && !carrying && !sending && pics.length === 0 && !quote && acts.acceptOffer()) return;
      if (!typed.trim() && !carrying && !sending && pics.length === 0 && lostSentence()) { sayAgain(lostSentence()); return; }
      if ((!typed.trim() && !carrying) || sending) return;
      const way = !opts.here && !carrying && root.FlaudeRoute ? root.FlaudeRoute.routeOf({ text: typed, busy: Boolean(summary) && summary.mode !== 'idle',
        chat: !summary || summary.chat, quoted: Boolean(quote), items: order.map((key) => items[key]) }) : 'here';
      // Said while it was still answering: the first-minute list ticks it off once it went, whichever way (public/welcome.js).
      const whileBusy = Boolean(summary) && summary.mode !== 'idle';
      if (way === 'copy') { sendIdea({ withTalk: true, whileBusy }); return; }
      const { text, used } = outgoing(typed);
      if (used.some((pic) => !pic.data)) { onNotice('圖片還在讀，再按一次 Enter'); return; }
      // Remembered before anything is sent: whatever becomes of it, the up arrow has it.
      if (typed.trim()) recall.record(typed);
      sentPics = root.FlaudeRecall.keepPics(sentPics, typed, used.map(bare), SENT_PICS);
      draftPics = null;
      const heldQuote = quote;
      const heldCarry = carrying;
      const body = { conv: id, text, ...(heldCarry ? { carry: heldCarry } : {}), ...(heldQuote ? { quote: heldQuote.text, source: heldQuote.source } : {}),
        ...(used.length ? { images: used.map(({ type, data }) => ({ type, data })) } : {}) };
      // Clear right away so a second Enter cannot send the same sentence twice.
      sending = true;
      follow.sent(lastUserId());
      const heldPics = pics;
      input.value = '';
      pics = [];
      drawPics();
      setQuote(null);
      setCarry(null);
      fit();
      try {
        // A plain sentence that is a kept action with nothing left to ask is done by Flaude itself, with no turn.
        const done = !heldQuote && !heldCarry && used.length === 0 && await acts.beforeSend(typed, () => { sending = false; });
        if (!done) await post('/api/send', body);
        heldPics.forEach((pic) => URL.revokeObjectURL(pic.url));
        onNotice('');
        if (!done) onDid('say');
        if (!done && whileBusy) onDid('more');
      } catch (err) {
        onNotice(err.message);
        // Put back what was typed, unless something new has been typed meanwhile.
        if (!input.value) { input.value = typed; pics = heldPics; drawPics(); setQuote(heldQuote); setCarry(heldCarry); fit(); }
      }
      sending = false;
    }

    // Copies being made for ideas, and whether one of them failed since none was: what went wrong stays to be read.
    let ideas = { n: 0, failed: false };

    /**
     * Ctrl+Enter: the line is done in a copy of the project now (public/picks.js), beside whatever this tile is doing.
     * The line is free at once for the next idea, or for a sentence here: a copy can take seconds to make.
     */
    async function sendIdea({ withTalk = false, whileBusy = false } = {}) {
      const typed = input.value;
      if (!typed.trim()) { picks.take(); return; }
      const { text, used } = outgoing(typed);
      if (used.some((pic) => !pic.data)) { onNotice('圖片還在讀，再按一次 Ctrl+Enter'); return; }
      recall.record(typed);
      sentPics = root.FlaudeRecall.keepPics(sentPics, typed, used.map(bare), SENT_PICS);
      draftPics = null;
      const heldPics = pics;
      const heldQuote = quote;
      input.value = '';
      pics = [];
      drawPics();
      setQuote(null);
      fit();
      drawLine();
      ideas = { n: ideas.n + 1, failed: ideas.n > 0 && ideas.failed };
      if (!ideas.failed) onNotice('正在開副本…');
      try {
        await post('/api/tries/idea', { id, text: heldQuote ? `${text}\n\n說的是這一段：\n${heldQuote.text}` : text, ...(withTalk ? { withTalk: true } : {}),
          ...(used.length ? { images: used.map(({ type, data }) => ({ type, data })) } : {}) });
        heldPics.forEach((pic) => URL.revokeObjectURL(pic.url));
        if (whileBusy) onDid('more');
        ideas = { ...ideas, n: ideas.n - 1 };
        if (ideas.n === 0 && !ideas.failed) onNotice('');
      } catch (err) {
        ideas = { n: ideas.n - 1, failed: true };
        // Put back what was typed, unless something new stands there meanwhile: then ↑ has it.
        const free = !input.value && !quote && pics.length === 0;
        onNotice(free ? err.message : `${err.message}（沒開成的那句，輸入列空著時按 ↑ 叫回）`);
        if (free) { input.value = typed; pics = heldPics; drawPics(); setQuote(heldQuote); fit(); drawLine(); }
        // Enter sent it there and no copy could be made (not a git project, a copy already): it waits its turn here instead.
        // Only when the server said no: a lost answer may mean the copy began all the same, and it must not be done twice.
        if (free && withTalk && !err.offline) { onNotice(`${err.message}：改成在這格排隊`); send({ here: true }); }
      }
    }

    /** Tab on an empty line takes what claude guessed comes next; it stands there to be changed, Enter sends it. */
    function takeHint(event) {
      const plain = event.key === 'Tab' && !event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey && !event.isComposing;
      if (!plain || input.value || !summary || !summary.hint || lostSentence() || work.placeholder() || picks.placeholder()) return false;
      insertAtCaret(summary.hint);
      drawLine();
      return true;
    }

    function onKey(event) {
      if (takeHint(event)) { event.preventDefault(); return; }
      if (root.FlaudePicks.isShip(event)) { event.preventDefault(); picks.ship(); return; }
      const idea = root.FlaudePicks.ideaKey(event);
      if (idea) { event.preventDefault(); if (idea === 'go') sendIdea(); return; }
      if (work.onKey(event) || picks.onKey(event) || acts.onKey(event)) { event.preventDefault(); return; }
      // ↑ ↓ bring back what was typed (public/recall.js); the menus above had the arrows first.
      if (recall.onKey(event)) { event.preventDefault(); return; }
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      // End on an empty line: to the latest, following it (public/follow.js); in a line with text End stays the caret's.
      if (event.key === 'End' && !event.shiftKey && !input.value) { event.preventDefault(); follow.toEnd(); return; }
      if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
        event.preventDefault();
        send();
      }
    }

    /** Esc: first an open quote, then the answer in progress. */
    function escape() {
      if (work.escape()) return;
      if (quote) { setQuote(null); return; }
      if (carrying) { setCarry(null); return; }
      // An answer in progress, or a `!` command of the person's that is still running.
      // Also a 繼續 Flaude is about to say by itself (lib/onward.js): Esc keeps it from going.
      if (summary && (summary.mode === 'chat' || summary.shell || q('.qwait .msg.user.auto'))) post('/api/stop', { id }).catch((err) => onNotice(err.message));
    }

    function onClick(event) {
      if (work.onClick(event)) return;
      if (jobs.onClick(event)) return;
      if (answers.onClick(event)) return;
      if (hands.onClick(event)) return;
      const reportButton = event.target.closest('.offer.rep.live');
      if (reportButton) { offers.report(reportButton.dataset.say); return; }
      if (event.target.closest('.outs')) { doc.dispatchEvent(new KeyboardEvent('keydown', { key: 'j', code: 'KeyJ', altKey: true, bubbles: true, cancelable: true })); return; }
      const carried = event.target.closest('.offer.done');
      if (carried) { if (carried.dataset.to) offers.open(carried.dataset.to); return; }
      if (event.target.closest('.offer.live.new')) { offers.fresh(id); return; }
      if (event.target.closest('.offer.live')) { offers.carry(id); return; }
      const waiting = event.target.closest('.qmv .qgo, .qmv .qx');
      if (waiting) { moveWaiting(waiting); return; }
      // The 交辦卡: 收下 takes the work beside; anywhere else on it goes to that tile.
      const handTake = event.target.closest('.hd-take');
      if (handTake) { post('/api/job', { id: handTake.dataset.to, act: 'take' }).catch((err) => onNotice(err.message)); return; }
      const handed = event.target.closest('.hd[data-to]');
      if (handed && !handed.classList.contains('s-taken') && !handed.classList.contains('s-ended')) { post('/api/open', { id: handed.dataset.to }).catch((err) => onNotice(err.message)); return; }
      if (event.target.closest('.dogo')) { doAll(); return; }
      if (event.target.closest('.ub')) { post('/api/read', { id }).catch((err) => onNotice(err.message)); input.focus(); }
      if (event.target.closest('.qd')) { setQuote(null); input.focus(); }
      if (event.target.closest('.cd')) { setCarry(null); input.focus(); }
      if (event.target.closest('.wx')) { onDismiss(); input.focus(); }
    }

    // A tile out of sight has no height to scroll in: it is put where its mode says when it comes back.
    function setRect(rect) {
      const back = el.hidden && !rect.hidden;
      el.hidden = rect.hidden;
      if (back) requestAnimationFrame(follow.settle);
      el.style.left = `${rect.x}px`;
      el.style.top = `${rect.y}px`;
      el.style.width = `${rect.w}px`;
      el.style.height = `${rect.h}px`;
      el.classList.toggle('small', rect.w < SMALL);
      if (!rect.hidden) refit();
      // A column slid off the screen keeps its place in the row; it is only out of sight and out of reach.
      el.classList.toggle('off', Boolean(rect.off));
      el.classList.toggle('part', Boolean(rect.part));
      // Back in the page, every rise, tick and landing in it would play again (public/still.js): it stands as it was left.
      if (back) root.FlaudeStill.settle(el);
    }

    input.addEventListener('keydown', onKey);
    // Ctrl+Enter's line shows only while the line is the one typed in.
    input.addEventListener('focus', () => drawPlaceholder());
    input.addEventListener('blur', () => drawPlaceholder());
    const work = root.FlaudeTileWork.create(doc, { box: q('.box .col'), input, id, get, post, onNotice, fit, plain: () => pics.length === 0 && !quote,
      summary: () => summary, items: () => order.map((key) => items[key]), redraw: (ask) => drawItem(ask.id) });
    const picks = root.FlaudePicks.create({ el, bar: q('.trybar'), out: q('.outbar'), input, id, post, onNotice, summary: () => summary, items: () => order.map((key) => items[key]) });
    const jobs = root.FlaudeJobBar.create({ bar: q('.jobbar'), id, post, onNotice, summary: () => summary });
    const acts = root.FlaudeActCard.create({ el, input, id, post, onNotice, summary: () => summary, items: () => order.map((key) => items[key]) });
    input.addEventListener('input', () => { fit(); drawLine(); setPics(pics.filter((pic) => input.value.includes(mark(pic.n)))); work.onInput(); recall.onInput(); draftPics = null; });
    input.addEventListener('paste', onPaste);
    input.addEventListener('focus', () => onFocus(id));
    el.addEventListener('mousedown', () => onFocus(id));
    el.addEventListener('click', onClick);
    // A picture the server no longer has (it was restarted) leaves its [圖1] in the sentence and nothing else.
    el.addEventListener('error', (event) => { if (event.target.tagName === 'IMG') event.target.hidden = true; }, true);

    return {
      el, id, setSummary, setItems, onItem, onDelta, setQuote, setCarry, carrying: () => carrying, escape, setRect,
      setSetup: (status, models = hasModels) => { setup = status; hasModels = models; drawHello(); },
      setWelcome: (next) => { welcome = next; drawHello(); },
      setPlace: (place) => { q('.pl').textContent = place; },
      setFocused: (on) => el.classList.toggle('focused', on),
      toggleProcess: () => folds.toggleAll(),
      /** Alt+Shift+J: what this conversation has not done yet, to tick. */
      pickLeft: () => picks.list(),
      /** Alt+End: to the latest, following it. */
      latest: () => follow.toEnd(),
      /** The newest answer and its blocks as they are to be used (edited, if they were), for 送去. */
      latestAnswer: () => answers.latest(),
      /** Alt+Shift+S: the newest answer kept as a file. */
      saveLatest: () => { const last = answers.latest(); if (last.card) saveAnswer(last.card); else onNotice('這一格還沒有回答可以存'); },
      outline: (msg, i) => answers.outline(msg, i),
      redecorate: () => decorate(),
      noteSent: (card, text, bad) => answers.noteSent(card, text, bad),
      focus: () => { if (doc.activeElement !== input) input.focus({ preventScroll: true }); },
      summary: () => summary,
      offer: offerNow,
      mayClose: () => true,
      // What stands in the line right now, and putting it back after the page has loaded itself again.
      // Pictures of a draft set aside while an earlier sentence is looked at (↑) are still waiting.
      draft: () => ({ id, text: input.value, quote, pics: pics.length + (draftPics ? draftPics.length : 0) }),
      setDraft: (draft) => { input.value = draft.text; setQuote(draft.quote, true); fit(); drawLine(); },
      remove: () => { setPics([]); work.remove(); jobs.remove(); cancelAnimationFrame(frame); clearInterval(timer); el.remove(); },
    };
  }

  root.FlaudeTile = { create };
})(self);
