/**
 * Alt+U: every conversation as a chat list, set out as the U panel's is. Trays (unread, at work,
 * read, closed), a face that shows its state, and under each name how its answer begins. Beside the
 * list, the chosen one's last exchange; under that the line, where the keyboard is from the start:
 * what is typed is said to the chosen conversation without opening it.
 */
(function (root) {
  const { escapeHtml } = root.FlaudeMd;
  const { createList } = root.FlaudeView;
  const { underline, nextUnread, atWork, inboxLine, nameOf, inTerminal: quietInTerminal, pageOf, ago, pressOf } = root.FlaudePreview;
  const { readOrder, peekOf, HOW, TAKE_ALL, totalOf, reportOf } = root.FlaudeCheckFace;
  const { rowHtml, headHtml, draftNote, fillBars } = root.FlaudeListFace;
  const { groupByProject, tidyOf, projectOf, arrange, resettle, lay, sendState, sendLine, takeLine, lineHint, emptyLine, HOLD_MS, LOST_MS } = root.FlaudeInbox;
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
  const KEEP = { side: 'flaude.listSide', drafts: 'flaude.listDrafts', group: 'flaude.listGroup' };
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
    // 全收 played out on a screen of its own (public/harvestscreen.js).
    const harvestScreen = root.FlaudeHarvestScreen.create(doc, { get, post });
    const articleWall = root.FlaudeArticleWall.create(doc, { get });
    const peekList = createList($('peek'));
    let all = [];
    // Whether the server has said what there is: until then an empty list is one still being read (inbox.js, emptyLine).
    let read = false;
    let rows = [];
    let chosenId = '';
    // The row last brought into sight: a redraw for news (a tile at work) leaves the list where the person scrolled it.
    let broughtId = '';
    let before = '';
    let naming = false;
    let prefix = false;
    let sending = false;
    let armed = '';
    // Ctrl+K T pressed once: the conversations it named, and only those, come over on the second press (this list being up).
    let takingAll = null;
    // Which page of the list is up: Flaude's own conversations, or those open in a terminal (Alt+T, or a click on its tab).
    let page = 'flaude';
    // The 專案 page's projects and their checks, as /api/checks last said (lib/checks.js).
    let projectData = null;
    // 巡航 (lib/cruise.js), as the server last said.
    let cruise = null;
    // The Flaude page's conversations one tray a project (public/inbox.js groupByProject), unless Ctrl+K G turned it off.
    let grouped = kept(KEEP.group) !== 'off';
    // Ctrl+K C pressed once: the conversations it named, put away on the second press.
    let tidying = null;
    // A conversation in a terminal about to be taken over: asked once (twice when it is at work there) before anything is ended.
    let taking = null;
    let draft = null;
    let peeked = { id: '', items: [] };
    let peekFrame = 0;
    let peekShown = '';
    let timers = [];
    // One order for the desk and the phone (inbox.js): no switching it.
    const order = 'busy';
    let side = ['left', 'right'].includes(kept(KEEP.side)) ? kept(KEEP.side) : '';
    let drafts = readDrafts();
    // The row whose button was pressed, until the server has answered: a second press does nothing.
    let pressing = '';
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
      if (page === 'projects') { hidden = 0; return buildProjects(needle); }
      const fresh = looksLikePath(typed) ? [{ kind: 'new', id: 'new', cwd: typed }] : [];
      if (page === 'terminal' && !all.some((row) => pageOf(row) === 'terminal')) page = 'flaude';
      const mine = all.filter((row) => pageOf(row) === page);
      const found = looksLikePath(typed) ? [] : mine
        .filter((row) => !needle || row.name.toLowerCase().includes(needle) || nameOf(row).toLowerCase().includes(needle) || String(row.cwd || '').toLowerCase().includes(needle)
          || underline(row).toLowerCase().includes(needle));
      if (!settled) settled = arrange(all, order);
      // A row moves only when its conversation goes to work or stops, and not while the list is being gone through.
      else if (Date.now() - keyAt >= HOLD_MS) settled = resettle(settled, all);
      const flat = lay(settled, found, { first: order, withClosed, looking: Boolean(needle), keep: chosenId });
      // An open conversation's tag says its workspace by name when it has one (public/spaces.js label), and only when
      // the tiles lie on more than one workspace (preview.js, tagOf). Set on the trays themselves: they are what is drawn.
      const oneSpace = new Set(all.filter((row) => row.open).map((row) => Number(row.space) || 1)).size <= 1;
      const called = (row) => (row.open ? { ...row, oneSpace, ...(spaceLabel ? { spaceLabel: spaceLabel(Number(row.space) || 1) } : {}) } : row);
      const laid = (grouped && page === 'flaude' ? groupByProject(flat) : flat).map((tray) => ({ ...tray, rows: tray.rows.map(called) }));
      hidden = lay(settled, mine, { first: order, withClosed }).hidden;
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
      const mine = row && row.report ? [{ id: 'p', kind: 'text', text: reportOf(projectData ? projectData.projects.filter((one) => one.listed || one.queued.length) : [], Date.now(), projectData && projectData.harvest) }]
        : row && row.kind === 'project' ? [{ id: 'p', kind: 'text', text: peekOf(row, projectData && /額度/.test(projectData.hold || '') ? projectData.hold : '') }]
        : row && row.kind === 'draft' ? [{ id: 'd', kind: 'line', text: draftNote(row) }] : row && peeked.id === row.id ? peeked.items : [];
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
      const last = draft && page !== 'projects' ? rowHtml(draft, rows.length - 1, draft.id === chosenId) : '';
      const none = page === 'projects' ? (projectData ? '最近一個月沒有在哪個專案裡做事' : '讀取中…') : emptyLine(read);
      $('rows').innerHTML = rows.length ? first + parts.join('') + last : `<div class="none">${escapeHtml(none)}</div>`;
      fillBars($('rows'));
      // A face takes its conversation's colour; set through the style object, which the page's policy allows.
      $('rows').querySelectorAll('.row').forEach((el) => {
        const row = rows[Number(el.dataset.n)];
        if (row && row.kind === 'conv') el.style.setProperty('--h', hueOf(row.slot).toFixed(1));
      });
      const on = $('rows').querySelector('.on');
      // The first row of a tray is shown with the tray's name over it.
      const head = on && on.previousElementSibling;
      if (on && chosenId !== broughtId) {
        if (head && head.classList.contains('tray')) head.scrollIntoView({ block: 'nearest' });
        on.scrollIntoView({ block: 'nearest' });
      }
      broughtId = on ? chosenId : '';
      drawPages();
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

    /** 全收 in the line above, while it pushes and a while after. */
    const pushLine = (harvest) => (harvest && harvest.items && harvest.items.length && (harvest.watch || harvest.going || Date.now() - harvest.at < 3600000)
      ? `${harvest.watch ? '全收開著 · ' : ''}推好 ${harvest.items.filter((one) => one.state === 'ok').length}/${harvest.items.length}${harvest.going ? ' ↑' : ''}` : '');

    /** Where a project's push in 全收 stands, if it is in one. */
    const pushOf = (cwd) => ((projectData && projectData.harvest && projectData.harvest.items) || []).find((one) => one.cwd.toLowerCase() === cwd.toLowerCase()) || null;

    /** The 專案 page: one row a project, those whose name or folder has what was typed. */
    function buildProjects(needle) {
      // Looked for by name, every project is found; otherwise the pinned, the recent and the checked.
      const shown = (projectData ? projectData.projects : [])
        .filter((one) => (needle ? one.name.toLowerCase().includes(needle) || one.cwd.toLowerCase().includes(needle) : one.listed))
        .map((one) => ({ ...one, kind: 'project', id: `p:${one.cwd}`, ago: ago(one.at, Date.now()), push: pushOf(one.cwd) }));
      // The report of every check, first: what the morning looks at (public/checkface.js reportOf).
      const report = needle ? [] : [{ kind: 'project', report: true, id: 'p:report', name: '總報告', cwd: '', checks: {}, queued: [], at: 0, ago: '' }];
      rows = report.concat(shown);
      if (!rows.some((row) => row.id === chosenId)) {
        stash();
        chosenId = rows.length ? rows[0].id : '';
        if (!naming) say.value = drafts[chosenId] || '';
      }
      return (report.length ? [{ title: '健檢', rows: report }] : []).concat(shown.length ? [{ title: '專案', rows: shown }] : []);
    }

    /** Enter on a project: the checks typed (1 2 3), on it or, with 全部, on every project shown. */
    // 全收: every report done is taken and the projects go up, in one Enter; the bars show each push (lib/harvest.js).
    async function harvestAll() {
      const sent = say.value;
      const done = await run('/api/checks/harvest', { go: true });
      if (!done) return;
      if (say.value === sent) { say.value = ''; stash(); }
      harvestScreen.open();
      await refresh();
    }

    // The 全幹 button: every check on every project shown, as typing 全幹 on the report does.
    async function allIn() {
      const cwds = rows.filter((one) => one.kind === 'project' && !one.report).map((one) => one.cwd);
      if (!cwds.length) { onNotice('清單上沒有專案'); return; }
      const done = await run('/api/checks', { cwds, kinds: readOrder('全幹').kinds });
      if (!done) return;
      onNotice(`排進去 ${done.added} 個健檢${done.queued ? `，還在排隊 ${done.queued} 個` : '，都開始跑了'}`, true);
      await refresh();
    }

    // One kind of check on every project listed, ahead of all that waits: 寫文章, 使用說明.
    async function frontAll(kind, word) {
      const cwds = rows.filter((one) => one.kind === 'project' && !one.report).map((one) => one.cwd);
      if (!cwds.length) { onNotice('清單上沒有專案'); return; }
      const done = await run('/api/checks', { cwds, kinds: [kind], front: true });
      if (!done) return;
      onNotice(`排進去 ${done.added} 個${word}，排在最前面`, true);
      await refresh();
    }

    async function orderChecks(row) {
      if (TAKE_ALL.test(say.value)) { await harvestAll(); return; }
      const { kinds, everyProject } = readOrder(say.value);
      if (!kinds.length) { onNotice(HOW); return; }
      // On the report, an order is for every project: it is no project of its own.
      if (row.report && !everyProject && kinds.length) { onNotice('總報告不是一個專案：打「全幹」，或選一個專案再打號碼'); return; }
      const cwds = everyProject || row.report ? rows.filter((one) => one.kind === 'project' && !one.report).map((one) => one.cwd) : [row.cwd];
      const sent = say.value;
      const done = await run('/api/checks', { cwds, kinds });
      if (!done) return;
      // Cleared only if the line still holds what was sent, for that project: by now it may be another's.
      if (chosenId === row.id && say.value === sent) { say.value = ''; stash(); }
      onNotice(`排進去 ${done.added} 個健檢${done.queued ? `，還在排隊 ${done.queued} 個` : '，都開始跑了'}`, true);
      await refresh();
    }

    async function loadPeek() {
      const row = chosen();
      // Drawn afresh only when another row is chosen: the report read halfway down stays where it is as the list looks again.
      if (!row || row.kind === 'new' || row.kind === 'draft' || row.kind === 'project') { const id = row ? row.id : ''; peeked = { id, items: [], fresh: peeked.id !== id }; drawPeek(); return; }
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
      tidying = null;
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
        if (page === 'projects') projectData = await get('/api/checks');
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
      takingAll = null;
      tidying = null;
      tell();
      onClose();
    }

    function open() {
      $('list').hidden = false;
      broughtId = '';
      takingAll = null;
      tidying = null;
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
      if (row.kind === 'project') { say.focus(); onNotice(HOW); return; }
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
        // It lives in Flaude now: its page comes up with it, so what is typed next still goes to it.
        if (chosenId === row.id) { chosenId = done.id; page = 'flaude'; }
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
      if (row && row.kind === 'project') { orderChecks(row); return; }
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

    /**
     * Ctrl+K T: every conversation open in a terminal and quiet there comes over, each as a tile. Asked once first, as
     * one is: the terminals' copies are ended. One at work there is left alone; it shows under 在跑 until it stops.
     */
    async function takeAll() {
      const named = takingAll;
      takingAll = null;
      // Still open in a terminal and quiet there: one that went to work or was closed since the question is left alone.
      const quiet = all.filter(quietInTerminal).filter((row) => !named || named.includes(row.id));
      if (quiet.length === 0) { onNotice('沒有開在終端機裡、而且停著的對話'); return; }
      if (!named) { takingAll = quiet.map((row) => row.id); onNotice(`${quiet.length} 場開在終端機裡的對話會搬進來，終端機那邊會關掉。再按一次 Ctrl+K T`); return; }
      onNotice(`接管中… 0/${quiet.length}`, true);
      const failed = [];
      for (const [i, row] of quiet.entries()) {
        try { await post('/api/takeover', { id: row.id }); } catch (err) { failed.push(`${nameOf(row)}：${err.message}`); }
        onNotice(`接管中… ${i + 1}/${quiet.length}`, true);
      }
      onNotice(failed.length ? `接過來 ${quiet.length - failed.length} 場；沒接到：${failed.join('、')}` : `${quiet.length} 場都接過來了`, !failed.length);
      await refresh();
    }

    /** The tabs over the list, the terminal's with how many are open there; none while no conversation is open in one. */
    function drawPages() {
      const mine = all.filter((row) => pageOf(row) === page);
      const there = all.filter((row) => pageOf(row) === 'terminal').length;
      const tab = (name, words) => `<button type="button" data-page="${name}" class="pg${page === name ? ' on' : ''}">${escapeHtml(words)}</button>`;
      const tabs = `<span class="pages">${tab('flaude', 'Flaude')}${there ? tab('terminal', `終端機 ${there}`) : ''}${tab('projects', '專案健檢')}</span>`;
      const total = projectData ? totalOf(projectData.projects.filter((one) => one.listed || one.queued.length), Date.now()) : null;
      const checking = !projectData ? '讀取中…' : !total.total ? '打「全幹」：每個專案的健檢全部排下去'
        // Only what matters at a glance: how far, and what waits for the person; the bars say the rest.
        : [`完成 ${total.done}/${total.total}`, total.wait ? `等你 ${total.wait}` : '', pushLine(projectData.harvest), /額度/.test(projectData.hold || '') ? projectData.hold : ''].filter(Boolean).join(' · ');
      const line = page === 'projects' ? `健檢 · ${checking}`
        : read || all.length ? (page === 'terminal' ? `開在終端機裡 ${there} 場 · Enter 接過來一場 · Ctrl+K T 停著的全部接過來` : inboxLine(mine)) : '收件匣';
      // The two words of the page as buttons too.
      const patrolOn = Boolean(projectData && projectData.patrol);
      const burnOn = Boolean(projectData && projectData.burn);
      // The two words of the page as two big buttons; under them the switches and the rest as a row of small ones.
      const acts = page === 'projects' ? '<span class="bigacts"><span class="ba-main"><button type="button" class="bigact" data-act="allin">全幹</button>'
        + '<button type="button" class="bigact go" data-act="harvest">全收</button></span><span class="ba-more">'
        + `<button type="button" class="minact sw${patrolOn ? ' on' : ''}" data-act="patrol" title="每天自動幫每個專案找錯、修好"><i></i>巡邏</button>`
        + `<button type="button" class="minact sw burn${burnOn ? ' on' : ''}" data-act="burn" title="每個健檢用最高思考力道、開一群 agent 查透；同樣的額度做得少但做得深"><i></i>狂燒</button>`
        + '<button type="button" class="minact" data-act="posts" title="每個專案把值得講的改動寫成技術文章，排在最前面">寫文章</button>'
        + '<button type="button" class="minact" data-act="guides" title="每個專案做一份給人看的使用說明，排在最前面">使用說明</button>'
        + '<button type="button" class="minact" data-act="wall" title="寫好的文章一張一張看，點了就打開">文章牆 ↗</button></span></span>'
        : page === 'flaude' ? '<span class="ba-more cruise">'
        + `<button type="button" class="minact sw${cruise && cruise.on ? ' on' : ''}" data-act="cruise" title="停下超過 10 分鐘的格子自動看一次：做完的收掉，還在等你的留著，都列在下面"><i></i>巡航</button>`
        + `<button type="button" class="minact" data-act="cruise-now"${cruise && cruise.running ? ' disabled' : ''} title="現在就把停下來的格子都看一次">${cruise && cruise.running ? '正在巡…' : '現在巡一次'}</button>`
        + '</span>' : '';
      const bar = page === 'projects' && total && total.total ? `<span class="allbar${total.run ? ' going' : ''}"><i data-w="${total.pct}" data-k="all"></i><b>${total.pct}%</b></span>` : '';
      $('inbox').innerHTML = `${tabs}${acts}<span>${escapeHtml(line)}</span>${bar}`;
      fillBars($('inbox'));
    }

    async function setPage(next) {
      // A name being typed belongs to the row chosen now: the page stays until it is done.
      if (next === page || naming) return;
      if (next === 'projects') { try { projectData = await get('/api/checks'); } catch (err) { onNotice(err.message); return; } }
      page = next;
      draw();
      loadPeek();
    }

    /**
     * Ctrl+K C: the chosen row's project put away — what is at work there, asks something, or holds a piece of work
     * stays. Asked once first; an unread one is marked read as it goes, and all of it stays under 已關閉.
     */
    async function tidyProject() {
      const named = tidying;
      tidying = null;
      const row = chosen();
      const can = tidyOf(all, row).filter((one) => !named || named.includes(one.id));
      if (!can.length) { onNotice('這個專案沒有可以收掉的：在跑的、在問你的、還有交辦的都留著'); return; }
      if (!named) {
        tidying = can.map((one) => one.id);
        const unread = can.filter((one) => one.unreadAt > 0).length;
        onNotice(`${projectOf(row)}：${can.length} 場會關掉${unread ? `（其中 ${unread} 場沒讀過，會標成已讀）` : ''}，在跑的、在問你的、交辦都留著。再按一次 Ctrl+K C`);
        return;
      }
      // Looked at again just before: one that went to work, or started asking, since the question is left alone.
      try { all = (await get('/api/list')).rows; } catch (err) { onNotice(err.message); return; }
      const still = tidyOf(all, row).filter((one) => named.includes(one.id));
      let shut = 0;
      for (const one of still) {
        try {
          if (one.unreadAt > 0) await post('/api/read', { id: one.id });
          await post('/api/close', { id: one.id });
          shut += 1;
        } catch (err) { onNotice(err.message); }
      }
      onNotice(`收掉 ${shut} 場，都在「已關閉」裡（Ctrl+K H 看得到）`, true);
      await refresh();
    }

    /** The button on a row of 等你 or 巡航收掉的 (public/preview.js pressOf). A yes does what 好，照做 under the answer does (public/tile.js). */
    async function press(row) {
      const what = pressOf(row);
      if (!what || pressing) return;
      if (what.act === 'open') { if (await run('/api/open', { id: row.id })) close(); return; }
      pressing = row.id;
      const yes = row.cruise && row.cruise.yes;
      const said = yes ? { text: yes.text, ...(yes.quote ? { quote: yes.quote } : {}) } : null;
      const done = what.act === 'take' ? await run('/api/job', { id: row.id, act: 'take' })
        : what.act === 'also' ? await run('/api/send', { conv: row.id, text: `好，就做這個：${row.cruise.ask}` })
          : row.chat || row.job ? await run('/api/send', { conv: row.id, ...said }) : await run('/api/handover', { id: row.id, ...said });
      pressing = '';
      if (done) onNotice(what.act === 'take' ? '收下了' : '交代下去了', true);
      await refresh();
    }

    /** 現在巡一次: the list stays up, and its trays say what came of it. */
    async function cruiseNow() {
      const done = await run('/api/cruise/now', {});
      if (!done) return;
      // The server took the chosen row for one not looked at while it went round: it is told again.
      toldId = null;
      onNotice(done.failed ? '有幾格問不到 Haiku（額度或登入），先留著' : `巡完了：收了 ${done.shut} 格，${done.waits} 件等你`, !done.failed);
      if (isOpen()) await refresh();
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
      // The 專案健檢 page has projects, not conversations: what is done to a conversation is done on its own page.
      const anyPage = ['find', 'left', 'right', 'middle', 'scroll-up', 'scroll-down', 'page', 'takeall', 'pin'];
      if (name === 'pin') {
        if (row && row.kind === 'project' && !row.report && await run('/api/checks/pin', { cwd: row.cwd, on: !row.pinned })) await refresh();
        return;
      }
      if (page === 'projects' && !anyPage.includes(name)) { onNotice('這頁是專案：按 Alt+T 回到對話'); return; }
      if (name === 'fresh') { startDraft(null); return; }
      if (name === 'find') { find.focus(); return; }
      if (['left', 'right', 'middle'].includes(name)) { setSide(name === 'middle' ? '' : name); return; }
      if (name === 'closed') { withClosed = !withClosed; draw(); return; }
      if (name === 'takeall') { await takeAll(); return; }
      if (name === 'group') { grouped = !grouped; keep(KEEP.group, grouped ? 'on' : 'off'); draw(); onNotice(grouped ? '依專案分組：同一個專案的對話排在一起' : '照沒讀、在跑、讀過分組', true); return; }
      if (name === 'tidy') { await tidyProject(); return; }
      if (name === 'page') {
        // Alt+T goes round the pages: the terminal's only while something is open in one.
        const pages = ['flaude'].concat(all.some((one) => pageOf(one) === 'terminal') ? ['terminal'] : [], ['projects']);
        setPage(pages[(pages.indexOf(page) + 1) % pages.length]);
        return;
      }
      if (name === 'scroll-up' || name === 'scroll-down') { $('peek').scrollBy({ top: (name === 'scroll-up' ? -1 : 1) * $('peek').clientHeight * 0.6 }); return; }
      if (!row || row.kind === 'new' || row.kind === 'project') return;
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
      if (!to || !rows.some((row) => row.id === to)) { if (!back) onNotice('沒有在等你的'); return; }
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
      // Alt+P pins only on the 專案健檢 page; anywhere else it is the wallpaper's, as without the list.
      if (action && action.name === 'pin' && page !== 'projects') return false;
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
      if (event.target.closest('[data-do]')) { press(row); say.focus(); return; }
      if (row.id === chosenId) openChosen(); else choose(row.id);
      say.focus();
    });
    $('inbox').addEventListener('click', (event) => {
      const tab = event.target.closest && event.target.closest('[data-page]');
      if (tab) { setPage(tab.dataset.page); say.focus(); }
      const act = event.target.closest && event.target.closest('[data-act]');
      if (act && act.dataset.act === 'allin') allIn();
      if (act && act.dataset.act === 'harvest') harvestAll();
      if (act && act.dataset.act === 'patrol') run('/api/checks/patrol', { on: !(projectData && projectData.patrol) }).then(refresh);
      if (act && act.dataset.act === 'burn') run('/api/checks/burn', { on: !(projectData && projectData.burn) }).then(refresh);
      if (act && act.dataset.act === 'posts') frontAll('post', '寫文章');
      if (act && act.dataset.act === 'guides') frontAll('guide', '使用說明');
      if (act && act.dataset.act === 'cruise') run('/api/cruise', { on: !(cruise && cruise.on) });
      if (act && act.dataset.act === 'cruise-now') cruiseNow();
      if (act && act.dataset.act === 'wall') articleWall.open();
    });

    $('peek-head').addEventListener('click', (event) => {
      if (event.target.id === 'mark-read') act('read');
      const row = chosen();
      if (event.target.id === 'take-job' && row) run('/api/job', { id: row.id, act: 'take' }).then(refresh);
    });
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
      setCruise: (view) => { cruise = view || null; if (isOpen()) drawPages(); },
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
