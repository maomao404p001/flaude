/**
 * The columns beside the tiles: what codex and agy think, when they are asked (Alt+I) about what is
 * about to be said in the focused tile or about Claude's last answer there. Enter never asks them.
 * Alt+C carries what they said to Claude. One set of columns for the whole page; they follow the
 * focus. Alt+O folds them away, and the foot of the page still says how each one is doing.
 *
 * A column with no answer to show says in one line what the model is doing: in line, answering (with
 * the seconds), out of quota until when, or that it did not answer this time. That is the model's
 * own state, not an error of the conversation, so it is never red.
 */
(function (root) {
  const { createList } = root.FlaudeView;
  const { escapeHtml } = root.FlaudeMd;
  const STATUS = { waiting: '排隊', running: '回答中', none: '沒回答', resting: '休息中', done: 'Alt+C 帶給 Claude' };
  // A column that was not asked while the other was: one line that names the key.
  const ASK_HINT = 'Alt+I 問它的看法';
  const SHUT_KEY = 'flaude.sides.shut';
  const TICK_MS = 1000;
  const blank = (name) => ({ name, status: 'idle', text: '', why: '', note: '', since: 0 });
  const isBusy = (col) => col.status === 'running' || col.status === 'waiting';
  const seconds = (col) => (col.since > 0 ? `${Math.max(0, Math.round((Date.now() - col.since) / 1000))} 秒` : '');

  function create(doc) {
    const holder = doc.getElementById('sides');
    const badge = doc.getElementById('models');
    let names = [];
    let panels = {};
    let columns = {};
    let conv = '';
    let shut = false;
    let timer = 0;
    // Which models are out of quota until when (lib/others.js): said beside their names on the bar.
    let rests = {};
    try { shut = localStorage.getItem(SHUT_KEY) === '1'; } catch { /* a page without storage just starts open */ }

    const column = (name) => (columns[conv] && columns[conv][name]) || blank(name);

    function drawBadge() {
      badge.innerHTML = names.map((name) => {
        const { status } = column(name);
        const sign = status === 'running' || status === 'waiting' ? '<span class="spin"></span>' : status === 'done' ? '●' : status === 'none' || status === 'resting' ? '–' : '';
        // The sign has its place whether or not there is one: a model that starts answering does not push the bar's items along.
        const until = rests[name] > Date.now() ? new Date(rests[name]) : null;
        const rest = until ? `<i class="rest" data-tip-text="${escapeHtml(`${name} 額度用完，${String(until.getHours()).padStart(2, '0')}:${String(until.getMinutes()).padStart(2, '0')} 恢復前先不問它`)}">${String(until.getHours()).padStart(2, '0')}:${String(until.getMinutes()).padStart(2, '0')}</i>` : '';
        return `<span class="mb ${escapeHtml(status)}">${escapeHtml(name)}${rest}<i class="ms">${sign}</i></span>`;
      }).join('');
    }

    /** The line that stands where the answer will be. Everything in it is escaped: `why` is the CLI's own words. */
    function stateHtml(name, col) {
      if (col.status === 'running') return `<span class="spin"></span> ${escapeHtml(name)} 正在回答… <span class="secs">${seconds(col)}</span>`;
      if (col.status === 'waiting') return `<span class="spin"></span> ${escapeHtml(name)} 排隊中，一次只跑一個 <span class="secs">${seconds(col)}</span>`;
      if (col.status === 'idle') return escapeHtml(ASK_HINT);
      const note = escapeHtml(col.note || `${name} 這次沒回答`);
      return col.why ? `<details title="${escapeHtml(col.why)}"><summary>${note}</summary><pre>${escapeHtml(col.why)}</pre></details>` : note;
    }

    function drawOne(name) {
      const panel = panels[name];
      if (!panel) return;
      const col = column(name);
      const state = panel.el.querySelector('.state');
      const quiet = col.status === 'none' || col.status === 'resting' || col.status === 'idle';
      panel.el.querySelector('.st').textContent = STATUS[col.status] || '';
      panel.el.classList.toggle('busy', isBusy(col));
      state.hidden = !isBusy(col) && !quiet;
      state.className = `state${isBusy(col) ? ' busy' : ''}`;
      // The same line is left alone, so one the person has opened stays open.
      const html = state.hidden ? '' : stateHtml(name, { ...col, since: 0 });
      if (state.dataset.html !== html) { state.innerHTML = state.hidden ? '' : stateHtml(name, col); state.dataset.html = html; }
      panel.list.drawAll(col.status === 'done' && col.text ? [{ id: name, kind: 'text', text: col.text, era: 0 }] : [], 0);
    }

    /** Once a second while a model is in line or answering, only the seconds change. */
    function tick() {
      names.forEach((name) => {
        const col = column(name);
        const secs = panels[name] ? panels[name].el.querySelector('.state .secs') : null;
        if (secs && isBusy(col)) secs.textContent = seconds(col);
      });
    }

    function draw() {
      // Nobody asked for this tile: no empty frames beside it. The foot of the page names the key (Alt+I).
      holder.hidden = shut || !names.some((name) => column(name).status !== 'idle');
      names.forEach(drawOne);
      drawBadge();
      const busy = names.some((name) => isBusy(column(name)));
      if (busy && !timer) timer = setInterval(tick, TICK_MS);
      if (!busy && timer) { clearInterval(timer); timer = 0; }
    }

    /** One panel per model this machine has; with none there is no column at all. */
    function setModels(list) {
      if (list.join() === names.join()) return;
      names = list.slice();
      holder.textContent = '';
      panels = Object.fromEntries(names.map((name) => {
        const el = doc.createElement('section');
        el.className = 'side';
        el.dataset.col = name;
        el.innerHTML = `<div class="frame"><div class="cut" aria-hidden="true"><div class="edge"></div></div><header class="th"><span class="where">${escapeHtml(name)}</span><span class="st"></span></header>`
          + '<div class="scroll" tabindex="-1"><div class="state" role="status" hidden></div><div class="thread"></div></div></div>';
        root.FlaudeFrameCut.attach(el.querySelector('.frame'));
        holder.appendChild(el);
        return [name, { el, list: createList(el.querySelector('.thread')) }];
      }));
      draw();
    }

    function onColumn(col) {
      columns = { ...columns, [col.conv]: { ...columns[col.conv], [col.name]: col } };
      if (col.conv === conv) draw();
    }

    function onClick(event) {
      // Only copy here: an edit or a send of another model's words is not offered beside the tiles.
      const button = event.target.closest('.cp[data-act="copy"]');
      const side = button ? button.closest('.side') : null;
      if (!side) return;
      const text = panels[side.dataset.col].list.blockAt(button);
      if (!text) return;
      navigator.clipboard.writeText(text).then(() => { button.textContent = '已複製'; }, () => { button.textContent = '複製不了'; });
      setTimeout(() => { button.textContent = '複製'; }, 1400);
    }

    function toggle() {
      shut = !shut;
      try { localStorage.setItem(SHUT_KEY, shut ? '1' : '0'); } catch { /* not remembered, still folded for now */ }
      draw();
    }

    holder.addEventListener('click', onClick);

    function setRests(next) { rests = next && typeof next === 'object' ? { ...next } : {}; drawBadge(); }

    return {
      setRests,
      setModels, onColumn, toggle,
      names: () => names,
      /** The views of this conversation that are there to be carried: which model, and which of its answers. */
      done: (id) => names.map((name) => (columns[id] && columns[id][name]) || blank(name))
        .filter((col) => col.status === 'done' && Boolean(col.text)).map((col) => ({ name: col.name, forId: col.forId })),
      /** Asked just now: the columns are brought out if they were folded. */
      show: () => { if (shut) toggle(); },
      setAll: (all) => { columns = { ...columns, ...all }; draw(); },
      setConv: (id) => { conv = id; draw(); },
    };
  }

  root.FlaudeSides = { create };
})(self);
