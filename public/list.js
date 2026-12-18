/**
 * Alt+U: every conversation as a chat list, set out as the U panel's is. Trays (unread, at work,
 * read, closed), a face that shows its state, and under each name how its answer begins. Beside the
 * list, the chosen one's last exchange; under that the line, where the keyboard is from the start:
 * what is typed is said to the chosen conversation without opening it.
 */
(function (root) {
  const { escapeHtml } = root.FlaudeMd;
  const { createList } = root.FlaudeView;
  const { underline, nextUnread, atWork, inboxLine } = root.FlaudePreview;
  const { rowHtml, headHtml, draftNote } = root.FlaudeListFace;
  const { arrange, resettle, lay, sendState, sendLine, takeLine, lineHint, emptyLine, HOLD_MS, LOST_MS } = root.FlaudeInbox;
  const { hueOf } = root.FlaudePalette;
  const { listActionOf, prefixActionOf, LIST_HINTS, PREFIX_HINT, closedHint, PREFIX_EVERYDAY } = root.FlaudeKeys;
  const looksLikePath = (text) => /^(~|\.{1,2}[\\/]|[a-zA-Z]:[\\/]|[\\/])/.test(text.trim());
  const FIND_HINT = '找一場對話，或貼上資料夾路徑在那裡做事';
  const NAME_HINT = '新的名字，Enter 確定（空的就用回原本的）';
  const REFRESH_MS = 3000;
  const LIVE_MS = 1000;
  const JUST_IN_MS = 4000;
  /** The list waits this long after the last key in the line before it is drawn again. */
  const TYPING_MS = 1500;
  const KEEP = { order: 'flaude.listOrder', side: 'flaude.listSide', drafts: 'flaude.listDrafts' };
  const kept = (key) => { try { return localStorage.getItem(key) || ''; } catch { return ''; } };
  const keep = (key, value) => { try { localStorage.setItem(key, value); } catch { /* used now, not remembered */ } };
  const readDrafts = () => { try { const got = JSON.parse(kept(KEEP.drafts) || '{}'); return got && typeof got === 'object' ? got : {}; } catch { return {}; } };

  /**
   * @param {{get:Function, post:Function, onNotice:(message:string)=>void, onClose:()=>void}} deps
   */
  function create(doc, { get, post, onNotice, onClose, memory, spaceLabel = null }) {
    const $ = (id) => doc.getElementById(id);
    const find = $('find');
    const say = $('say');
    const recall = root.FlaudeRecall.attach(say, { memory, line: 'list', mode: 'ctrl' });
    const peekList = createList($('peek'));
    let all = [];
    // Whether the server has said what there is: until then an empty list is one still being read (inbox.js, emptyLine).
    let read = false;
    let rows = [];
    let chosenId = '';
    let before = '';
    let naming = false;
    let prefix = false;
    let sending = false;
    let armed = '';
    // A conversation in a terminal about to be taken over: asked once (twice when it is at work there) before anything is ended.
    let taking = null;
    let draft = null;
    let peeked = { id: '', items: [] };
    let peekFrame = 0;
    let peekShown = '';
    let timers = [];
    let order = kept(KEEP.order) === 'busy' ? 'busy' : 'unread';
    let side = ['left', 'right'].includes(kept(KEEP.side)) ? kept(KEEP.side) : '';
    let drafts = readDrafts();
    // The order the list was brought up with, held while it is up (inbox.js).
    let settled = null;
    let unsettled = false;
    let withClosed = false;
    let hidden = 0;
    let keyAt = 0;
    // Typing in the line: the list is not drawn again under it, a word being put together by an input method above all.
    let composing = false;
    let typedAt = 0;
    const typing = () => composing || Date.now() - typedAt < TYPING_MS;
    // The last thing said from here, until its conversation is seen at work: { id, text, at, turns }.
    let pending = null;
    let justIn = '';
    let lamp = { id: '', busy: false };
    // Answers read to their end, by conversation: opened again, they open at their end.
    let readThrough = {};

    const isOpen = () => !$('list').hidden;
    const chosen = () => rows.find((row) => row.id === chosenId) || rows[0] || null;
    // The server counts an answer as seen to end only for the conversation chosen here, so it is told whenever that changes.
    let toldId = null;
    function tell() {
      const id = isOpen() && chosenId !== 'draft' && chosenId !== 'new' ? chosenId : '';
      if (id === toldId) return;
      toldId = id;
      post('/api/watch', { id }).catch(() => { toldId = null; });
    }

    function build() {
      const typed = naming ? '' : find.value.trim();
      const needle = typed.toLowerCase();
      const fresh = looksLikePath(typed) ? [{ kind: 'new', id: 'new', cwd: typed }] : [];
      const found = looksLikePath(typed) ? [] : all
        .filter((row) => !needle || row.name.toLowerCase().includes(needle) || String(row.cwd || '').toLowerCase().includes(needle)
          || underline(row).toLowerCase().includes(needle));
      if (!settled) settled = arrange(all, order);
      // A row moves only when its conversation goes to work or stops, and not while the list is being gone through.
      else if (Date.now() - keyAt >= HOLD_MS) settled = resettle(settled, all);
      // An open conversation's tag says its workspace by name when it has one (public/spaces.js label), and only when
      // the tiles lie on more than one workspace (preview.js, tagOf). Set on the trays themselves: they are what is drawn.
      const oneSpace = new Set(all.filter((row) => row.open).map((row) => Number(row.space) || 1)).size <= 1;
      const called = (row) => (row.open ? { ...row, oneSpace, ...(spaceLabel ? { spaceLabel: spaceLabel(Number(row.space) || 1) } : {}) } : row);
      const laid = Object.assign(lay(settled, found, { first: order, withClosed, looking: Boolean(needle), keep: chosenId })
        .map((tray) => ({ ...tray, rows: tray.rows.map(called) })), { hidden: 0 });
      hidden = lay(settled, all, { first: order, withClosed }).hidden;
      rows = fresh.concat(laid.flatMap((tray) => tray.rows), draft ? [draft] : []);
      // The chosen one fell out of what is shown: the next one is chosen, and the line goes with its own conversation.
      if (!rows.some((row) => row.id === chosenId)) {
        stash();
        chosenId = rows.length ? rows[0].id : '';
        if (!naming) say.value = drafts[chosenId] || '';
      }
      return laid;
    }

    const signOf = (items) => (items.length ? `${items[items.length - 1].id}:${String(items[items.length - 1].text || '').length}` : '');

    function drawPeek() {
      peekFrame = 0;
      const row = chosen();
      $('peek-head').innerHTML = headHtml(row, row && justIn === row.id);
      const mine = row && row.kind === 'draft' ? [{ id: 'd', kind: 'line', text: draftNote(row) }] : row && peeked.id === row.id ? peeked.items : [];
      // Nothing new to show: what stands there is left alone, so a selection in it (to ask about, to copy) is not wiped
      // by the list looking again every second.
      const shown = `${row ? row.id : ''}|${JSON.stringify(mine)}`;
      if (shown === peekShown && !peeked.fresh) return;
      peekShown = shown;
      const el = $('peek');
      const near = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
      const was = el.scrollTop;
      peekList.drawAll(mine, 0);
      // An exchange shown only in part has no last words to call its answer (lib/workspace.js, peek).
      root.FlaudeAnswer.mark(el, peeked.cut ? [] : root.FlaudeAnswer.answersOf(mine));
      // What was just said stands at the top; an answer being written is followed down while its end is in view.
      // One read to its end before opens at its end.
      const through = row && mine.length > 0 && readThrough[row.id] === signOf(mine);
      el.scrollTop = peeked.fresh ? (through ? el.scrollHeight : 0) : near && row && atWork(row) ? el.scrollHeight : was;
      if (mine.length > 0) peeked = { ...peeked, fresh: false };
    }

    function draw() {
      const laid = build();
      let n = rows[0] && rows[0].kind === 'new' ? 1 : 0;
      const first = n ? rowHtml(rows[0], 0, rows[0].id === chosenId) : '';
      const parts = laid.map((tray) => `<div class="tray">${escapeHtml(tray.title)} <b>${tray.rows.length}</b></div>`
        + tray.rows.map((row) => { n += 1; return rowHtml(row, n - 1, row.id === chosenId); }).join(''));
      const last = draft ? rowHtml(draft, rows.length - 1, draft.id === chosenId) : '';
      $('rows').innerHTML = rows.length ? first + parts.join('') + last : `<div class="none">${emptyLine(read)}</div>`;
      // A face takes its conversation's colour; set through the style object, which the page's policy allows.
      $('rows').querySelectorAll('.row').forEach((el) => {
        const row = rows[Number(el.dataset.n)];
        if (row && row.kind === 'conv') el.style.setProperty('--h', hueOf(row.slot).toFixed(1));
      });
      const on = $('rows').querySelector('.on');
      // The first row of a tray is shown with the tray's name over it.
      const head = on && on.previousElementSibling;
      if (head && head.classList.contains('tray')) head.scrollIntoView({ block: 'nearest' });
      if (on) on.scrollIntoView({ block: 'nearest' });
      $('list-cap').textContent = read || all.length ? inboxLine(all) : '對話';
      tell();
      noteArrival();
      $('peek-head').innerHTML = headHtml(chosen(), chosen() && justIn === chosen().id);
      drawState();
      $('list-keys').innerHTML = prefix ? `<span>${escapeHtml(PREFIX_HINT(order, { withClosed, hidden }))}</span><span class="dim">${escapeHtml(PREFIX_EVERYDAY.join('　'))}</span>`
        : LIST_HINTS.map(([keys, does]) => `<span><b>${escapeHtml(keys)}</b> ${escapeHtml(does)}</span>`).join('')
          // Closed ones are left out until asked for: the foot says how many, so one closed by accident can be found.
          + (closedHint(hidden, withClosed) ? `<span class="closed">${escapeHtml(closedHint(hidden, withClosed))}</span>` : '');
    }

    /** The chosen one was at work and has stopped: its answer came in while it was looked at. */
    function noteArrival() {
      const row = chosen();
      const busy = Boolean(row) && atWork(row);
      if (row && lamp.id === row.id && lamp.busy && !busy) {
        justIn = row.id;
        setTimeout(() => { if (justIn === row.id) { justIn = ''; if (isOpen()) drawPeek(); } }, JUST_IN_MS);
      }
      lamp = { id: row ? row.id : '', busy };
    }

    /** The request itself has not come back in all this time: it no longer holds the line. */
    const stuck = () => sending && Boolean(pending) && Date.now() - pending.at > LOST_MS;

    /** Over the line: where the last thing said from here stands. */
    function drawState() {
      const row = chosen();
      const target = pending && all.find((one) => one.id === pending.id);
      // Taken up: at work, or already answered.
      if (target && (atWork(target) || target.unreadAt >= pending.at || (target.turns || 0) > pending.turns)) pending = null;
      const state = stuck() ? 'lost' : sending ? 'sending' : sendState(pending, row, Date.now());
      const el = $('say-state');
      const asks = taking && row && taking.id === row.id;
      if (taking && !asks) taking = null;
      el.textContent = asks ? takeLine(taking.force) : row && row.kind !== 'draft' && row.kind !== 'new' ? sendLine(state, row.name) : sending ? sendLine('sending', '') : '';
      el.className = asks ? 'ask' : state;
      const hint = lineHint(row, state);
      if (say.placeholder !== hint) say.placeholder = hint;
    }

    async function loadPeek() {
      const row = chosen();
      if (!row || row.kind === 'new' || row.kind === 'draft') { peeked = { id: row ? row.id : '', items: [], fresh: true }; drawPeek(); return; }
      if (peeked.id !== row.id) { peeked = { id: row.id, items: [], fresh: true }; drawPeek(); }
      try {
        const got = await get(`/api/peek?id=${encodeURIComponent(row.id)}`);
        if (chosenId === row.id) { peeked = { id: row.id, items: got.items, cut: got.cut === true, fresh: peeked.fresh }; drawPeek(); }
      } catch (err) { onNotice(err.message); }
    }

    /** What stands in the line belongs to the conversation it was typed for. */
    function stash() {
      if (!chosenId || naming) return;
      const { [chosenId]: old, ...rest } = drafts;
      drafts = say.value ? { ...rest, [chosenId]: say.value } : rest;
      keep(KEEP.drafts, JSON.stringify(drafts));
    }

    function choose(id) {
      if (id === chosenId) return;
      stash();
      chosenId = id;
      armed = '';
      say.value = drafts[id] || '';
      recall.onInput();
      draw();
      loadPeek();
      tell();
    }

    async function refresh() {
      try {
        all = (await get('/api/list')).rows;
        read = true;
        if (!isOpen()) return;
        // Brought up before the conversations were read: the order is settled now.
        if (unsettled) { unsettled = false; settled = arrange(all, order); }
        draw();
        loadPeek();
      } catch (err) { onNotice(err.message); }
    }

    /** A session in a terminal writes only to its record: while it is the one on show and at work, the record is read every second. */
    function followLive() {
      const row = chosen();
      if (row && (row.kind === 'session' || row.outside) && atWork(row)) loadPeek();
      if (pending || sending) drawState();
    }

    function close() {
      if (!isOpen()) return;
      stash();
      timers.forEach(clearInterval);
      timers = [];
      $('list').hidden = true;
      naming = false;
      prefix = false;
      draft = null;
      tell();
      onClose();
    }

    function open() {
      $('list').hidden = false;
      $('list').dataset.side = side;
      naming = false;
      prefix = false;
      find.value = '';
      find.placeholder = FIND_HINT;
      chosenId = '';
      read = false;
      settled = null;
      unsettled = true;
      withClosed = false;
      keyAt = 0;
      draw();
      say.value = drafts[chosenId] || '';
      say.focus();
      refresh().then(() => { say.value = drafts[chosenId] || say.value; tell(); });
      timers = [setInterval(() => { if (!naming && !sending && !typing()) refresh(); }, REFRESH_MS), setInterval(followLive, LIVE_MS)];
    }

    /** Runs something on the server and shows what went wrong, if anything. @returns {Promise<object|null>} its answer, or null */
    async function run(url, body) {
      try { const done = await post(url, body); onNotice(''); return done; } catch (err) { onNotice(err.message); return null; }
    }

    async function openChosen() {
      const row = chosen();
      if (!row) return;
      const done = row.kind === 'new' ? await run('/api/new', { cwd: row.cwd })
        : row.kind === 'draft' ? await run(row.fork ? '/api/fork' : '/api/new', row.fork ? { id: row.fork } : {})
          : await run('/api/open', { id: row.id });
      if (done) close();
    }

    const inTerminal = (row) => Boolean(row) && row.kind !== 'draft' && row.kind !== 'new' && Boolean(row.live || row.outside);

    /** The terminal's copy is ended and the conversation goes on here; what stands in the line is its next sentence. */
    async function takeOver(row) {
      if (!taking || taking.id !== row.id) { taking = { id: row.id, force: false }; draw(); return; }
      if (taking.sent) return;
      const text = say.value.trim();
      if (text) recall.record(text);
      const force = taking.force;
      taking = { ...taking, sent: true };
      try {
        const done = await post('/api/takeover', { id: row.id, ...(text ? { text } : {}), ...(force ? { force: true } : {}) });
        taking = null;
        onNotice('');
        if (text && say.value.trim() === text) { say.value = ''; stash(); }
        if (chosenId === row.id) chosenId = done.id;
        if (!text) { close(); return; }
      } catch (err) {
        taking = err.busy ? { id: row.id, force: true } : null;
        if (!err.busy) onNotice(err.message);
      }
      await refresh();
    }

    async function sayAgain(row) {
      sending = true;
      pending = { id: row.id, text: '', at: Date.now(), turns: row.turns || 0 };
      draw();
      const sent = await run('/api/resend', { conv: row.id, item: row.lost });
      sending = false;
      if (!sent) pending = null;
      await refresh();
    }

    /** Enter in the line: with words, said to the chosen one where it is; with none, it is opened as a tile. */
    async function sayToChosen() {
      const row = chosen();
      if (inTerminal(row)) { takeOver(row); return; }
      // What the server knows never arrived (or was cut off by a restart) is said again by Enter alone: the same bubble.
      if (row && row.lost && !say.value.trim() && !sending) { sayAgain(row); return; }
      // What was said and likely never arrived is said again by Enter alone.
      const again = !say.value.trim() && pending && row && pending.id === row.id && sendState(pending, row, Date.now()) === 'lost';
      const text = again ? pending.text : say.value.trim();
      if (!row || (sending && !stuck())) return;
      if (!text || row.kind === 'new') { openChosen(); return; }
      recall.record(text);
      say.value = '';
      stash();
      sending = true;
      pending = { id: row.id, text, at: Date.now(), turns: row.turns || 0 };
      draw();
      const sent = row.kind === 'draft' ? await run(row.fork ? '/api/fork' : '/api/start', row.fork ? { id: row.fork, text } : { text })
        : await run('/api/send', { conv: row.id, text });
      sending = false;
      // Another conversation may have been chosen while this was on its way: its line is not written over.
      const still = chosenId === row.id;
      pending = sent ? { ...pending, id: sent.conv || sent.id || row.id } : null;
      if (!sent) {
        if (still) say.value = text;
        else { drafts = { ...drafts, [row.id]: text }; keep(KEEP.drafts, JSON.stringify(drafts)); }
        draw();
        return;
      }
      if (row.kind === 'draft') draft = null;
      // A session said to from here becomes one of Flaude's conversations, under a new id: keep it chosen.
      const made = sent.conv || sent.id;
      // Until the list is read again the new one is not in it: it stands in as at work, so nothing drawn meanwhile loses it.
      if (!all.some((one) => one.id === made)) {
        all = all.concat({ kind: 'conv', id: made, name: row.kind === 'draft' ? row.name : row.name || text, slot: 0, open: false, kept: true, mode: 'chat', unreadAt: 0, at: Date.now(), said: text, reply: '' });
      }
      if (still) {
        chosenId = made;
        peeked = { id: chosenId, items: peeked.items, fresh: true };
      }
      await refresh();
      tell();
    }

    function startNaming() {
      const row = chosen();
      if (!row || row.kind !== 'conv') { onNotice('先打開它或對它說一句，才能改名字'); return; }
      stash();
      naming = true;
      find.value = row.name;
      find.placeholder = NAME_HINT;
      find.focus();
      find.select();
    }

    async function finishNaming(keepIt) {
      const row = chosen();
      const name = find.value;
      naming = false;
      find.value = '';
      find.placeholder = FIND_HINT;
      say.focus();
      if (keepIt && row) await run('/api/rename', { id: row.id, name });
      await refresh();
    }

    /** Alt+N, Alt+B: a row for a conversation that does not exist yet; the line takes the first thing to say to it. */
    function startDraft(from) {
      if (from && (from.kind === 'new' || from.kind === 'draft')) return;
      stash();
      draft = from ? { kind: 'draft', id: 'draft', fork: from.id, from: from.name, name: `${from.name} ⑂` } : { kind: 'draft', id: 'draft', name: '新對話' };
      chosenId = 'draft';
      say.value = '';
      draw();
      loadPeek();
      say.focus();
    }

    async function closeTile(row) {
      if (row.kind !== 'conv' || !(row.open || row.kept)) { onNotice('它已經關著了'); return; }
      if (atWork(row) && armed !== row.id) { armed = row.id; onNotice('還在跑，再按一次 Alt+X 才關'); return; }
      armed = '';
      await run('/api/close', { id: row.id });
    }

    function setSide(next) {
      side = next;
      keep(KEEP.side, side);
      $('list').dataset.side = side;
    }

    async function act(name) {
      const row = chosen();
      if (name === 'fresh') { startDraft(null); return; }
      if (name === 'find') { find.focus(); return; }
      if (['left', 'right', 'middle'].includes(name)) { setSide(name === 'middle' ? '' : name); return; }
      if (name === 'order') { order = order === 'busy' ? 'unread' : 'busy'; keep(KEEP.order, order); settled = arrange(all, order); draw(); return; }
      if (name === 'closed') { withClosed = !withClosed; draw(); return; }
      if (name === 'scroll-up' || name === 'scroll-down') { $('peek').scrollBy({ top: (name === 'scroll-up' ? -1 : 1) * $('peek').clientHeight * 0.6 }); return; }
      if (!row || row.kind === 'new') return;
      if (row.kind === 'draft') { if (name === 'close') { draft = null; draw(); loadPeek(); } return; }
      if (name === 'rename') { startNaming(); return; }
      if (name === 'fork') { startDraft(row); return; }
      if (name === 'read') await run('/api/read', { id: row.id });
      if (name === 'close') await closeTile(row);
      await refresh();
    }

    function step(by) {
      if (rows.length === 0) return;
      const at = Math.max(0, rows.findIndex((row) => row.id === chosenId));
      choose(rows[(at + by + rows.length) % rows.length].id);
    }

    /** Tab: the next answer not yet read. Shift+Tab: back to the one that was chosen before it. */
    function tab(back) {
      const to = back ? before : nextUnread(rows, chosenId);
      if (!to || !rows.some((row) => row.id === to)) { if (!back) onNotice('沒有新回覆'); return; }
      before = chosenId;
      choose(to);
    }

    function onFindKey(event) {
      if (event.key === 'Enter' && !event.isComposing) {
        event.preventDefault();
        if (naming) finishNaming(true); else openChosen();
      } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        if (event.altKey) return;
        event.preventDefault();
        if (!naming) step(event.key === 'ArrowDown' ? 1 : -1);
      } else if (event.key === 'Tab' && !naming) {
        event.preventDefault();
        say.focus();
      }
    }

    function onSayKey(event) {
      // Ctrl+↑ ↓ bring back what was typed here; the plain arrows choose a row.
      if (recall.onKey(event)) { event.preventDefault(); stash(); return; }
      if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
      if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); sayToChosen(); }
      else if (event.key === 'Tab') { event.preventDefault(); tab(event.shiftKey); }
      else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); step(event.key === 'ArrowDown' ? 1 : -1); }
      else if (event.key === '/' && !say.value) { event.preventDefault(); find.focus(); }
    }

    /** @returns {boolean} whether the key was the list's to take */
    function onKey(event) {
      if (!isOpen()) return false;
      keyAt = Date.now();
      if (prefix) {
        if (['Control', 'Shift', 'Alt', 'Meta'].includes(event.key)) return true;
        prefix = false;
        const name = prefixActionOf(event);
        draw();
        if (name) act(name);
        return true;
      }
      if (event.key === 'Escape') {
        if (taking) { taking = null; draw(); }
        else if (naming) finishNaming(false);
        else if (draft) { draft = null; draw(); loadPeek(); }
        else if (doc.activeElement === find) { find.value = ''; say.focus(); draw(); loadPeek(); }
        else close();
        return true;
      }
      if ((event.ctrlKey || event.metaKey) && !event.altKey && event.code === 'KeyK') { prefix = true; draw(); return true; }
      if ((event.ctrlKey || event.metaKey) && !event.altKey && event.code === 'KeyF') { find.focus(); return true; }
      if (event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey && (event.code === 'Enter' || event.code === 'NumpadEnter')) {
        if (inTerminal(chosen())) takeOver(chosen());
        return true;
      }
      const action = listActionOf(event);
      if (action) act(action.name);
      return Boolean(action);
    }

    /** A conversation changed while the list is up: its row follows. */
    function onConv(summary) {
      if (!isOpen() || naming) return;
      const known = all.some((row) => row.id === summary.id);
      all = known ? all.map((row) => (row.id === summary.id ? { ...summary, kind: 'conv' } : row)) : all.concat({ ...summary, kind: 'conv' });
      draw();
    }

    function patchPeek(conv, change) {
      if (!isOpen() || peeked.id !== conv) return;
      peeked = { ...peeked, id: conv, items: change(peeked.items) };
      if (!peekFrame) peekFrame = requestAnimationFrame(drawPeek);
    }

    find.addEventListener('input', () => { if (!naming) { draw(); loadPeek(); } });
    find.addEventListener('keydown', onFindKey);
    say.addEventListener('keydown', onSayKey);
    say.addEventListener('input', () => { typedAt = Date.now(); recall.onInput(); });
    say.addEventListener('compositionstart', () => { composing = true; });
    say.addEventListener('compositionend', () => { composing = false; typedAt = Date.now(); });
    $('rows').addEventListener('click', (event) => {
      const el = event.target.closest('.row');
      if (!el) return;
      const row = rows[Number(el.dataset.n)];
      if (row.id === chosenId) openChosen(); else choose(row.id);
      say.focus();
    });
    $('peek-head').addEventListener('click', (event) => { if (event.target.id === 'mark-read') act('read'); });
    $('peek').addEventListener('scroll', () => {
      const el = $('peek');
      const row = chosen();
      if (!row || peeked.id !== row.id || el.scrollHeight <= el.clientHeight) return;
      if (el.scrollHeight - el.scrollTop - el.clientHeight < 8) readThrough = { ...readThrough, [row.id]: signOf(peeked.items) };
    });
    $('list').addEventListener('mousedown', (event) => { if (event.target === $('list') && !side) close(); });

    // The quote last put into each conversation's line, so the next one replaces it and nothing else.
    let quoted = {};
    /** A passage selected in the answer at the right: it goes into the line as a quote, the caret after it. */
    function quote(text) {
      if (naming) return;
      const row = chosen();
      const put = root.FlaudeAskAbout.intoDraft(say.value, text, row ? quoted[row.id] || '' : '');
      if (row) quoted = { ...quoted, [row.id]: put.block };
      say.value = put.value;
      say.dispatchEvent(new Event('input', { bubbles: true }));
      stash();
      say.focus();
      say.setSelectionRange(say.value.length, say.value.length);
    }

    return {
      quote,
      open, close, isOpen, onKey, onConv, toggle: () => (isOpen() ? close() : open()),
      /** Words for a row's line, from outside the list (a sentence a page that went away was still sending). */
      drafts: () => drafts,
      putDraft: (id, text) => { drafts = { ...drafts, [id]: text }; keep(KEEP.drafts, JSON.stringify(drafts)); },
      onItem: (conv, item) => patchPeek(conv, (items) => (items.some((it) => it.id === item.id)
        ? items.map((it) => (it.id === item.id ? item : it)) : item.kind === 'user' ? [item] : items.concat(item))),
      onDelta: (conv, id, text) => patchPeek(conv, (items) => items.map((it) => (it.id === id ? { ...it, text: it.text + text } : it))),
    };
  }

  root.FlaudeList = { create, looksLikePath };
})(self);
