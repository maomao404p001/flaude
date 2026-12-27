/** Flaude in the browser: listens to the server's event stream and wires the tiles, the list and the keys together. */
(function () {
  const { actionOf } = self.FlaudeKeys;
  const { fleetStep, turnStep } = self.FlaudeInbox;
  const { shouldReload, isBehind, packDrafts, readDrafts, createAway } = self.FlaudeReload;
  const Welcome = self.FlaudeWelcome;
  const WELCOME_KEY = 'flaude.welcome';
  const DRAFTS_KEY = 'flaude.drafts';
  const RELOADED_KEY = 'flaude.reloadedFor';
  const LOOK_MS = 1000;
  const DRAFTS_MS = 1500;
  const FLEET_STILL_MS = 1500;

  async function call(url, options) {
    // Said at once, in words: the server is not there, and what was typed is still in the line.
    const res = await fetch(url, options).catch(() => { throw Object.assign(new Error('連不到 Flaude（它沒在跑）。打的字還在，等它回來再按一次 Enter'), { offline: true }); });
    const data = await res.json().catch(() => ({}));
    // busy: it is at work somewhere else, and asking once more is the second yes. unknown: no such project here.
    // exists: a new project's name is taken, by the folder at `path`.
    if (!res.ok) throw Object.assign(new Error(data.error || '沒有成功'), { busy: data.busy === true, unknown: data.unknown === true, exists: data.exists === true, path: typeof data.path === 'string' ? data.path : '' });
    return data;
  }
  const HELD_KEY = 'flaude.outbox';
  // Where each left-to-right row has been slid to, for this tab.
  const FIRSTS_KEY = 'flaude.firsts';
  const SAYS = /^\/api\/(send|start|fork|takeover)$/;
  // What this page asks for that moves the focus: the server's next word about the workspace is followed here.
  const FOCUSES = /^\/api\/(new|open|move|handoff|fork|takeover|file\/open)$/;
  const local = (key) => { try { return localStorage.getItem(key) || ''; } catch { return ''; } };
  const setLocal = (key, value) => { try { if (value) localStorage.setItem(key, value); else localStorage.removeItem(key); } catch { /* kept in this page only */ } };
  // Sentences on their way are kept in this tab's own storage (public/reload.js): another tab's are not this one's to put back.
  const tabKept = (key) => { try { return sessionStorage.getItem(key) || ''; } catch { return ''; } };
  const setTabKept = (key, value) => { try { if (value) sessionStorage.setItem(key, value); else sessionStorage.removeItem(key); } catch { /* kept in this page only */ } };
  // What this tab had on its way when it was last loaded again; put back once this page has its first picture.
  const leftBehind = self.FlaudeReload.readHeld(tabKept(HELD_KEY));
  let heldCount = 0;
  async function post(url, body) {
    // A `!` command is not held to be said again after a reload: it runs only when typed and sent.
    const says = SAYS.test(url) && typeof body.text === 'string' && body.text.trim() && body.typed !== true;
    heldCount += 1;
    if (FOCUSES.test(url)) tiles.expect();
    const key = `${Date.now().toString(36)}-${heldCount}`;
    if (says) setTabKept(HELD_KEY, self.FlaudeReload.holdSentence(tabKept(HELD_KEY), { key, id: self.FlaudeReload.heldTarget(url, body), text: body.text, at: Date.now() }));
    try {
      // X-Flaude: a header a page elsewhere cannot send without asking first; the phone's port wants it on every write.
      return await call(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Flaude': 'page' }, body: JSON.stringify(body) });
    } finally {
      // Answered, yes or no: from here the server has it on disk, or the line has it back.
      if (says) setTabKept(HELD_KEY, self.FlaudeReload.dropSentence(tabKept(HELD_KEY), key));
    }
  }
  const get = (url) => call(url);

  // 回報這個 beside a red notice opens 回報問題 (public/reportsheet.js) with that notice in it.
  const help = self.FlaudeHelp.create(document, { onReport: (message) => report.open(message) });
  document.getElementById('help-mark').addEventListener('click', () => help.toggle());
  // The first time Flaude is opened in this browser, it says what it does for you (public/help.js), once.
  try {
    if (!localStorage.getItem('flaude.intro')) { localStorage.setItem('flaude.intro', '1'); help.open(); }
  } catch { /* nowhere to remember it: not shown by itself */ }
  // Flaude's own new versions (public/updates.js): the bar's mark, and what is typed told to the server so it never restarts under his hands.
  let updates = null;
  // Movement is on unless switched off in the workspace (Alt+Shift+Y, or M in the type panel).
  let motionOn = true;
  const switchMotion = () => post('/api/motion', { on: !motionOn }).then(() => help.setNotice(`動態：${motionOn ? '開' : '關'}`, true), (err) => help.setNotice(err.message));
  const type = self.FlaudeType.create(document, { onClose: () => tiles.refocus(), onMotion: switchMotion });
  const look = self.FlaudeLook.create(document, { get, post, onNotice: help.setNotice, type });
  const menu = self.FlaudeThemeMenu.create(document, { look, post, escapeHtml: self.FlaudeMd.escapeHtml,
    onClose: (kept) => { tiles.refocus(); if (kept) did('palette'); } });
  self.FlaudeBar.create(document, { get, onNotice: help.setNotice });
  // How much of the subscription is used, as two lines that fill (public/limitbar.js); the other models' rests beside their names.
  // The accounts stand in the same sheet (public/accounts.js).
  const accounts = self.FlaudeAccounts.create(document, { get, post });
  const limitBar = self.FlaudeLimitBar.create(document, { onClose: () => tiles.refocus(), onOpen: accounts.open });
  const report = self.FlaudeReportSheet.create(document, { post, issues: () => about.issues, lastTrouble: () => help.lastTrouble(), onClose: () => tiles.refocus() });
  function showLimits(limits, rests) {
    limitBar.set(limits, rests);
    if (rests) sides.setRests(rests);
  }
  const sides = self.FlaudeSides.create(document);
  // Select text in an answer, then 問 AI (or Alt+Q): it becomes the quote of the line it belongs to.
  self.FlaudeAskAbout.create(document, {
    onAsk(area, text) {
      if (area.kind === 'list') { list.quote(text); return; }
      const tile = area.kind === 'side' ? tiles.focused() : tiles.at(area.el);
      if (tile) tile.setQuote({ text, source: area.kind === 'side' ? area.source : '' });
    },
  });
  // What was typed in each line, for the up arrow (public/recall.js).
  const memory = self.FlaudeRecall.store({ get, post, storage: { getItem: (key) => local(key), setItem: (key, value) => setLocal(key, value) } });
  // The projects' names, for the 帶去做事 button: fetched when a button needs them, kept a minute.
  let named = { at: 0, names: null };
  const projectNames = () => (Date.now() - named.at < 60000 ? Promise.resolve(named.names)
    : get('/api/projects').then((found) => { named = { at: Date.now(), names: found.projects.filter((row) => !row.home).map((row) => row.name.toLowerCase()) }; return named.names; }));
  const offers = { names: projectNames, // The press that reached the button focused its tile first (mousedown), so it is Alt+G there.
    hand: (card) => handCard(card), open: (id) => post('/api/open', { id }).catch((err) => help.setNotice(err.message)),
    carry: () => carry(), fresh: () => carryNew(), report: (say) => report.open('', say) };
  // 送去 from a card's button; the installed things are known once `kit` below has its view.
  const delivery = { can: () => kit.receivers().length > 0, send: (source) => kit.sendFrom(source) };
  const tiles = self.FlaudeTiles.create(document, { get, post, memory, offers, delivery, onCarries: (id) => carries.open(id), kept: { read: () => tabKept(FIRSTS_KEY), write: (text) => setTabKept(FIRSTS_KEY, text) }, onNotice: help.setNotice, onFocus: (id) => sides.setConv(id),
    onDid: (step) => did(step), onDismiss: () => setWelcome(Welcome.dismiss(welcome)) });
  const list = self.FlaudeList.create(document, { get, post, memory, onNotice: help.setNotice, onClose: () => tiles.refocus(), spaceLabel: (n) => tiles.spaceLabel(n) });
  // Alt+X: every project, its git state and size (public/filesheet.js); read-only.
  const fileSheet = self.FlaudeFileSheet.create(document, { get, post, onNotice: help.setNotice, onClose: () => tiles.refocus(), onChat: (row) => chatAbout(row) });
  const background = self.FlaudeBackground.create(document, { get, post, onNotice: help.setNotice, onClose: () => tiles.refocus() });
  const pick = self.FlaudePick.create(document, { get, onNotice: help.setNotice, onClose: () => (day.isOpen() ? document.getElementById('day-say').focus() : tiles.refocus()) });
  const newProject = self.FlaudeNewProject.create(document, { get, post, onNotice: help.setNotice, onClose: () => tiles.refocus() });
  const day = self.FlaudeToday.create(document, { get, post, memory, onNotice: help.setNotice, onClose: () => tiles.refocus(), pick });
  // The bar's time item opens the time card; today's results are Alt+J, and one key away from the card.
  // What is installed: the sheet (Alt+K), the bar's marks, the windows beside Flaude.
  const kit = self.FlaudeKit.create(document, { get, post, onNotice: help.setNotice, onClose: () => tiles.refocus(),
    onView: () => tiles.redecorate(),
    onResult: (source, text, bad) => { const tile = tiles.byId(source.tile); if (tile && source.card) tile.noteSent(source.card, text, bad); help.setNotice(text, !bad); },
    // The block being chosen for 送去, outlined in its thread.
    onBlock: (source, i) => { const tile = tiles.byId(source.tile); if (tile) tile.outline(source.card, i); } });
  updates = self.FlaudeUpdates.create(document, { post, notice: help.setNotice, drafts: () => tiles.drafts(), listDrafts: () => list.drafts(), onClose: () => tiles.refocus() });
  // Alt+V or /memory: what the focused tile's Claude carries; Enter opens a file in a file tile.
  // Alt+Shift+M: the phones paired with this Flaude, and the bar's mark while any is (public/pairsheet.js).
  const pairing = self.FlaudePairSheet.create(document, { get, post, onNotice: help.setNotice, onClose: () => tiles.refocus() });
  const carries = self.FlaudeCarries.create(document, { get, onNotice: help.setNotice, onClose: () => tiles.refocus(),
    openFile: (file) => openFile(file) });
  const time = self.FlaudeTime.create(document, { get, onNotice: help.setNotice, onClose: () => tiles.refocus(), openBoard: () => day.open() });
  document.getElementById('day-lamp').addEventListener('click', () => perform({ name: 'time' }));

  // The first minute's list of things to try: what has been done is remembered in this browser.
  let welcome = Welcome.read((() => { try { return localStorage.getItem(WELCOME_KEY) || ''; } catch { return ''; } })());
  function setWelcome(next) {
    if (next === welcome) return;
    welcome = next;
    try { localStorage.setItem(WELCOME_KEY, JSON.stringify(welcome)); } catch { /* shown now, not remembered */ }
    tiles.setWelcome(welcome);
    document.body.classList.toggle('first-run', Welcome.showing(welcome));
  }
  function did(step) { setWelcome(Welcome.did(welcome, step)); }
  tiles.setWelcome(welcome);
  // An empty desktop on the first run carries the wordmark over its clock.
  document.getElementById('vacant').insertAdjacentHTML('afterbegin', self.FlaudeMark.html());
  document.body.classList.toggle('first-run', Welcome.showing(welcome));
  /** @returns {Promise<boolean>} whether it went through */
  const run = (url, body) => post(url, body).then(() => { help.setNotice(''); return true; }, (err) => { help.setNotice(err.message); return false; });

  function applyWorkspace(workspace) {
    motionOn = workspace.motion !== false;
    document.documentElement.dataset.motion = motionOn ? 'on' : 'off';
    type.showMotion(motionOn);
    sides.setModels(workspace.models || []);
    help.setModels(workspace.models || []);
    tiles.apply(workspace);
  }

  /**
   * A tab opened before the page's files changed would draw new things with old code. The server says
   * which page it serves now; a tab loaded as another one loads itself again, once the person's hands
   * are off it, and what stands in the lines is carried across in this tab's own storage.
   */
  const stampMeta = document.querySelector('meta[name="flaude-stamp"]');
  const loaded = stampMeta ? stampMeta.content : '';
  let current = '';
  let lastKey = 0;
  let composing = false;
  let looking = 0;
  const behindItem = document.getElementById('behind');
  behindItem.addEventListener('click', () => catchUp(true));
  const stored = (key) => { try { return sessionStorage.getItem(key) || ''; } catch { return ''; } };

  /** @param {boolean} [asked] the person asked for the new page (the bar's item, Alt+R): it does not wait for a pause */
  function catchUp(asked = false) {
    const drafts = tiles.drafts();
    const now = { loaded, current, reloadedFor: stored(RELOADED_KEY), composing, sheetOpen: sheetUp(), asked,
      pics: drafts.reduce((sum, draft) => sum + draft.pics, 0), idleMs: Date.now() - lastKey };
    // A page that is behind says so, for as long as it is.
    behindItem.hidden = !isBehind(loaded, current);
    if (asked && now.pics > 0) { help.setNotice('有貼上的圖還沒送出：先送出或拿掉，再更新', true); return; }
    const behind = isBehind(loaded, current) && now.reloadedFor !== current;
    if (behind && !looking) looking = setInterval(catchUp, LOOK_MS);
    if (!behind && looking) { clearInterval(looking); looking = 0; }
    if (!shouldReload(now)) return;
    try {
      sessionStorage.setItem(RELOADED_KEY, current);
      localStorage.setItem(DRAFTS_KEY, packDrafts(drafts));
    } catch { return; } // with nowhere to keep what is typed, the tab stays as it is
    location.reload();
  }

  /** Once, on the first picture of the workspace: what was in the lines before the page loaded itself again. */
  function restoreDrafts(convs) {
    keptDrafts = local(DRAFTS_KEY);
    tiles.setDrafts(readDrafts(keptDrafts));
    // What a page that went away was still sending: back into a line, unless the conversation shows it arrived.
    const saidBy = Object.fromEntries(Object.keys(convs).map((id) => [id, convs[id].said]));
    const back = self.FlaudeReload.putBack(leftBehind, tiles.drafts(), list.drafts(), saidBy);
    tiles.setDrafts(back.tiles);
    Object.keys(back.list).forEach((id) => list.putDraft(id, back.list[id]));
    // Only now, with each of them in a line, are they let go of.
    leftBehind.forEach((one) => setTabKept(HELD_KEY, self.FlaudeReload.dropSentence(tabKept(HELD_KEY), one.key)));
    if (back.count > 0) help.setNotice('重新整理前有一句不確定有沒有送到，已經放回輸入列', true);
    setInterval(keepDrafts, DRAFTS_MS);
    addEventListener('pagehide', keepDrafts);
  }
  /** What stands in the tiles' lines is kept as it is typed, so any reload finds it. */
  let keptDrafts = '';
  function keepDrafts() {
    const packed = packDrafts(tiles.drafts());
    if (packed === keptDrafts) return;
    keptDrafts = packed;
    setLocal(DRAFTS_KEY, packed);
  }
  let restored = false;

  const favicon = self.FlaudeFavicon.create(document);

  /** The bar's lamp says what matters most now: what waits for him, else what is new, else what runs. The tab's title and icon count the first two. */
  function showInbox(counts) {
    const { unread = 0, waiting = 0 } = counts || {};
    const lamp = document.getElementById('inbox-lamp');
    const words = self.FlaudePreview.lampWords(counts || {});
    lamp.hidden = !words;
    lamp.className = `bi can${unread || waiting ? ' unread' : ' busy'}`;
    lamp.textContent = words;
    lamp.title = `${self.FlaudePreview.inboxWords(counts || {})}（Alt+U）`;
    document.title = unread + waiting ? `(${unread + waiting}) Flaude` : 'Flaude';
    favicon.setUnread(unread + waiting);
  }
  // The lamp says how much runs in the background: pressed, it shows all of it.
  document.getElementById('inbox-lamp').addEventListener('click', () => perform({ name: 'background' }));
  // The font and the colours, from the bar at any time: the same as Alt+Y and Alt+T.
  document.getElementById('type-mark').addEventListener('click', () => perform({ name: 'type' }));
  document.getElementById('theme').addEventListener('click', () => perform({ name: 'themes' }));

  /** News of work that ended, on the page's own quiet line. Desktop notices are public/notify.js's, one a tile. */
  function announce(words) {
    if (words) help.setNotice(words, true);
  }
  // A notice names the workspace by its name when it has one.
  const noticeOf = (summary) => notify.onConv({ ...summary, spaceLabel: tiles.spaceLabel(Number(summary.space) || 1) });
  const notify = self.FlaudeNotify.create({
    Notif: self.Notification, win: self, hasFocus: () => document.hasFocus(),
    storage: { get: local, set: setLocal }, setNotice: (words, quiet) => help.setNotice(words, quiet),
    onOpen: (id) => { tiles.expect(); post('/api/open', { id }).catch((err) => help.setNotice(err.message)); },
  });
  let fleet = { most: 0 };
  let since = {};
  let settling = 0;
  function watchFleet(counts) {
    const busy = (counts || {}).busy || 0;
    clearTimeout(settling);
    const take = () => { const out = fleetStep(fleet, busy, list.isOpen()); fleet = out.state; announce(out.say); };
    // A conversation with a sentence queued is idle for an instant between the two: nothing is said until it has stayed still.
    if (busy === 0) settling = setTimeout(take, FLEET_STILL_MS); else take();
  }
  function watchTurn(summary) {
    const tile = document.visibilityState === 'visible' ? tiles.focused() : null;
    const out = turnStep(since, { ...summary, spaceLabel: tiles.spaceLabel(Number(summary.space) || 1) }, Date.now(), tile ? tile.id : '');
    since = out.since;
    announce(out.say);
  }

  // What 巡航 had put away when it last said, by conversation; null until it has.
  let away0 = null;
  /** 巡航 (lib/cruise.js): its switch in the list. A tile that went away by itself is said, once. */
  function showCruise(view) {
    const shut = ((view && view.shut) || []).map((one) => one.id);
    const more = away0 && !list.isOpen() ? shut.filter((id) => !away0.includes(id)).length : 0;
    away0 = shut;
    if (more) announce(`巡航收掉 ${more} 格做完的。Alt+U 看得到，按一下就開回來`);
    list.setCruise(view);
  }

  const handlers = {
    update: (data) => updates.set({ on: true, ...data }),
    snapshot(data) {
      // The page shows itself with everything in its place (style.css, .arriving); first, so a line can take the keyboard.
      document.documentElement.classList.remove('arriving');
      showInbox(data.inbox);
      showLimits(data.limits, data.rests || {});
      day.setBar(data.day);
      watchFleet(data.inbox);
      Object.values(data.convs).forEach(watchTurn);
      Object.values(data.convs).forEach(noticeOf);
      Object.values(data.convs).forEach(tiles.setConv);
      Object.keys(data.items).forEach((conv) => tiles.setItems(conv, data.items[conv]));
      sides.setAll(data.others || {});
      about = data.about || about;
      updates.set(data.update);
      showCruise(data.cruise);
      help.setAbout({ ...about, updating: Boolean(data.update && data.update.on) });
      applyWorkspace(data);
      pairing.onPaired(data.paired);
      // The server has to be told the page is here and looking before it can count an answer as read.
      tiles.tell();
      if (!restored) { restored = true; restoreDrafts(data.convs || {}); }
      current = data.stamp || '';
      catchUp();
    },
    resting(data) { if (data.on) away.resting(); else { away.back(); help.setNotice(''); } },
    stamp(data) { current = data.stamp || ''; catchUp(); },
    workspace: applyWorkspace,
    conv(summary) { tiles.setConv(summary); list.onConv(summary); day.onConv(); watchTurn(summary); noticeOf(summary); },
    day: day.onDay,
    items(data) { tiles.setItems(data.conv, data.items); },
    item(data) { tiles.onItem(data.conv, data.item); list.onItem(data.conv, data.item); },
    delta(data) { tiles.onDelta(data.conv, data.id, data.text); list.onDelta(data.conv, data.id, data.text); },
    other: sides.onColumn,
    limits: (data) => showLimits(data),
    accounts: () => { if (limitBar.isOpen()) accounts.reload(); },
    rests: (data) => { limitBar.setRests(data); sides.setRests(data); },
    inbox(counts) { showInbox(counts); watchFleet(counts); },
    html(job) { frames.run(job); },
    installed: (view) => kit.setView(view),
    file: (change) => tiles.onFile(change),
    site: (change) => tiles.onSite(change),
    paired: (data) => pairing.onPaired(data.count),
    cruise: showCruise,
  };
  // The Html tool's frames, and the renders Claude is waiting on (public/htmlframe.js).
  const frames = self.FlaudeHtml.create(document, { post,
    widthOf: (conv) => { const thread = document.querySelector(`.tile[data-id="${conv}"] .thread`); return thread ? thread.clientWidth : 0; } });

  /** A file in a tile beside the focused one (public/filetile.js); the server says where it went. */
  const openFile = (path) => post('/api/file/open', { path }).then(() => help.setNotice(''), (err) => help.setNotice(err.message));

  // A file a model pointed at, or the file a diff is of: a click opens it in a file tile.
  document.addEventListener('click', (event) => {
    const FILE = '.fl, .df[data-path]';
    // A name redrawn between the press and the release (a card's note, just after 存檔) is a new element: the click
    // then lands on what holds both, so the name is looked for under the pointer as well.
    const under = () => { const at = document.elementFromPoint(event.clientX, event.clientY); return at && at.closest ? at.closest(FILE) : null; };
    const file = (event.target.closest ? event.target.closest(FILE) : null) || (event.detail ? under() : null);
    if (!file) return;
    // On a tool line the name sits in its fold's summary: opening the file does not also open the fold.
    event.preventDefault();
    if (file.dataset.path) openFile(file.dataset.path);
  });

  // Where to report a problem and the line that starts Flaude, as the server said (lib/about.js).
  let about = { start: '啟動 Flaude 的那一行', issues: '' };

  // A restart is over in a second or two: a quiet word when it was announced, trouble only when Flaude stays away.
  const away = createAway({ quiet: () => help.setNotice('正在重新啟動，一下就回來', true),
    trouble: () => help.setNotice(`連不到 Flaude，它沒在跑了。在終端機再跑一次 ${about.start}，這一頁會自己接回來`, 'stay') });

  function connect() {
    // The server is told which page this tab runs, so `flaude status` can say how many are behind.
    const source = new EventSource(`/events?stamp=${encodeURIComponent(loaded)}&page=${updates.pageId}`);
    Object.keys(handlers).forEach((type) => {
      source.addEventListener(type, (event) => handlers[type](JSON.parse(event.data)));
    });
    source.onopen = () => { away.back(); help.setNotice(''); };
    // The page tries again by itself; when that takes long it says so, with the line that starts Flaude, until it is back.
    source.onerror = () => (updates.restarting() ? undefined : away.lost());
  }

  /** Alt+Shift+Enter: choose a project, and a tile opens to work in its folder. */
  function startWork() {
    const done = () => { help.setNotice(''); did('work'); };
    pick.open({ title: '到哪個專案做事', fresh: () => newProject.open(null, { done }), carry: false,
      onPick: (cwd) => post('/api/new', { cwd }).then(done, (err) => help.setNotice(err.message)) });
  }

  /**
   * Alt+G carries a conversation across. A chat's conclusion goes to a project (the work it came from is
   * offered first); a piece of work goes to a chat beside it, to talk the direction over cheaply.
   */
  function carry() {
    const tile = tiles.focused();
    const summary = tile ? tile.summary() : null;
    if (!summary) return;
    const done = () => { help.setNotice(''); did('work'); };
    const failed = (err) => help.setNotice(err.message);
    if (!summary.chat) {
      if (!summary.turns) { help.setNotice('先做幾句，再帶去聊'); return; }
      post('/api/handoff', { id: summary.id }).then(done, failed);
      return;
    }
    if (!summary.turns) { help.setNotice('先聊幾句，再帶去做事'); return; }
    // The chat's latest answer offers a project by name: straight there; one the server does not know opens the picker.
    const offer = tile.offer();
    const go = (known) => {
      const plan = self.FlaudeOffer.carryPlan(summary, offer, known || []);
      if (plan.kind !== 'project') { pickCarry(summary); return; }
      post('/api/handoff', { id: summary.id, project: plan.name }).then(done, (err) => (err.unknown ? pickCarry(summary) : failed(err)));
    };
    if (offer && offer.name) projectNames().then(go, () => go([]));
    else go([]);
  }

  /** Alt+Shift+G, or 開新的: the chat's conclusion to a project folder made now, under a name he types. */
  function carryNew() {
    const tile = tiles.focused();
    const summary = tile ? tile.summary() : null;
    if (!summary || !summary.chat) return;
    if (!summary.turns) { help.setNotice('先聊幾句，再帶去做事'); return; }
    help.close();
    type.close();
    newProject.open(summary, { done: () => { help.setNotice(''); did('work'); } }, answerOf(tile));
  }

  /** A 交給 card pressed (public/handcard.js): its words go to work in the project it names; one not known here is picked. */
  function handCard({ pick: choose, name, path, ...card }) {
    const send = (where) => post('/api/handcard', { ...card, ...where, typed: true }).then(() => help.setNotice(''));
    const failed = (err) => help.setNotice(err.message);
    // A name several folders have, or a path not on the list: the picker opens on it.
    const picking = (typed = '') => pick.open({ title: '這件事交給哪個專案', typed, onPick: (cwd) => { send({ cwd }).catch(failed); } });
    if (choose) return picking();
    return send({ project: path || name }).catch((err) => (err.unknown ? picking(path || name) : failed(err)));
  }

  /** The newest answer of a tile, for the name 開新專案 offers. */
  const answerOf = (tile) => { const last = tile && tile.latestAnswer ? tile.latestAnswer() : null; return last ? last.text || '' : ''; };

  /** Alt+G's picker: where a chat's conclusion goes, the work it came from offered first; 開新的… is the first row. */
  function pickCarry(summary) {
    const done = () => { help.setNotice(''); did('work'); };
    const failed = (err) => help.setNotice(err.message);
    const from = summary.fromWork ? tiles.summaryOf(summary.fromWork) : null;
    pick.open({ title: `把「${summary.name}」的結論帶到哪裡做事`, back: from ? { id: from.id, name: from.name, cwd: from.cwd } : null,
      fresh: () => newProject.open(summary, { done }, answerOf(tiles.byId(summary.id))),
      onPick: (cwd, row) => post('/api/handoff', row.kind === 'back' ? { id: summary.id, back: true } : { id: summary.id, cwd }).then(done, failed) });
  }

  const sheetUp = () => background.isOpen() || updates.isOpen() || limitBar.isOpen() || report.isOpen() || list.isOpen() || help.isOpen() || type.isOpen() || fileSheet.isOpen() || pick.isOpen() || newProject.isOpen() || menu.isOpen() || day.isOpen() || time.isOpen();

  /** What an Alt key asks for. The list closes first when the key is about the tiles. */
  /** Alt+I: the other models are asked what they think: of what stands in the line, or of Claude's last answer. Claude is not asked. */
  function askOthers() {
    const tile = tiles.focused();
    if (!tile) return;
    if (sides.names().length === 0) { help.setNotice('這台電腦沒有裝 codex 或 agy，沒有別的模型可以問'); return; }
    run('/api/others', { id: tile.id, text: tile.draft().text }).then((ok) => { if (ok) { sides.show(); did('others'); } });
  }

  /** Alt+C: what they said goes to Claude with the next sentence; pressed again, it does not. */
  function bring() {
    const tile = tiles.focused();
    if (!tile) return;
    const names = sides.done(tile.id);
    const same = (a, b) => a.length === b.length && a.every((one, i) => one.name === b[i].name && one.forId === b[i].forId);
    // Pressed again it carries nothing; unless what stands beside has changed since, then it carries that.
    if (tile.carrying() && (names.length === 0 || same(tile.carrying(), names))) { tile.setCarry(null); return; }
    if (names.length === 0) { help.setNotice('旁邊還沒有看法可以帶：先按 Alt+I 問它們'); return; }
    tile.setCarry(names);
  }

  /** Alt+S: the selection in an answer, else the focused tile's latest answer. */
  function sendToFrom() {
    const picked = self.getSelection ? self.getSelection() : null;
    const node = picked && picked.rangeCount ? picked.anchorNode : null;
    const card = node ? (node.nodeType === 1 ? node : node.parentElement).closest('.msg.text') : null;
    const tileEl = card ? card.closest('.tile') : null;
    const focused = tiles.focused();
    const source = self.FlaudeSendSheet.sourceOf({ selected: card ? picked.toString() : '', selectedCard: card ? card.dataset.id : '',
      latest: focused ? focused.latestAnswer() : { text: '', card: '' } });
    if (!source) { help.setNotice('沒有可以送的：選一段回答，或等這一格有回答'); return; }
    kit.sendFrom({ ...source, tile: card ? tileEl.dataset.id : focused.id });
  }

  /** A chat about a project: a new chat tile, its line begun with the project's name and folder. */
  async function chatAbout(row) {
    let made;
    try { made = await post('/api/new', {}); } catch (err) { help.setNotice(err.message); return; }
    const begun = Date.now();
    const put = () => {
      const tile = tiles.byId(made.id);
      if (tile && tile.setDraft) { tile.setDraft({ text: `關於 ${row.name}（${row.cwd}）：`, quote: null }); tile.focus(); return; }
      if (Date.now() - begun < 3000) requestAnimationFrame(put);
    };
    put();
  }

  function perform(action) {
    if (pick.isOpen() || newProject.isOpen() || menu.isOpen() || fileSheet.isOpen()) return;
    if (action.name === 'files') { if (!list.isOpen() && !day.isOpen() && !time.isOpen()) { help.close(); type.close(); fileSheet.open(); } return; }
    if (action.name === 'update') { if (isBehind(loaded, current)) catchUp(true); else updates.press(); return; }
    if (action.name === 'time') { if (!list.isOpen() && !day.isOpen()) { help.close(); type.close(); time.toggle(); } return; }
    if (time.isOpen()) return;
    if (action.name === 'day') { if (!list.isOpen()) { help.close(); type.close(); day.toggle(); } return; }
    if (day.isOpen()) return;
    if (action.name === 'background') { help.close(); type.close(); list.close(); background.toggle(); return; }
    if (background.isOpen()) return;
    if (action.name === 'list') { help.close(); type.close(); list.toggle(); if (list.isOpen()) did('list'); return; }
    if (action.name === 'keys') { type.close(); help.toggle(); return; }
    if (action.name === 'report') { type.close(); help.close(); report.open(); return; }
    if (action.name === 'sendto') { if (!list.isOpen()) { help.close(); type.close(); sendToFrom(); } return; }
    if (action.name === 'carries') { if (!list.isOpen()) { help.close(); type.close(); carries.open(tiles.focusId()); } return; }
    if (action.name === 'kit') { if (!list.isOpen()) { help.close(); type.close(); kit.toggle(); } return; }
    if (action.name === 'motion') { switchMotion(); return; }
    if (action.name === 'notify') { notify.toggle(); return; }
    if (action.name === 'phone') { if (!list.isOpen()) { help.close(); type.close(); pairing.open(); } return; }
    if (action.name === 'type') { if (!list.isOpen()) { help.close(); type.toggle(); } return; }
    if (action.name === 'themes') { if (!list.isOpen()) { help.close(); type.close(); menu.toggle(); } return; }
    if (action.name === 'palette') { look.cycle(action.back); did('palette'); return; }
    if (action.name === 'wall') { look.stepWall(action.own); return; }
    if (sheetUp()) return;
    const focused = tiles.focusId();
    if (action.name === 'new') run('/api/new', {}).then((ok) => { if (ok) did('tile'); });
    else if (action.name === 'work') startWork();
    else if (action.name === 'carry') carry();
    else if (action.name === 'carry-new') carryNew();
    else if (action.name === 'picks') { if (tiles.focused() && tiles.focused().pickLeft) tiles.focused().pickLeft(); }
    else if (action.name === 'size') tiles.resize(action.axis, action.px);
    else if (action.name === 'save-answer' && tiles.focused() && tiles.focused().saveLatest) tiles.focused().saveLatest();
    else if (action.name === 'even') tiles.even();
    else if (action.name === 'fork' && focused) run('/api/fork', { id: focused });
    else if (action.name === 'close' && focused && tiles.focused().mayClose()) run('/api/close', { id: focused });
    else if (action.name === 'read' && focused) run('/api/read', { id: focused });
    else if (action.name === 'process' && tiles.focused()) tiles.focused().toggleProcess();
    else if (action.name === 'latest' && tiles.focused()) tiles.focused().latest();
    else if (action.name === 'focus') tiles.move(action.dir);
    else if (action.name === 'swap') tiles.swap(action.dir);
    else if (action.name === 'space') tiles.goSpace(action.n);
    else if (action.name === 'send') tiles.sendTo(action.n);
    else if (action.name === 'step') tiles.stepSpace(action.dir);
    else if (action.name === 'full') tiles.toggleFull();
    else if (action.name === 'layout') tiles.toggleLayout();
    else if (action.name === 'rename-space') tiles.renameSpace();
    else if (action.name === 'cols') tiles.cycleCols();
    else if (action.name === 'sides') sides.toggle();
    else if (action.name === 'others') askOthers();
    else if (action.name === 'bring') bring();
  }

  function onKey(event) {
    const inField = /^(TEXTAREA|INPUT)$/.test(document.activeElement ? document.activeElement.tagName : '');
    if (help.isOpen() && event.key === 'Escape') { event.preventDefault(); help.close(); tiles.refocus(); return; }
    const action = actionOf(event);
    // Asking for the new page works from anywhere, a sheet included: a page that is behind is the first thing to mend.
    if (action && action.name === 'update' && isBehind(loaded, current)) { event.preventDefault(); catchUp(true); return; }
    if (background.onKey(event) || list.onKey(event) || fileSheet.onKey(event) || pick.onKey(event) || newProject.onKey(event) || menu.onKey(event) || day.onKey(event) || time.onKey(event) || kit.onKey(event) || carries.onKey(event) || pairing.onKey(event) || updates.onKey(event) || limitBar.onKey(event) || report.onKey(event)) { event.preventDefault(); return; }
    if (!action && type.onKey(event)) { event.preventDefault(); return; }
    if (action) { event.preventDefault(); perform(action); return; }
    if (sheetUp()) return;
    if (event.key === '?' && !inField) { event.preventDefault(); help.toggle(); return; }
    if (event.key === 'F6') { event.preventDefault(); tiles.move(event.shiftKey ? 'left' : 'right'); return; }
    if (event.key === 'Escape') { const tile = tiles.focused(); if (tile) tile.escape(); return; }
    // Typing anywhere on the page lands in the focused tile's line.
    const plain = event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey;
    if (plain && !inField && event.key !== ' ') tiles.refocus();
  }

  // The middle of the bar, where Omarchy keeps its clock: the day and the time.
  const clockFormat = new Intl.DateTimeFormat('zh-TW', { weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false });
  // An empty workspace is a desktop: the time large, the day under it.
  const timeFormat = new Intl.DateTimeFormat('zh-TW', { hour: '2-digit', minute: '2-digit', hour12: false });
  const dayFormat = new Intl.DateTimeFormat('zh-TW', { month: 'long', day: 'numeric', weekday: 'long' });
  const put = (id, shown) => { const el = document.getElementById(id); if (el.textContent !== shown) el.textContent = shown; };
  const tick = () => {
    const now = new Date();
    put('clock', clockFormat.format(now));
    put('desk-clock', timeFormat.format(now));
    put('desk-date', dayFormat.format(now));
  };
  tick();
  setInterval(tick, 5000);
  // A running tool line counts its seconds (public/live.js).
  self.FlaudeLive.startTicking(document);

  // A picture pasted or dropped where there is no tile becomes a wallpaper of the theme that is on.
  const pictureIn = (files) => Array.from(files || []).find((file) => file.type.startsWith('image/'));
  const onDesk = () => !tiles.focusId() && !sheetUp();
  document.addEventListener('paste', (event) => {
    const file = onDesk() && event.clipboardData ? pictureIn(event.clipboardData.files) : null;
    if (file) { event.preventDefault(); look.addWall(file); }
  });
  document.addEventListener('dragover', (event) => { if (onDesk()) event.preventDefault(); });
  document.addEventListener('drop', (event) => {
    if (!onDesk()) return;
    event.preventDefault();
    const file = event.dataTransfer ? pictureIn(event.dataTransfer.files) : null;
    if (file) look.addWall(file);
  });

  // Alt is Flaude's Super: on its own (or let go after an Alt-drag) it must not wake the browser's menu, which on
  // Windows takes the keyboard from the page until Alt or Esc is pressed again.
  document.addEventListener('keydown', (event) => { if (event.key === 'Alt') event.preventDefault(); });
  document.addEventListener('keyup', (event) => { if (event.key === 'Alt') event.preventDefault(); });
  document.addEventListener('keydown', onKey);
  document.addEventListener('keydown', () => { lastKey = Date.now(); help.keyed(); }, true);
  self.FlaudeTip.attach(document);
  // Ctrl+C over a sentence with pictures takes the pictures along (public/picclip.js).
  self.FlaudePicClip.attachCopy(document, location.origin);
  document.addEventListener('input', () => { lastKey = Date.now(); }, true);
  document.addEventListener('compositionstart', () => { composing = true; }, true);
  document.addEventListener('compositionend', () => { composing = false; lastKey = Date.now(); }, true);
  // A bare Alt would otherwise leave the keyboard in the browser's own menu on some systems.
  document.addEventListener('keyup', (event) => { if (event.key === 'Alt') event.preventDefault(); });
  connect();
})();
