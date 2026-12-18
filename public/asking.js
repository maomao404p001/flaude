/**
 * What a tile needs to be worked in as a terminal is: the questions claude asks (a permission, a
 * question with options, a plan) and the keys that answer them, the permission modes, what is being
 * typed at the caret (a / command, an @ file), and an edit shown as a diff. No DOM here: the tile
 * (public/tilework.js) draws and listens, the tests call these.
 */
(function (root, factory) {
  const inNode = typeof require === 'function';
  const api = factory(inNode ? require('./md.js') : root.FlaudeMd, inNode ? require('./diff.js') : root.FlaudeDiff);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.FlaudeAsking = api;
})(typeof self !== 'undefined' ? self : this, function (Md, Diff) {
  const { escapeHtml } = Md;
  const MODES = [
    { id: 'auto', name: '自動', says: '安全的事直接做，有風險的才問' },
    { id: 'manual', name: '每次問', says: '改檔、跑指令之前都先問' },
    { id: 'acceptEdits', name: '改檔不問', says: '改檔直接做，跑指令才問' },
    { id: 'plan', name: '只規劃', says: '只讀只想，寫出計畫等你說好才動手' },
  ];
  const GONE = '沒有回答';

  const modeOf = (id) => MODES.find((mode) => mode.id === id) || MODES[0];
  const modeName = (id) => modeOf(id).name;
  const nextMode = (id) => MODES[(MODES.findIndex((mode) => mode.id === id) + 1) % MODES.length].id;
  const heldHint = () => '它開在終端機裡。Enter 接過來在這裡聊（打了字就一起送）　Alt+B 分一場出來';

  /** @returns {object|null} the question that still waits for an answer */
  function openAsk(items) {
    const open = items.filter((item) => item.kind === 'ask' && item.state === 'open');
    return open.length ? open[open.length - 1] : null;
  }

  const startState = (ask) => ({ at: 0, picks: (ask.questions || []).map(() => []) });

  /** The choices of a permission or a plan, in the order of their numbers. */
  function choicesOf(ask) {
    if (ask.form === 'plan') return [{ choice: 'allow', says: '照這個做' }, { choice: 'deny', says: '還不行' }];
    return [{ choice: 'allow', says: '允許' }].concat(ask.always ? [{ choice: 'always', says: `允許，${ask.always}` }] : [], [{ choice: 'deny', says: '不允許' }]);
  }

  const putPick = (state, labels) => ({ ...state, picks: state.picks.map((picks, i) => (i === state.at ? labels : picks)) });

  /** One question of several is settled: on to the next, or the whole answer is sent. */
  function settle(ask, state, clear) {
    const last = state.at >= ask.questions.length - 1;
    if (last) return { handled: true, state, send: { choice: 'allow', answers: state.picks }, clear };
    return { handled: true, state: { ...state, at: state.at + 1 }, clear };
  }

  function questionStep(ask, state, digit, enter, typed) {
    const current = ask.questions[state.at];
    const mine = state.picks[state.at] || [];
    if (!current) return { handled: false, state };
    if (digit) {
      const option = current.options[digit - 1];
      if (!option) return { handled: false, state };
      if (!current.multi) return settle(ask, putPick(state, [option.label]), false);
      const next = mine.includes(option.label) ? mine.filter((label) => label !== option.label) : mine.concat(option.label);
      return { handled: true, state: putPick(state, next) };
    }
    if (!enter) return { handled: false, state };
    const labels = typed ? (current.multi ? mine.concat(typed) : [typed]) : mine;
    return labels.length > 0 ? settle(ask, putPick(state, labels), Boolean(typed)) : { handled: true, state };
  }

  /**
   * What one key does to the open question.
   * @param {object} ask  @param {{at:number, picks:string[][]}} state  @param {{key:string, typed:string}} pressed `typed` is what stands in the line
   * @returns {{handled:boolean, state:object, send?:object, clear?:boolean}} send: the answer to post; clear: the line was used up
   */
  function askStep(ask, state, pressed) {
    const typed = String(pressed.typed || '').trim();
    const enter = pressed.key === 'Enter';
    const digit = !typed && /^[1-9]$/.test(pressed.key) ? Number(pressed.key) : 0;
    if (pressed.key === 'Escape') return { handled: true, state, send: { choice: 'deny' } };
    if (ask.form === 'question') return questionStep(ask, state, digit, enter, typed);
    if (enter && typed) return { handled: true, state, send: { choice: 'deny', text: typed }, clear: true };
    const picked = enter ? choicesOf(ask)[0] : digit ? choicesOf(ask)[digit - 1] : null;
    return picked ? { handled: true, state, send: { choice: picked.choice } } : { handled: false, state };
  }

  const diffLines = (diff) => {
    const rows = Diff.lineDiff(diff.del, diff.add);
    return { out: rows.filter((row) => row.t === 'd').length, into: rows.filter((row) => row.t === 'a').length };
  };

  /** What the empty line says while a question is open: the keys that answer it. */
  function askHint(ask) {
    if (ask.form === 'question') return '按數字選，或打字用自己的話回答';
    if (ask.form === 'plan') return 'Enter 照這個做；打字再 Enter 告訴它要改什麼';
    return 'Enter 允許；打字再 Enter 是不允許，並告訴它改怎麼做';
  }

  // An edit is drawn by public/diff.js: the same diff in the line and in a question about it.
  const { diffHtml } = Diff;

  const numbered = (rows) => `<ol class="ao">${rows.map((row, i) => `<li${row.on ? ' class="on"' : ''}><button type="button" data-pick="${i + 1}"><kbd>${i + 1}</kbd> ${row.html}</button></li>`).join('')}</ol>`;

  function questionHtml(ask, state) {
    const at = Math.min(state.at, ask.questions.length - 1);
    const current = ask.questions[at];
    if (!current) return '';
    const mine = state.picks[at] || [];
    const count = ask.questions.length > 1 ? `<span class="as">${at + 1} / ${ask.questions.length}</span>` : '';
    const rows = current.options.map((option) => ({ on: mine.includes(option.label),
      html: `<b>${escapeHtml(option.label)}</b>${option.description ? ` <span class="od">${escapeHtml(option.description)}</span>` : ''}` }));
    const how = current.multi ? '可以選好幾個：按數字選，Enter 送出。也可以打字再 Enter 加上自己的答案。' : '按數字選。也可以打字再 Enter 用自己的話回答。';
    return `<div class="aq"><b>${escapeHtml(current.question)}</b>${count}</div>${numbered(rows)}<p class="ah">${how}　Esc 不回答</p>`;
  }

  function openHtml(ask, state) {
    if (ask.form === 'question') return questionHtml(ask, state);
    const rows = choicesOf(ask).map((one) => ({ html: escapeHtml(one.says) }));
    if (ask.form === 'plan') {
      return `<div class="aq"><b>Claude 寫好計畫了，要照這個做嗎</b></div><div class="plan">${Md.render(ask.plan, {}).parts.join('')}</div>${numbered(rows)}`
        + '<p class="ah">Enter 照這個做　打字再 Enter：還不行，並告訴它要改什麼</p>';
    }
    const body = ask.diff ? diffHtml(ask.diff) : ask.detail ? `<pre>${escapeHtml(ask.detail)}</pre>` : '';
    // With a diff the file is named over it; the summary would only say the path again.
    const about = ask.diff ? '' : `<span class="as">${escapeHtml(ask.summary || '')}</span>`;
    const cut = ask.cut ? `<p class="cut">這裡沒有顯示完：全部有 ${Number(ask.cut)} 個字。允許的是全部，包括沒顯示的部分。</p>` : '';
    return `<div class="aq"><b>要讓 Claude 用 ${escapeHtml(ask.tool)} 嗎</b>${about}</div>${body}${cut}${numbered(rows)}`
      + '<p class="ah">Enter 允許　打字再 Enter：不允許，並告訴它改怎麼做　Esc 不允許</p>';
  }

  /** @param {object} ask the item  @param {object|null} state where the answering stands (only for the open one) */
  function askHtml(ask, state) {
    if (ask.state === 'open') return `<div class="ask open ${escapeHtml(ask.form)}">${openHtml(ask, state || startState(ask))}</div>`;
    const what = ask.form === 'question' ? (ask.questions || []).map((one) => one.question).join(' · ') : ask.form === 'plan' ? '計畫' : ask.summary || '';
    const said = ask.state === 'gone' ? GONE : ask.said || '';
    return `<div class="ask done${ask.state === 'denied' || ask.state === 'gone' ? ' no' : ''}"><span class="tn">${escapeHtml(ask.form === 'permit' ? ask.tool : '問你')}</span>`
      + `<span class="ts">${escapeHtml(what)}</span><b class="said">${escapeHtml(said)}</b></div>`;
  }

  /**
   * @param {string} value the line  @param {number} caret
   * @returns {null|{kind:'slash'|'file', query:string, from:number, to:number}}
   */
  function tokenAt(value, caret) {
    const before = value.slice(0, caret);
    const from = Math.max(before.lastIndexOf(' '), before.lastIndexOf('\n')) + 1;
    const token = before.slice(from);
    if (token.startsWith('/') && from === 0) return { kind: 'slash', query: token.slice(1), from, to: caret };
    if (token.startsWith('@')) return { kind: 'file', query: token.slice(1), from, to: caret };
    return null;
  }

  /** @returns {Array} the commands whose name begins so, then those that hold it, then those whose description does; Claude Code's own before skills */
  function commandsFor(commands, query, limit) {
    const typed = query.toLowerCase();
    const rank = (one) => { const name = one.name.toLowerCase(); return name.startsWith(typed) ? 0 : name.includes(typed) ? 1 : one.description.toLowerCase().includes(typed) ? 2 : -1; };
    return commands.map((one, i) => ({ one, i, score: rank(one) })).filter((entry) => entry.score >= 0)
      .sort((a, b) => (a.score - b.score) || (Number(Boolean(b.one.builtin)) - Number(Boolean(a.one.builtin))) || (a.i - b.i)).slice(0, limit).map((entry) => entry.one);
  }

  /** @returns {{value:string, caret:number}} the line with what was being typed replaced by the pick */
  function insertPick(value, token, picked) {
    const folder = token.kind === 'file' && picked.endsWith('/');
    const put = `${token.kind === 'slash' ? '/' : '@'}${picked}${folder ? '' : ' '}`;
    return { value: value.slice(0, token.from) + put + value.slice(token.to), caret: token.from + put.length };
  }

  return { MODES, modeOf, modeName, nextMode, heldHint, openAsk, startState, askStep, askHtml, diffHtml, tokenAt, commandsFor, insertPick, askHint, diffLines };
});
