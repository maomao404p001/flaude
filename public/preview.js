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
    return { said: plain(typedOf(list[last].text)), reply: answer ? plain(answer.text) : '', gist: ending ? gistOf(ending.text) : '', waiting: !answer,
      lost: gone ? String(list[last].id || '') : '', cut: gone && Boolean(list[last].cut) };
  }

  /** The line under a name in the list. */
  function underline(row) {
    if (row.mode === 'chat' || row.mode === 'relay') return '正在輸入…';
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

  const TRAYS = [['unread', '沒讀的'], ['busy', '在跑'], ['read', '讀過的'], ['closed', '已關閉']];

  /** Which tray of the list a row lies in. */
  function trayOf(row) {
    return ['unread', 'busy', 'read', 'closed', 'closed'][rank(row)];
  }

  /** The list as trays, each with its name and its rows in order; an empty tray is left out. */
  function trays(rows, first) {
    const sorted = sortRows(rows, first);
    const order = first === 'busy' ? [TRAYS[1], TRAYS[0], TRAYS[2], TRAYS[3]] : TRAYS;
    return order.map(([name, title]) => ({ name, title, rows: sorted.filter((row) => trayOf(row) === name) })).filter((tray) => tray.rows.length > 0);
  }

  /** How many answers wait unread, and how many conversations are at work. */
  function inboxOf(rows) {
    return { unread: rows.filter((row) => row.unreadAt > 0).length, busy: rows.filter((row) => !(row.unreadAt > 0) && atWork(row)).length };
  }

  /** The line over the list: how much waits. */
  function inboxLine(rows) {
    const { unread, busy } = inboxOf(rows);
    const bits = [unread ? `${unread} 封新回覆` : '', busy ? `${busy} 個在跑` : ''].filter(Boolean);
    return bits.length ? `對話 · ${bits.join(' · ')}` : '對話';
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

  /** Tab: the next answer not yet read after the chosen row, going round the list; '' when there is none. */
  function nextUnread(rows, chosenId) {
    const at = rows.findIndex((row) => row.id === chosenId);
    const round = rows.slice(at + 1).concat(rows.slice(0, Math.max(0, at)));
    const found = round.find((row) => row.unreadAt > 0);
    return found ? found.id : '';
  }

  return { plain, typedOf, previewOf, underline, ago, faceOf, rank, sortRows, trayOf, trays, inboxOf, inboxLine, tagOf, whereOf, nextUnread, atWork };
});
