/**
 * How the day's sheet reads: a line's row, the words in the typing line for what is chosen, the check,
 * the time at the foot. Pure, so the page (today.js) and the tests share it.
 */
(function (root, factory) {
  const need = (name, global) => (typeof module === 'object' && module.exports ? require(name) : root[global]);
  const api = factory(need('./md.js', 'FlaudeMd'), need('./day.js', 'FlaudeDay'));
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.FlaudeDayFace = api;
})(typeof self !== 'undefined' ? self : this, function (Md, Day) {
  const { escapeHtml } = Md;
  const { STATE_WORDS, KIND_MARK } = Day;
  const ROW_STATE = { waiting: '在等你', chat: '在做', relay: '在做', pack: '在做', idle: '回過了' };
  const LOOK_STATE = { waiting: '排隊中', running: '在查', done: '查到了', none: '沒回答' };
  const CHECK_ROW = -1;

  const whoName = (who) => (who === 'claude' || !who ? 'Claude' : who);
  const rowState = (row) => (row.asking > 0 || row.unread ? ROW_STATE.waiting : row.queued > 0 ? ROW_STATE.chat : ROW_STATE[row.mode] || ROW_STATE.chat);

  /** Who has a line, in a few words: `Claude · webshop`, `Claude · 聊天、codex`. */
  function holders(line) {
    return (line.rows || []).map((row) => `${row.who} · ${row.where}`).concat((line.looks || []).map((look) => look.who)).join('、');
  }

  /** A line's name without the marks of markdown: a line begun from a pasted answer keeps its `# ` and `**` otherwise. */
  const bare = (text) => String(text || '').replace(/^\s*#{1,6}\s+/, '').replace(/\*\*|__|`/g, '');

  /** The holder a reply would go to: the one whose words stand under the line. */
  function mainRow(line) {
    const rows = line.rows || [];
    return rows.find((row) => row.id === line.reply) || rows[rows.length - 1] || null;
  }

  /** The whole latest answer of a line's holder, for the chosen row: read there, without opening its tile. */
  function wholeOf(line) {
    const main = line.decision ? null : mainRow(line);
    return main && typeof main.whole === 'string' ? main.whole.trim() : '';
  }

  /** The line under a line's name: a decision as written, else where it stands in its holder's own first paragraph. */
  function conclusion(line) {
    if (line.decision) return `決定：${line.decision}`;
    const main = mainRow(line);
    if (main && main.lead) return main.lead;
    const look = (line.looks || []).slice().reverse().find((one) => one.lead);
    return look ? look.lead : '';
  }

  /** More than one holder: each on its own short line under the conclusion. */
  function holderLines(line) {
    const rows = (line.rows || []).map((row) => `${row.who} · ${row.where} · ${rowState(row)}`);
    const looks = (line.looks || []).map((look) => `${look.who} · ${LOOK_STATE[look.status] || look.status}`);
    const all = rows.concat(looks);
    return all.length > 1 ? `<div class="dh">${all.map((one) => `<span>${escapeHtml(one)}</span>`).join('')}</div>` : '';
  }

  /** A split under its line: being asked for, or what came back, the next one to take first. */
  function partsHtml(line) {
    if (line.splitting) return '<div class="ru">正在拆成幾個小的…</div>';
    return (line.parts || []).map((part, i) => `<div class="dp${i === 0 ? ' on' : ''}">${i === 0 ? '▸' : '·'} ${escapeHtml(part)}</div>`).join('');
  }

  function rowHtml(line, n, chosen, flourish = false) {
    const from = line.fromWords ? `<span class="df">${escapeHtml(line.fromWords)}</span>` : '';
    const under = conclusion(line);
    // The chosen row is read whole, as it was written; the others say where they stand in two lines.
    const whole = chosen ? wholeOf(line) : '';
    const said = whole ? `<div class="ru whole">${Md.render(whole, {}).html}</div>` : under ? `<div class="ru">${escapeHtml(under)}</div>` : '';
    return `<div class="row dl st-${line.state}${chosen ? ' on' : ''}${flourish ? ' justdone' : ''}" role="option" data-n="${n}">`
      + `<span class="dk">${line.state === 'done' ? '✓' : KIND_MARK[line.kind] || KIND_MARK.result}</span>`
      + `<div class="rb"><div class="rn"><span class="dt">${escapeHtml(bare(line.text))}</span>${from}</div>`
      + said + holderLines(line) + partsHtml(line) + triedHtml(line) + '</div>'
      + `<div class="rr"><span class="ds">${STATE_WORDS[line.state]}</span><span class="dw">${escapeHtml(holders(line))}</span></div></div>`;
  }

  /** A line made in a copy of the project: what it changed, its tests, a picture, and what can be done with it. */
  function triedHtml(line) {
    const tried = line.tried;
    if (!tried) return '';
    if (tried.ended) return tried.commit ? `<div class="dtr"><span>已收下 · commit ${escapeHtml(tried.commit)}</span></div>` : '';
    const made = tried.result;
    const tests = made && Number.isFinite(made.passed) ? (made.failed ? `<span class="bad">測試 ${made.failed} 個沒過</span>` : `<span>測試 ${made.passed} 過</span>`) : '';
    const more = made && made.n > made.files.length ? `\n還有 ${made.n - made.files.length} 個` : '';
    const names = made ? made.files.map((file) => `${file.path} +${file.added} −${file.removed}`).join('\n') + more : '';
    const facts = !made ? '' : made.n === 0 ? '<span>沒有改檔案</span>' : `<span title="${escapeHtml(names)}">${made.n} 個檔 <b class="plus">+${made.added}</b> <b class="minus">−${made.removed}</b></span>`;
    const shot = made && /^[\w-]+$/.test(String(made.shot || '')) ? `<a class="dshot" href="/look/${made.shot}" target="_blank" rel="noopener"><img src="/look/${made.shot}" alt="做好的樣子"></a>` : '';
    const act = line.state === 'busy' ? '' : '<button type="button" class="ac-key" data-try="keep"><b>Alt+A</b> 收下</button><button type="button" class="ac-key" data-try="drop"><b>Alt+R</b> 退</button><button type="button" class="ac-key" data-try="talk"><b>Alt+O</b> 打開那一格</button>';
    return `${shot}<div class="dtr">${facts}${tests}${act}</div>`;
  }

  const addRowHtml = (n, chosen, empty) => `<div class="row dl add${chosen ? ' on' : ''}" role="option" data-n="${n}"><span class="dk">+</span>`
    + `<div class="rb"><div class="rn dim">${empty ? '今天要拿到什麼結果？一行一條，寫完按 Enter' : '再寫一條'}</div></div></div>`;

  /**
   * @param {object} view the board  @param {number} at the chosen row: a line, the row for a new one (lines.length), or the check (-1)
   * @param {string[]} [flourish] lines just marked done: their stroke draws itself, once
   */
  function rowsHtml(view, at, flourish = []) {
    const lines = view.lines.map((line, n) => rowHtml(line, n, n === at, flourish.includes(line.id))).join('');
    if (!view.today) return lines || '<div class="none">那一天沒有寫下什麼。</div>';
    return lines + addRowHtml(view.lines.length, at === view.lines.length, view.lines.length === 0);
  }

  /** The words in the empty typing line: what Enter does with what is chosen. */
  function placeholder(view, at, who) {
    if (!view.today) return '這是回頭看的一天，不能改。Alt+Y 再往前一天　Esc 回到今天';
    if (at === CHECK_ROW) return '方向對嗎？要調順序嗎？寫一句，Enter 記下來　Esc 先不管';
    const line = view.lines[at];
    const name = whoName(who);
    if (!line) return '今天要拿到的結果，一行一條，Enter 寫下。開頭打 ? 是要做的決定，+ 是要開的專案';
    if (line.state === 'done') return '這一條完成了。Alt+D 改回沒完成';
    if ((line.parts || []).length) return `拆出 ${line.parts.length} 條：Alt+S 收下 ▸ 那一條，成為今天的一條　Alt+Shift+S 不要它`;
    if (line.kind === 'decision') {
      return line.rows.length || line.looks.length ? '寫下你的決定，Enter 存（這一條就完成）'
        : `寫下你的決定，Enter 存；沒打字按 Enter：請 ${name} 把選項攤開`;
    }
    if (needsTile(line)) return 'Claude 在問你問題：Enter 打開那一格回答（選項在那裡）';
    if (line.tried && line.state !== 'busy') return 'Alt+A 收下　Alt+R 退　Alt+O 打開那一格　想改就打一句，Enter 叫它再改';
    if (line.reply) return '回它一句，Enter 送出（不用打開）；沒打字按 Enter 打開成一格';
    if (line.looks.length) return `補一句再按 Enter：請 ${name} 再查一次　Alt+D 完成`;
    return `Enter 交給 ${name}（${who && who !== 'claude' ? '只查不改' : '聊天'}）　Alt+P 選專案交出去　打字再 Enter：帶一句補充`;
  }

  /** The keys at the foot, for what is chosen. */
  function keysFor(view, at) {
    if (!view.today) return [['Alt+Y', '再前一天'], ['Esc', '回到今天']];
    if (at === CHECK_ROW) return [['Enter', '記下'], ['↓', '看今天的每一條'], ['Esc', '先不管']];
    if (!view.lines[at]) return [['Enter', '寫下'], ['↑↓', '選'], ['Ctrl+↑', '打過的字'], ['Alt+Y', '昨天'], ['Esc', '收起來']];
    if ((view.lines[at].parts || []).length) return [['Alt+S', '收下這一條'], ['Alt+Shift+S', '不要這一條'], ['Alt+D', '完成'], ['Tab', '下個在等你的']];
    const tried = view.lines[at].tried;
    if (tried && !tried.ended) return [['Alt+A', '收下'], ['Alt+R', '退'], ['Alt+O', '打開那一格'], ['Enter', '回它一句'], ['PgUp PgDn', '捲回答'], ['Tab', '下個在等你的']];
    // The foot names five; the rest (again, order, take off, split) are on the keys page.
    return [['Alt+P', '選專案交出去'], ['Alt+M', '換誰做'], ['Alt+O', '打開成一格'], ['Alt+D', '完成'], ['PgUp PgDn', '捲回答'], ['Tab', '下個在等你的']];
  }

  const listed = (label, names) => (names.length ? `<div><b>${label} ${names.length}</b>　${escapeHtml(names.join('、'))}</div>` : '');

  /** The four-hour check: where the day stands, laid out once. */
  function checkHtml(check, chosen) {
    if (!check) return '';
    return `<div class="dc${chosen ? ' on' : ''}" data-n="${CHECK_ROW}"><div class="dch">已經做了 ${check.hours} 小時，看一下方向</div>`
      + listed('完成', check.done) + listed('在做', check.busy) + listed('在等你', check.waiting || []) + listed('沒動', check.still) + listed('還沒決定', check.open)
      + '<div class="dim">方向還對嗎？寫一句記下來，或按 Esc 先不管。</div></div>';
  }

  /** The foot of the sheet: the one number, then the day by blocks of hours. */
  function timeHtml(view) {
    const blocks = view.blocks.map((block) => Day.blockLine(block)).join('\n');
    return `<div class="dr">${escapeHtml(view.rateLine || '')}</div>${blocks ? `<pre class="db">${escapeHtml(blocks)}</pre>` : ''}`;
  }

  /** The words in the frame's notch. */
  function capOf(view, who) {
    const head = view.today ? `今天 ${view.title}` : `${view.title}（回頭看）`;
    return `${head} · ${view.counts.done}/${view.counts.total}${view.today && who && who !== 'claude' ? ` · 交給 ${who}` : ''}`;
  }

  /** The row first chosen when the sheet comes up: the check if one is due, a line that waits, else the row for a new line. */
  function firstRow(view) {
    if (view.check) return CHECK_ROW;
    const waiting = view.lines.findIndex((line) => line.state === 'waiting');
    return waiting !== -1 ? waiting : view.today ? view.lines.length : 0;
  }

  /** Tab: the next line that waits on the person, going round; the same row when none does. */
  function nextWaiting(view, at) {
    const n = view.lines.length;
    for (let step = 1; step <= n; step += 1) {
      const next = (Math.max(at, -1) + step) % n;
      if (view.lines[next].state === 'waiting') return next;
    }
    return at;
  }

  /** The conversation a reply would go to is asking a question: its choices are in its tile, not in a sentence. */
  function needsTile(line) {
    const row = (line.rows || []).find((one) => one.id === line.reply);
    return Boolean(row) && row.asking > 0;
  }

  /**
   * Where the cursor stands after the board was read again: on the same line by its name, on the place to
   * write a line if that is where it was, never on whatever line happens to have that number now.
   * @param {object|null} before the board as it was  @param {number} at  @param {object} after
   */
  function keepRow(before, at, after) {
    if (!before || before.today !== after.today || before.date !== after.date) return firstRow(after);
    if (at === CHECK_ROW) return after.check ? CHECK_ROW : firstRow(after);
    const was = before.lines[at];
    const found = was ? after.lines.findIndex((line) => line.id === was.id) : -1;
    if (found !== -1) return found;
    return after.today ? after.lines.length : Math.max(0, Math.min(at, after.lines.length - 1));
  }

  /** Who a line is handed to next: Claude, then each side model there is, and round again. */
  function nextWho(who, models) {
    const all = ['claude'].concat(models || []);
    return all[(all.indexOf(who || 'claude') + 1) % all.length];
  }

  /** The lines that were not done in the board before and are now: the same day only, never on first sight. */
  function justDone(before, next) {
    if (!before || !next || before.date !== next.date) return [];
    const was = new Set(before.lines.filter((line) => line.state === 'done').map((line) => line.id));
    const known = new Set(before.lines.map((line) => line.id));
    return next.lines.filter((line) => line.state === 'done' && known.has(line.id) && !was.has(line.id)).map((line) => line.id);
  }

  return { CHECK_ROW, needsTile, keepRow, rowHtml, rowsHtml, justDone, placeholder, keysFor, checkHtml, timeHtml, capOf, firstRow, nextWaiting, nextWho, conclusion, wholeOf, bare, holders };
});
