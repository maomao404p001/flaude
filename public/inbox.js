/**
 * The list as an inbox, after the U panel: the order is settled when the list is brought up and held
 * while it is up, so nothing moves from under the row being looked at. A row's lamp follows its
 * conversation at once; its place changes only when the conversation goes to work or stops. Also what
 * the list says about a sentence on its way, and when the page speaks up about work that has ended.
 * Pure: the page (list.js, client.js) and the tests use the same code.
 */
(function (root, factory) {
  const api = factory(typeof module === 'object' && module.exports ? require('./preview.js') : root.FlaudePreview);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.FlaudeInbox = api;
})(typeof self !== 'undefined' ? self : this, function (Preview) {
  const { trayOf, atWork, titleOf, needOf } = Preview;
  const TITLES = { wait: '等你', running: '交辦在跑', terminal: '終端機開著的', unread: '沒讀的', busy: '在跑', read: '讀過的', shut: '巡航收掉的', taken: '今天收下的', checks: '健檢', closed: '已關閉' };
  // First, whatever the order: what waits on the person, then work handed over that runs by itself.
  const BOARD = ['wait', 'running'];
  // Left out until asked for: what is closed, and the 健檢, which have a page of their own.
  const ASIDE = ['checks', 'closed'];
  const LAST = ['read', 'shut', 'taken'].concat(ASIDE);
  // Then what is open in a terminal, for taking over: as much the person's to act on as the board.
  const NAMES = BOARD.concat(['terminal', 'busy', 'unread'], LAST);
  /** No row moves until the keys have been still this long. */
  const HOLD_MS = 2500;
  /** Said and not taken up this long after: it likely never arrived. */
  const LOST_MS = 20000;
  /** A turn at least this long has been turned away from: its end is worth saying. */
  const WORTH_MS = 8000;

  // One order, on the desk and on the phone: the board, at work, then the answers, then the rest.
  const traysIn = () => NAMES;

  /** Within a tray: the newest answer first; in 等你 the questions before what is to be taken; the rest, the most recently touched first. */
  function within(tray, a, b) {
    if (tray === 'unread') return (b.unreadAt || b.at || 0) - (a.unreadAt || a.at || 0);
    if (tray === 'wait' && needOf(a) !== needOf(b)) return needOf(a) === 'ask' ? -1 : 1;
    return (b.at || 0) - (a.at || 0);
  }

  /**
   * The order as the list is brought up.
   * @param {object[]} rows  @param {string} [first] no longer used: there is one order
   * @returns {{order:string[], tray:Object<string,string>}}
   */
  function arrange(rows, first) {
    const names = traysIn(first);
    const placed = rows.map((row, index) => ({ row, index, tray: trayOf(row) }));
    const sorted = placed.slice().sort((a, b) => (names.indexOf(a.tray) - names.indexOf(b.tray)) || within(a.tray, a.row, b.row) || (a.index - b.index));
    return { order: sorted.map((one) => one.row.id), tray: Object.fromEntries(sorted.map((one) => [one.row.id, one.tray])) };
  }

  /**
   * The order after the conversations changed: a row changes tray only by going to work or stopping,
   * and then stands first in its new tray (it is the newest there); one that is new stands first in its own;
   * the rest keep their places.
   * @returns the same object when nothing moved
   */
  function resettle(settled, rows) {
    const now = rows.map((row) => {
      const was = settled.tray[row.id];
      if (!was) return { id: row.id, tray: trayOf(row), at: -Infinity };
      // Out of the closed tray when something came of it, even if its going to work was never seen: it would be hidden with an answer waiting.
      const here = trayOf(row);
      // A piece of work moves as soon as what it needs changes: it is the board's whole point.
      const board = [was, here].some((tray) => BOARD.includes(tray) || ['shut', 'taken', 'checks', 'terminal'].includes(tray));
      const moved = board ? here !== was : (was === 'busy') !== atWork(row) || (was === 'closed' && here === 'unread');
      return { id: row.id, tray: moved ? trayOf(row) : was, at: moved ? -Infinity : settled.order.indexOf(row.id) };
    });
    const same = now.length === settled.order.length && now.every((one) => settled.tray[one.id] === one.tray);
    if (same) return settled;
    const sorted = now.map((one, index) => ({ ...one, index })).sort((a, b) => (a.at - b.at) || (a.index - b.index));
    return { order: sorted.map((one) => one.id), tray: Object.fromEntries(sorted.map((one) => [one.id, one.tray])) };
  }

  /**
   * The trays as they are drawn: each with its name, its title and its rows in the settled order.
   * The closed ones are left out until asked for, unless nothing else is there or something is being looked for.
   * @param {{first?:string, withClosed?:boolean, looking?:boolean, keep?:string}} opts keep: the chosen row, shown whatever its tray
   * @returns {Array<{name:string,title:string,rows:object[]}> & {hidden:number}} hidden: how many closed ones were left out
   */
  function lay(settled, rows, opts = {}) {
    const placeOf = (row) => { const at = settled.order.indexOf(row.id); return at === -1 ? Infinity : at; };
    const trayNow = (row) => settled.tray[row.id] || trayOf(row);
    const ordered = rows.slice().sort((a, b) => placeOf(a) - placeOf(b));
    const aside = (row) => ASIDE.includes(trayNow(row));
    const open = ordered.filter((row) => !aside(row));
    const all = opts.withClosed || opts.looking || open.length === 0;
    const shown = all ? ordered : ordered.filter((row) => !aside(row) || row.id === opts.keep);
    const trays = traysIn(opts.first).map((name) => ({ name, title: TITLES[name], rows: shown.filter((row) => trayNow(row) === name) }))
      .filter((tray) => tray.rows.length > 0);
    return Object.assign(trays, { hidden: ordered.length - shown.length });
  }

  const folderName = (cwd) => String(cwd || '').replace(/[\\/]+$/, '').split(/[\\/]/).pop() || '';
  /** The project a conversation is about: its folder (the whole path: two `api` folders are two projects), or the chats. */
  const projectKey = (row) => (row.chat ? 'chat:' : `dir:${String(row.cwd || '').replace(/[\\/]+$/, '').toLowerCase()}`);
  /** What the project is called on its tray: the folder's own name, or 聊天. */
  const projectOf = (row) => (row.chat ? '聊天' : folderName(row.cwd) || '其他');
  const newest = (row) => Math.max(row.unreadAt || 0, row.at || 0);

  /**
   * Ctrl+K G: the trays after the board, as one tray a project — what is said about one project together, the
   * project last heard from first; inside, the unread first. The board, 今天收下的 and the closed tray stay as they are.
   * @param {Array<{name:string,title:string,rows:object[]}>} laid from lay()
   */
  function groupByProject(laid) {
    const keep = (tray) => BOARD.includes(tray.name) || ['terminal', 'shut', 'taken'].concat(ASIDE).includes(tray.name);
    const loose = laid.filter((tray) => !keep(tray)).flatMap((tray) => tray.rows);
    const keys = [...new Set(loose.map(projectKey))];
    const groups = keys.map((key) => {
      const rows = loose.filter((row) => projectKey(row) === key)
        .sort((a, b) => ((b.unreadAt > 0) - (a.unreadAt > 0)) || (newest(b) - newest(a)));
      const unread = rows.filter((row) => row.unreadAt > 0).length;
      const name = projectOf(rows[0]);
      return { name: `project:${key}`, title: unread ? `${name} · ${unread} 沒讀` : name, rows, at: Math.max(...rows.map(newest)) };
    }).sort((a, b) => b.at - a.at).map(({ at, ...tray }) => tray);
    return laid.filter((tray) => BOARD.includes(tray.name) || tray.name === 'terminal').concat(groups, laid.filter((tray) => ['shut', 'taken'].concat(ASIDE).includes(tray.name)));
  }

  /**
   * Ctrl+K C: what of the chosen row's project can be put away — its conversations with a tile or in the background
   * that are not at work, not asking, and hold no piece of work that is not finished with.
   */
  function tidyOf(rows, chosen) {
    if (!chosen || chosen.kind !== 'conv') return [];
    const project = projectKey(chosen);
    // At work counts a command of the person's own still running (!npm run dev) and anything left in the background.
    return rows.filter((row) => row.kind === 'conv' && (row.open || row.kept) && projectKey(row) === project && !atWork(row)
      && !(row.asking > 0) && !row.job && !row.shell && !(row.tasks > 0));
  }

  /**
   * Where a sentence said from the list stands.
   * @param {null|{id:string, at:number}} pending the last thing said from the list and not yet seen taken up
   * @param {object|null} row the chosen row  @param {number} now
   * @returns {''|'sending'|'working'|'lost'|'cut'} lost: it never arrived; cut: a restart stopped its round. Both are said again by Enter alone.
   */
  function sendState(pending, row, now) {
    if (!row) return '';
    if (atWork(row)) return 'working';
    // The server's own record (lib/store.js): it holds for as long as the sentence has not been said again.
    if (row.lost) return row.cut ? 'cut' : 'lost';
    if (!pending || pending.id !== row.id) return '';
    return now - pending.at > LOST_MS ? 'lost' : 'sending';
  }

  /** The words over the line for that. */
  /** The one confirm before a terminal's copy is ended; at work there, it is asked a second time. */
  const takeLine = (again) => (again ? '它在終端機那邊還在跑，接過來會中斷那一輪。再按一次 Enter 才接　Esc 取消'
    : '終端機那份會停，對話在這裡繼續。Enter 確定　Esc 取消');

  function sendLine(state, name) {
    if (state === 'sending') return '送出中…';
    if (state === 'working') return `● ${name} 在跑…`;
    if (state === 'cut') return 'Flaude 重新啟動時這一輪被打斷了，按 Enter 把那句再送一次';
    return state === 'lost' ? '好像沒送到，按 Enter 再送一次' : '';
  }

  /**
   * Several at work at once, and now the last of them has stopped: said once, unless the list is up.
   * @param {{most:number}} state  @param {number} busy how many are at work now  @param {boolean} listUp
   * @returns {{state:{most:number}, say:string}}
   */
  function fleetStep(state, busy, listUp) {
    if (busy > 0) return { state: { most: Math.max(state.most, busy) }, say: '' };
    const say = state.most >= 2 && !listUp ? `全部跑完了：剛才同時在跑的 ${state.most} 個對話都停了。Alt+U 看結果。` : '';
    return { state: { most: 0 }, say };
  }

  /** Is one conversation's turn ending worth a notice of its own? Only a long turn, in a tile that is not the one in use. */
  function worthTelling({ worked, focused, open }) {
    return Boolean(open) && !focused && worked >= WORTH_MS;
  }

  /**
   * One conversation's summary as it comes in: when its turn began is remembered, and its end is said if worth it.
   * @param {Object<string, number>} since conversation → when it went to work
   * @param {object} summary  @param {number} now  @param {string} focusId the tile in use ('' when the page is not looked at)
   * @returns {{since:Object<string, number>, say:string}}
   */
  function turnStep(since, summary, now, focusId) {
    const began = since[summary.id];
    if (atWork(summary)) return { since: began ? since : { ...since, [summary.id]: now }, say: '' };
    if (!began) return { since, say: '' };
    const { [summary.id]: gone, ...rest } = since;
    const worth = worthTelling({ worked: now - began, focused: focusId === summary.id, open: summary.open });
    return { since: rest, say: worth ? `Claude 做完了：${titleOf(summary)} · ${summary.spaceLabel || `工作區 ${Number(summary.space) || 1}`}` : '' };
  }

  /** What the list's line says before anything is typed: what Enter will do with this row. @param {string} state from sendState */
  function lineHint(row, state) {
    if (state === 'sending') return '送出中…';
    if (!row) return '';
    if (row.kind === 'project') return '打「全幹」Enter：每個專案的健檢全排下去';
    if (state === 'lost') return '剛剛那句好像沒送到，按 Enter 再送一次';
    if (state === 'cut') return '那一輪被重新啟動打斷了，按 Enter 把那句再送一次';
    if (row.kind === 'draft') return row.fork ? '接著想聊什麼？　留空按 Enter 改開成一格' : '第一句要問什麼？　留空按 Enter 改開成一格';
    if (row.kind === 'new') return '按 Enter 在這個資料夾開一格做事';
    if (row.live || row.outside) return '它開在終端機裡。Enter 接過來在這裡聊（打了字就一起送）　Alt+B 分一場出來';
    if (row.kind === 'conv' && row.open) return '跟它說…　留空按 Enter 前往';
    if (row.kind === 'conv' && (row.alive || row.kept)) return '跟它說…　留空按 Enter 開一格看它';
    return '跟它說就把它接回來…　留空按 Enter 開成一格';
  }

  /**
   * What the list says where its rows would be when it has none. Brought up before the server has answered
   * it has nothing to show yet, which is not the same as there being nothing: "沒有符合的對話" stood there
   * for as long as the conversations took to read.
   * @param {boolean} read the server has said what there is, this time the list is up
   */
  const emptyLine = (read) => (read ? '沒有符合的對話' : '讀取對話中…');

  return { groupByProject, tidyOf, projectOf, arrange, resettle, lay, sendState, sendLine, takeLine, lineHint, emptyLine, fleetStep, worthTelling, turnStep, HOLD_MS, LOST_MS, WORTH_MS, TITLES };
});
