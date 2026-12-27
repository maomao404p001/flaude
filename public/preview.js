/**
 * What a conversation looks like from outside: the line under its name in the list, how long ago,
 * the letter on its face, and the order of the list. Used by the server (summaries) and by the page.
 */
(function (root, factory) {
  const node = typeof module === 'object' && module.exports;
  const api = factory(node ? require('./md.js') : root.FlaudeMd);
  if (node) module.exports = api;
  else root.FlaudePreview = api;
})(typeof self !== 'undefined' ? self : this, function ({ replaceMath, carriedOf }) {
  const LINE_MAX = 140;
  const NEST = 6;
  const SYMBOLS = {
    pm: '±', mp: '∓', times: '×', cdot: '·', div: '÷', leq: '≤', le: '≤', geq: '≥', ge: '≥', neq: '≠', ne: '≠', approx: '≈',
    infty: '∞', to: '→', rightarrow: '→', leftarrow: '←', Rightarrow: '⇒', sum: '∑', prod: '∏', int: '∫', partial: '∂',
    nabla: '∇', in: '∈', ldots: '…', cdots: '…', dots: '…', alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ε',
    theta: 'θ', lambda: 'λ', mu: 'μ', pi: 'π', rho: 'ρ', sigma: 'σ', tau: 'τ', phi: 'φ', omega: 'ω', Delta: 'Δ', Sigma: 'Σ',
    Omega: 'Ω', Gamma: 'Γ', Theta: 'Θ', Lambda: 'Λ', Phi: 'Φ', left: '', right: '', quad: ' ', qquad: ' ',
  };
  const script = (mark) => (_, inner) => (inner.length > 1 ? `${mark}(${inner})` : `${mark}${inner}`);

  /** One pass over the innermost braces: fractions, roots, plain text, raised and lowered parts. */
  function unbrace(tex) {
    return tex
      .replace(/\\d?frac\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g, '($1)/($2)')
      .replace(/\\sqrt\s*\{([^{}]*)\}/g, '√($1)')
      .replace(/\\(?:text|mathrm|mathbf|mathit|operatorname)\s*\{([^{}]*)\}/g, '$1')
      .replace(/\^\{([^{}]*)\}/g, script('^'))
      .replace(/_\{([^{}]*)\}/g, script('_'));
  }

  /** A formula as a line a person can read where no formula can be drawn: x = (-b ± √(b^2 - 4ac))/(2a). */
  function texToText(tex) {
    const flat = Array.from({ length: NEST }).reduce((text) => unbrace(text), String(tex));
    return flat
      .replace(/\\[,;:!]|\\\\|\\ /g, ' ')
      .replace(/\\([A-Za-z]+)/g, (_, name) => (name in SYMBOLS ? SYMBOLS[name] : name))
      .replace(/[{}]/g, '').replace(/\s+/g, ' ').trim();
  }

  /** One line of plain words from markdown: marks off, formulas as readable text, cut to length. */
  function plain(text) {
    const line = replaceMath(String(text || ''), texToText).split('\n').map((l) => l.trim()).find((l) => l && !/^(```|~~~|[-*_]{3,}$|\|?[\s:|-]+\|?$)/.test(l)) || '';
    const words = line
      .replace(/^#{1,6}\s+/, '').replace(/^>\s?/, '').replace(/^([-*+]|\d+[.)])\s+/, '')
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/\*\*|__|`/g, '')
      .replace(/^\||\|$/g, '').replace(/\s*\|\s*/g, ' ').replace(/\s+/g, ' ').trim();
    return words.length > LINE_MAX ? `${words.slice(0, LINE_MAX)}…` : words;
  }

  const GIST_MAX = 300;
  /** How the last answer reads, a few lines of it, for a phone's notice: no code, no markdown marks. */
  function gistOf(text) {
    const lines = replaceMath(String(text || ''), texToText).replace(/(```|~~~)[\s\S]*?(\1|$)/g, '').split('\n')
      .map((l) => l.trim().replace(/^#{1,6}\s+/, '').replace(/^>\s?/, '').replace(/^[-*+]\s+/, '· ')
        .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/\*\*|__|`/g, ''))
      .filter((l) => l && !/^([-*_]{3,}|\|?[\s:|-]+\|?)$/.test(l));
    const words = lines.join('\n');
    return words.length > GIST_MAX ? `${words.slice(0, GIST_MAX)}…` : words;
  }

  /** What was typed, without the quoted block put in front of it. */
  function typedOf(text) {
    return carriedOf(text).said.split('\n').filter((line) => !line.startsWith('> ')).join('\n').trim();
  }

  /**
   * @param {Array<{kind:string, text?:string}>} items a conversation's items
   * @returns {{said:string, reply:string, waiting:boolean}} what was last said, how its answer begins,
   *   and whether it is still without an answer
   */
  function previewOf(items) {
    const list = Array.isArray(items) ? items : [];
    const last = list.map((item) => item.kind).lastIndexOf('user');
    if (last === -1) {
      const any = list.find((item) => item.kind === 'text');
      return { said: '', reply: any ? plain(any.text) : '', waiting: false, lost: '', cut: false };
    }
    const answer = list.slice(last + 1).find((item) => item.kind === 'text' && plain(item.text));
    // lost: the last sentence never reached claude, or (cut) a restart stopped its round; it is offered again.
    const gone = Boolean(list[last].unsent || list[last].cut);
    const ending = list.slice(last + 1).filter((item) => item.kind === 'text' && plain(item.text)).pop();
    // asked: the last line of the answer, where a question it stops on stands (the board's 等你, however long the answer).
    const asked = ending ? plain(String(ending.text).split('\n').map((l) => l.trim()).filter((l) => l && !/^(```|~~~)/.test(l)).pop() || '') : '';
    return { said: plain(typedOf(list[last].text)), reply: answer ? plain(answer.text) : '', gist: ending ? gistOf(ending.text) : '', asked, waiting: !answer,
      lost: gone ? String(list[last].id || '') : '', cut: gone && Boolean(list[last].cut) };
  }

  const sameDay = (at, now) => new Date(at).toDateString() === new Date(now).toDateString();
  const JOB_TRAYS = { wait: 'wait', review: 'review', run: 'running' };

  /**
   * Where work handed over (lib/job.js) stands on the board at the top of the list: 'wait' on the person, 'review' to be
   * taken, 'running' by itself, 'taken' today (its tile closed); '' for any other conversation.
   */
  function jobTray(row, now = Date.now()) {
    if (row.job && !row.chat && JOB_TRAYS[row.job.state]) return JOB_TRAYS[row.job.state];
    // Spoken to again since, it is a conversation like any other: what it answers is not hidden under an old receipt.
    const again = row.unreadAt > 0 || atWork(row);
    return row.receipt && !row.job && !row.open && !again && sameDay(row.receipt.at, now) ? 'taken' : '';
  }

  /** A 健檢 (lib/checks.js), or its reviewer, with no tile: it has a page of its own, and waits there. */
  const ofChecks = (row) => Boolean(row.check || row.audit) && !row.open;

  /**
   * What a conversation needs of the person: 'ask' an answer (a permission, work handed over that stopped to ask, or an
   * answer 巡航 found to be waiting: lib/cruise.js), 'take' work done and to be taken, '' nothing.
   */
  function needOf(row) {
    if (row.asking > 0) return 'ask';
    if (ofChecks(row)) return '';
    const tray = jobTray(row);
    if (tray === 'wait') return 'ask';
    if (tray === 'review') return 'take';
    return row.cruise && row.cruise.state === 'wait' && row.open && !atWork(row) ? 'ask' : '';
  }

  /** Put away by 巡航 today, and not come back since. */
  const putAway = (row, now = Date.now()) => Boolean(row.cruise) && row.cruise.state === 'shut' && !row.open && !(row.unreadAt > 0) && !atWork(row) && sameDay(row.cruise.at, now);

  /** The one press a row of 等你 or 巡航收掉的 has: what it does, and its word. null for any other row. */
  function pressOf(row) {
    const need = needOf(row);
    if (need === 'take') return { act: 'take', word: '收下' };
    if (need === 'ask') return row.cruise && row.cruise.yes && !(row.asking > 0) ? { act: 'yes', word: '好' } : { act: 'open', word: '打開' };
    if (!putAway(row) || jobTray(row)) return null;
    return row.cruise.ask ? { act: 'also', word: '就做這個' } : { act: 'open', word: '開回來' };
  }

  /** A piece of work is called by what it is for; any other conversation by its name. */
  function nameOf(row) {
    const tray = jobTray(row);
    const goal = tray === 'taken' ? row.receipt.goal : tray ? row.job.goal : '';
    return goal || row.name || '';
  }

  /** A tile's own title: what its work is for while it has a piece of work in hand; an open tile never wears an old receipt. */
  const titleOf = (summary) => nameOf({ ...summary, open: true });

  /** Beside a tile's title, what its piece of work needs of the person: 等你, 待收 with the checks that held, or that it runs. */
  function badgeOf(summary) {
    const tray = jobTray({ ...summary, open: true });
    if (tray === 'wait') return { text: '等你', cls: 'wait' };
    if (tray === 'running') return { text: '交辦中', cls: 'run' };
    if (tray !== 'review') return { text: '', cls: '' };
    const done = Array.isArray(summary.job.done) ? summary.job.done : [];
    return { text: done.length ? `待收 ${done.filter((row) => row.ok).length}/${done.length} ✓` : '待收', cls: 'review' };
  }

  const minutesOf = (ms) => { const m = Math.floor((ms || 0) / 60000); return m < 1 ? '不到 1 分' : m < 60 ? `${m} 分` : `${Math.floor(m / 60)} 時 ${m % 60} 分`; };
  const ticks = (ok, n) => (n ? `${ok}/${n} ✓${n - ok ? ` · ${n - ok} ✗` : ''}` : '沒有逐條對照');

  /** Under a piece of work's name: the one thing it asks of the person, or that it needs nothing. */
  function jobLine(row, tray) {
    if (tray === 'taken') return `收下 · ${ticks(row.receipt.ok, row.receipt.n)} · 做了 ${minutesOf(row.receipt.workMs)}`;
    const job = row.job;
    if (tray === 'review') { const done = job.done || []; return `做完了 ${ticks(done.filter((one) => one.ok).length, done.length)} · 做了 ${minutesOf(job.workMs)}`; }
    if (tray === 'wait') { return row.asked ? `問：${row.asked}` : '它停下來等你'; }
    return `做了 ${minutesOf(job.workMs)}${job.auto ? ` · 自己接了 ${job.auto} 次` : ''}`;
  }

  /** The line under a name in the list. */
  function underline(row) {
    if (row.asking > 0) return '在問你，打開來回答';
    const tray = jobTray(row);
    if (tray) return jobLine(row, tray);
    if (row.mode === 'chat' || row.mode === 'relay') return '正在輸入…';
    if (needOf(row) === 'ask') return `問：${row.cruise.ask || row.asked}`;
    if (putAway(row)) return row.cruise.ask ? `它還問：${row.cruise.ask}` : row.cruise.result;
    if (row.waiting && row.said) return `你：${row.said}`;
    if (row.reply) return row.reply;
    return row.said ? `你：${row.said}` : '還沒有回覆';
  }

  function ago(at, now) {
    const minutes = Math.max(0, Math.floor((now - at) / 60000));
    if (minutes < 1) return '剛剛';
    if (minutes < 60) return `${minutes} 分`;
    if (minutes < 60 * 24) return `${Math.floor(minutes / 60)} 時`;
    return `${Math.floor(minutes / 1440)} 天`;
  }

  /** The letter on a conversation's face. */
  function faceOf(name) {
    // The first letter or digit: a name that begins with a bracket or a quote still gets a letter.
    const first = Array.from(String(name || '')).find((char) => /[\p{L}\p{N}]/u.test(char));
    return first ? first.toUpperCase() : '·';
  }

  const atWork = (row) => row.mode === 'chat' || row.mode === 'relay' || row.mode === 'pack';

  /**
   * 0 unread · 1 at work · 2 read: a tile, one kept in the background (begun from the list and not let go), or alive in a terminal · 3 closed · 4 a session no longer running
   * that Flaude has not been used with. A session in a terminal is ranked by its state like any other.
   */
  function rank(row) {
    if (row.unreadAt > 0) return 0;
    if (atWork(row)) return 1;
    if (row.kind === 'session') return row.live ? 2 : 4;
    return row.open || row.kept ? 2 : 3;
  }

  /** @param {string} [first] 'busy' sets the ones at work above the unread ones (the U panel's S) */
  function sortRows(rows, first) {
    const swap = first === 'busy' ? [1, 0, 2, 3, 4] : [0, 1, 2, 3, 4];
    const place = (row) => swap[rank(row)];
    return rows.slice().sort((a, b) => (place(a) - place(b)) || ((b.unreadAt || 0) - (a.unreadAt || 0)) || ((b.at || 0) - (a.at || 0)));
  }

  const TRAYS = [['wait', '等你'], ['running', '交辦在跑'], ['terminal', '終端機開著的'], ['unread', '沒讀的'], ['busy', '在跑'], ['read', '讀過的'], ['shut', '巡航收掉的'], ['taken', '今天收下的'], ['checks', '健檢'], ['closed', '已關閉']];
  const BOARD = ['wait', 'running'];

  /**
   * Open in a terminal and quiet there: Flaude can take it over (Enter, or all of them at once). An answer it gave there
   * was read there, whatever Flaude's dot says: it stays in this tray, its dot on it.
   */
  const inTerminal = (row) => row.kind !== 'draft' && row.kind !== 'new' && Boolean(row.live || row.outside) && !atWork(row);

  /** The list's two pages: what lives in Flaude, and what is open in a terminal (at work there or not), apart. */
  const pageOf = (row) => (row.kind !== 'draft' && row.kind !== 'new' && (row.live || row.outside) ? 'terminal' : 'flaude');

  /** Which tray of the list a row lies in: what needs the person first (needOf), then work that runs by itself, then what is open in a terminal. */
  function trayOf(row) {
    if (needOf(row)) return 'wait';
    if (ofChecks(row)) return 'checks';
    return jobTray(row) || (putAway(row) ? 'shut' : '') || (inTerminal(row) ? 'terminal' : ['unread', 'busy', 'read', 'closed', 'closed'][rank(row)]);
  }

  /** The list as trays, each with its name and its rows in order; an empty tray is left out. */
  function trays(rows, first) {
    const sorted = sortRows(rows, first);
    const named = (names) => names.map((name) => TRAYS.find(([one]) => one === name));
    const order = named(BOARD.concat(['terminal'], first === 'busy' ? ['busy', 'unread'] : ['unread', 'busy'], ['read', 'shut', 'taken', 'checks', 'closed']));
    return order.map(([name, title]) => ({ name, title, rows: sorted.filter((row) => trayOf(row) === name) })).filter((tray) => tray.rows.length > 0);
  }

  /** How many conversations wait on the person (needOf), how many other answers are new, and how many are at work. 健檢 are counted on their own page. */
  function inboxOf(rows) {
    return { waiting: rows.filter((row) => needOf(row)).length, unread: rows.filter((row) => row.unreadAt > 0 && !needOf(row) && !ofChecks(row)).length,
      busy: rows.filter((row) => !(row.unreadAt > 0) && atWork(row) && !ofChecks(row)).length };
  }

  const inboxParts = ({ unread = 0, busy = 0, waiting = 0 } = {}) => [waiting ? `等你 ${waiting}` : '', unread ? `${unread} 封新回覆` : '', busy ? `${busy} 個在跑` : ''].filter(Boolean);

  /** The same counts in words, the ones that are not 0: "等你 3 · 2 封新回覆 · 1 個在跑". */
  const inboxWords = (counts) => inboxParts(counts).join(' · ');

  /** The bar says the first of them only: what matters most now. The rest is in its tip. */
  const lampWords = (counts) => inboxParts(counts)[0] || '';

  /** The line over the list: how much waits. */
  function inboxLine(rows) {
    const words = inboxWords(inboxOf(rows));
    return words || '沒有在等你的';
  }

  /** The small word at the right of a row: how long ago its unread answer came, or where it is. */
  /**
   * Where it is: a terminal's claude by its window on the desktop (`where`, from lib/hyprwhere.js: 工作區 3・左),
   * one of Flaude's own tiles by Flaude's workspace. Nothing for one with no tile and no terminal.
   */
  function whereOf(row) {
    if (row.where && row.where.space) return `工作區 ${row.where.space}${row.where.side ? `・${row.where.side}` : ''}`;
    if (row.kind === 'conv' && row.open && !row.outside) return `Flaude 工作區 ${Number(row.space) || 1}`;
    return '';
  }

  function tagOf(row, now) {
    if (row.unreadAt > 0) return ago(row.unreadAt, now);
    if (atWork(row)) return row.asking > 0 ? '等你回答' : '在跑';
    if (row.live || row.outside) return '終端機';
    // With every tile on one workspace its name says nothing: when it was last touched says more.
    if (row.open) return row.oneSpace ? ago(row.at, now) : row.spaceLabel || `工作區 ${Number(row.space) || 1}`;
    return row.kept ? '背景' : ago(row.at, now);
  }

  /** Tab: the next one that waits for him or has a new answer, after the chosen row, going round the list; '' when there is none. */
  function nextUnread(rows, chosenId) {
    const at = rows.findIndex((row) => row.id === chosenId);
    const round = rows.slice(at + 1).concat(rows.slice(0, Math.max(0, at)));
    const found = round.find((row) => needOf(row) || row.unreadAt > 0);
    return found ? found.id : '';
  }

  return { plain, typedOf, previewOf, underline, jobTray, needOf, pressOf, lampWords, nameOf, titleOf, badgeOf, inTerminal, pageOf, BOARD, ago, faceOf, rank, sortRows, trayOf, trays, inboxOf, inboxWords, inboxLine, tagOf, whereOf, nextUnread, atWork };
});
