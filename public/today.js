/**
 * 今天 (Alt+J): what today must get done, one line each, handed out to the AIs and watched from one
 * sheet. One typing line, and what Enter does with it follows what is chosen: write a line, hand it
 * out, reply to whoever has it, write a decision down, answer the four-hour check. Also the bar's item
 * (hours at work, results done) and the signs of the person that time at work is counted from.
 * The rules are day.js, the words dayface.js.
 */
(function (root) {
  const { escapeHtml } = root.FlaudeMd;
  const Day = root.FlaudeDay;
  const Face = root.FlaudeDayFace;
  /** Signs of the person are passed on at most this often. */
  const SEEN_EVERY_MS = 60000;
  const REDRAW_MS = 250;
  // How long a line just marked done keeps its flourish (style.css: the stroke .55s, the tick .35s later).
  const MARK_MS = 1000;
  const MARK_TICK_MS = 350;

  /** @param {{get:Function, post:Function, onNotice:(message:string)=>void, onClose:()=>void, pick:object}} deps */
  function create(doc, { get, post, onNotice, onClose, pick, memory }) {
    const $ = (id) => doc.getElementById(id);
    const say = $('day-say');
    const recall = root.FlaudeRecall.attach(say, { memory, line: 'day', mode: 'ctrl' });
    say.addEventListener('input', recall.onInput);
    const lamp = $('day-lamp');
    let view = null;
    let at = 0;
    let who = 'claude';
    let sending = false;
    let timer = null;
    let lastSeen = 0;
    // Lines just marked done, with when: the sheet is redrawn whole (a second load comes a moment later, an arrow
    // key redraws too), so each redraw picks the stroke up where it was instead of starting it again.
    let marks = {};

    const isOpen = () => !$('day').hidden;
    const line = () => (view && at >= 0 ? view.lines[at] : null) || null;
    /** @param {boolean} [good] something done, not something refused */
    const note = (words, good = false) => { $('day-state').textContent = words || ''; $('day-state').classList.toggle('good', good); };

    /** The strokes still drawing; each row's animations carried on from where they were by a negative delay. */
    function carryMarks(now) {
      marks = Object.fromEntries(Object.entries(marks).filter(([, at]) => now - at < MARK_MS));
      Object.entries(marks).forEach(([id, at]) => {
        const n = view.lines.findIndex((one) => one.id === id);
        const row = n < 0 ? null : $('day-rows').querySelector(`.dl[data-n="${n}"]`);
        if (!row) return;
        row.querySelector('.dt').style.animationDelay = `${at - now}ms`;
        row.querySelector('.dk').style.animationDelay = `${MARK_TICK_MS + at - now}ms`;
      });
    }

    /** @param {string[]} [fresh] lines just marked done: their stroke draws itself */
    function draw(fresh = []) {
      if (!view) return;
      const now = Date.now();
      marks = { ...marks, ...Object.fromEntries(fresh.map((id) => [id, now])) };
      $('day-cap').textContent = Face.capOf(view, who);
      $('day-check').innerHTML = Face.checkHtml(view.check, at === Face.CHECK_ROW);
      $('day-check').hidden = !view.check;
      // The chosen row's answer is redrawn with the rest: it stays scrolled where it was read to.
      const was = $('day-rows').querySelector('.on .whole');
      const read = was ? { n: was.closest('.row').dataset.n, top: was.scrollTop } : null;
      $('day-rows').innerHTML = Face.rowsHtml(view, at, Object.keys(marks).filter((id) => now - marks[id] < MARK_MS));
      carryMarks(now);
      $('day-time').innerHTML = Face.timeHtml(view);
      $('day-keys').innerHTML = Face.keysFor(view, at).map(([keys, does]) => `<span><b>${escapeHtml(keys)}</b> ${escapeHtml(does)}</span>`).join('');
      say.placeholder = Face.placeholder(view, at, who);
      say.readOnly = !view.today;
      const on = $('day-rows').querySelector('.on');
      const whole = on && on.querySelector('.whole');
      if (whole && read && read.n === on.dataset.n) whole.scrollTop = read.top;
      // A chosen row taller than the sheet shows from its name down, not from its end.
      if (on) on.scrollIntoView({ block: on.offsetHeight > $('day-rows').clientHeight ? 'start' : 'nearest' });
    }

    /** The board again, keeping the line that was chosen under the cursor. */
    async function load(date) {
      const before = view;
      let next = null;
      try { next = await get(`/api/day${date ? `?date=${date}` : ''}`); } catch (err) { note(err.message); return; }
      at = Face.keepRow(before, at, next);
      view = next;
      draw(Face.justDone(before, next));
    }

    const again = () => load(view && !view.today ? view.date : '');
    /** Something changed on the server: the sheet follows, but not once for every word of an answer. */
    function soon() {
      if (!isOpen() || timer) return;
      timer = setTimeout(() => { timer = null; if (isOpen()) again(); }, REDRAW_MS);
    }

    function close() {
      if (!isOpen()) return;
      $('day').hidden = true;
      onClose();
    }

    function open() {
      $('day').hidden = false;
      say.value = '';
      note('');
      view = null;
      at = 0;
      load('');
      say.focus();
    }

    /** One thing asked of the server; what it says no to is shown under the rows, and the typed words stay. */
    async function ask(url, body, { keep = false } = {}) {
      if (sending) return false;
      sending = true;
      const typed = say.value;
      if (!keep) say.value = '';
      note('');
      try { await post(url, body); await again(); return true; } catch (err) {
        note(err.message);
        if (!keep && !say.value) say.value = typed;
        return false;
      } finally { sending = false; }
    }

    const hand = (one, more = {}) => ask('/api/day/hand', { line: one.id, ...(who !== 'claude' ? { who } : {}), ...(say.value.trim() ? { extra: say.value.trim() } : {}), ...more });

    /** 收下 or 退 a line whose work stands in a copy of the project (lib/trywork.js); what came of it is said under the rows. */
    async function settle(one, how) {
      if (!one || !one.tried || one.tried.ended || sending) return;
      sending = true;
      note(how === 'keep' ? '正在放進專案…' : '正在退掉…', true);
      try { const made = await post(`/api/tries/${how}`, { line: one.id }); await again(); note(made.says, true); } catch (err) { note(err.message); } finally { sending = false; }
    }

    async function openTile(conv) {
      try { await post('/api/open', { id: conv }); close(); } catch (err) { note(err.message); }
    }

    /** Enter: what it does follows what is chosen (dayface.js says the same in the typing line). */
    function enter() {
      const typed = say.value.trim();
      if (typed) recall.record(typed);
      const one = line();
      if (at === Face.CHECK_ROW) return typed ? ask('/api/day/check', { answer: typed }) : undefined;
      if (!one) return typed ? ask('/api/day/add', { text: typed }).then((ok) => { if (ok) at = view.lines.length; draw(); }) : undefined;
      if (one.state === 'done') return undefined;
      if (one.kind === 'decision' && typed) return ask('/api/day/decide', { line: one.id, text: typed });
      if (one.kind === 'decision') return one.rows.length || one.looks.length ? undefined : hand(one);
      // A question from Claude is answered where its choices are.
      if (Face.needsTile(one)) return openTile(one.reply);
      if (one.reply) return typed ? ask('/api/send', { conv: one.reply, text: typed }) : openTile(one.reply);
      if (one.looks.length && !typed) return undefined;
      return hand(one);
    }

    function step(dir) {
      const low = view.check ? Face.CHECK_ROW : 0;
      const high = view.lines.length - (view.today ? 0 : 1);
      at = Math.max(low, Math.min(high, at + dir));
      draw();
    }

    /** PgUp PgDn: the chosen row's answer, when it is longer than its box; else the sheet. */
    function page(dir) {
      const whole = $('day-rows').querySelector('.on .whole');
      const box = whole && whole.scrollHeight > whole.clientHeight ? whole : $('day-rows');
      box.scrollTop += dir * Math.max(40, box.clientHeight - 40);
    }

    const ALT = {
      KeyP: (one) => one && !one.done && pick.open({ title: `把「${one.text}」交到哪個專案`, onPick: (cwd) => hand(one, { cwd }) }),
      KeyM: () => { who = Face.nextWho(who, view.models); draw(); },
      KeyH: (one) => one && !one.done && hand(one),
      // A line too big for today: ask for smaller ones; what came back is taken (or, with Shift, not) one at a time.
      KeyS: (one, event) => one && !one.done && ((one.parts || []).length
        ? ask('/api/day/part', { line: one.id, take: !event.shiftKey }, { keep: true })
        : !one.splitting && !event.shiftKey && ask('/api/day/split', { line: one.id }, { keep: true })),
      KeyO: (one) => one && one.reply && openTile(one.reply),
      KeyA: (one) => settle(one, 'keep'),
      KeyR: (one) => settle(one, 'drop'),
      KeyD: (one) => one && ask('/api/day/done', { line: one.id, done: !one.done }, { keep: true }),
      KeyX: (one) => one && ask('/api/day/remove', { line: one.id }, { keep: true }),
      ArrowUp: (one) => one && ask('/api/day/move', { line: one.id, dir: -1 }, { keep: true }),
      ArrowDown: (one) => one && ask('/api/day/move', { line: one.id, dir: 1 }, { keep: true }),
    };

    function escape() {
      if (say.value) { say.value = ''; return; }
      if (view && !view.today) { load(''); return; }
      if (at === Face.CHECK_ROW) { ask('/api/day/check', { dismiss: true }); return; }
      close();
    }

    /** @returns {boolean} whether the key was the sheet's: while it is up, every key but plain typing is */
    function onKey(event) {
      if (!isOpen()) return false;
      if (pick.isOpen()) return false;
      if (!view) return event.altKey || event.key === 'Enter';
      if (event.key === 'Escape') { escape(); return true; }
      if (event.altKey && event.code === 'KeyY') { if (view.prev && !event.shiftKey) load(view.prev); else if (event.shiftKey && view.next) load(view.next === Day.dateOf(Date.now()) ? '' : view.next); return true; }
      if (event.altKey && event.code === 'KeyJ') { close(); return true; }
      if (!view.today) { if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { step(event.key === 'ArrowDown' ? 1 : -1); return true; } return event.altKey || event.key === 'Enter'; }
      // Ctrl+↑ ↓ bring back what was typed in this line; the plain arrows choose a row.
      if (recall.onKey(event)) return true;
      if (event.altKey) { if (ALT[event.code]) ALT[event.code](line(), event); return true; }
      if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) { enter(); return true; }
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { step(event.key === 'ArrowDown' ? 1 : -1); return true; }
      if (event.key === 'PageDown' || event.key === 'PageUp') { page(event.key === 'PageDown' ? 1 : -1); return true; }
      if (event.key === 'Tab') { at = Face.nextWaiting(view, at); draw(); return true; }
      return false;
    }

    /** The bar's item: hours at work, results done; a check that is due says so. */
    function setBar(bar) {
      if (!bar) return;
      lamp.textContent = Day.barText(bar);
      lamp.classList.toggle('due', Boolean(bar.due));
      // Its words show on hover and on keyboard focus (public/tip.js).
      lamp.dataset.tipText = bar.due ? `已經做了 ${bar.due} 小時，按 Alt+J 看一下方向` : `${root.FlaudeTip.HELP_WORDS.day}點一下看時間（Alt+H）。`;
    }

    /** A sign of the person in this page. Time in other windows cannot be seen from here. */
    function sawPerson() {
      const now = Date.now();
      if (now - lastSeen < SEEN_EVERY_MS || doc.visibilityState === 'hidden') return;
      lastSeen = now;
      post('/api/day/seen', {}).catch(() => { lastSeen = 0; });
    }
    ['keydown', 'pointerdown', 'pointermove', 'wheel'].forEach((type) => doc.addEventListener(type, sawPerson, { capture: true, passive: true }));
    root.addEventListener('focus', sawPerson);

    $('day-rows').addEventListener('click', (event) => {
      const el = event.target.closest('.row');
      if (!el || !view) return;
      at = Number(el.dataset.n);
      const pressed = event.target.closest('[data-try]');
      const one = line();
      draw();
      say.focus();
      if (pressed && pressed.dataset.try === 'talk') openTile(one.reply);
      else if (pressed) settle(one, pressed.dataset.try);
    });
    $('day-check').addEventListener('click', () => { if (view && view.check) { at = Face.CHECK_ROW; draw(); say.focus(); } });
    $('day').addEventListener('mousedown', (event) => { if (event.target === $('day')) close(); });

    return { open, close, isOpen, onKey, setBar, toggle: () => (isOpen() ? close() : open()),
      onDay: (bar) => { setBar(bar); soon(); }, onConv: soon };
  }

  root.FlaudeToday = { create };
})(self);
