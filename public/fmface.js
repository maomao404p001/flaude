/**
 * The words of the file manager (public/filesheet.js, lib/manager.js): sizes, ages, git state, the top line.
 * Shared with the tests, so plain functions only.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.FlaudeFmFace = api;
})(typeof self !== 'undefined' ? self : this, function () {
  const DAY = 24 * 3600 * 1000;
  const UNTOUCHED_DAYS = 90;
  const UNITS = ['B', 'KB', 'MB', 'GB', 'TB'];

  function bytes(n) {
    let value = Number(n) || 0;
    let unit = 0;
    while (value >= 1024 && unit < UNITS.length - 1) { value /= 1024; unit += 1; }
    return unit === 0 ? `${value} B` : `${value.toFixed(1)} ${UNITS[unit]}`;
  }

  /** How long ago, in the largest unit that fits; '' for never. */
  function ago(at, now) {
    if (!at) return '';
    const minutes = Math.max(0, Math.round((now - at) / 60000));
    if (minutes < 60) return `${minutes} 分鐘前`;
    if (minutes < 60 * 24) return `${Math.round(minutes / 60)} 小時前`;
    const days = Math.round(minutes / 60 / 24);
    return days < 60 ? `${days} 天前` : `${Math.round(days / 30)} 個月前`;
  }

  function gitWords(git) {
    if (!git) return '…';
    if (git.none) return '不是 git';
    if (git.error) return 'git 讀不到';
    const parts = [git.branch || '?'];
    if (git.dirty) parts.push(`${git.dirty} 改`);
    const moved = [git.ahead ? `↑${git.ahead}` : '', git.behind ? `↓${git.behind}` : ''].filter(Boolean).join(' ');
    if (moved) parts.push(moved);
    if (!git.remote) parts.push('沒有遠端');
    return parts.join(' · ');
  }

  function sizeWords(size) {
    if (!size) return '…';
    const heavy = (size.heavy || []).map((one) => `${one.name} ${bytes(one.bytes)}`);
    return `${bytes(size.bytes)}${size.done ? '' : '…'}${heavy.length ? ` · ${heavy.join(' · ')}` : ''}`;
  }

  const untouched = (row, now) => !row.touched || now - row.touched > UNTOUCHED_DAYS * DAY;

  const keyOf = (cwd) => String(cwd).toLowerCase().replace(/[\\/]+$/, '');
  /** A row standing inside another row's folder: its bytes are already in that one's. */
  function inside(row, rows) {
    const mine = keyOf(row.cwd);
    return rows.some((other) => { const theirs = keyOf(other.cwd); return mine.length > theirs.length && mine.startsWith(theirs) && /[\\/]/.test(mine[theirs.length]); });
  }

  /**
   * "12 個專案 · 3 個 90 天沒動 · 共 4.2 GB 以上 · 量了 8 / 12 · 剩 80.1 GB": the total is "以上" (at least) and
   * the progress shows while some are still being measured, so a long first pass reads as progress.
   */
  function topLine(rows, free, now) {
    const outer = rows.filter((row) => !inside(row, rows));
    const total = outer.reduce((sum, row) => sum + (row.size ? row.size.bytes : 0), 0);
    const measured = rows.filter((row) => row.size && row.size.done).length;
    const partial = measured < rows.length;
    const left = Object.values(free || {}).reduce((sum, n) => sum + n, 0);
    return [`${rows.length} 個專案`, `${rows.filter((row) => untouched(row, now)).length} 個 ${UNTOUCHED_DAYS} 天沒動`]
      .concat(total ? [`共 ${bytes(total)}${partial ? ' 以上' : ''}`] : [])
      .concat(partial ? [`量了 ${measured} / ${rows.length}`] : [])
      .concat(left ? [`剩 ${bytes(left)}`] : []).join(' · ');
  }

  /** Rows whose name or folder holds what was typed, case aside. */
  function filterRows(rows, typed) {
    const words = String(typed || '').trim().toLowerCase();
    if (!words) return rows;
    return rows.filter((row) => row.name.toLowerCase().includes(words) || row.cwd.toLowerCase().includes(words));
  }

  /**
   * What stands where the rows would: listing until the server has answered once; then, on a machine with no
   * project at all, that there is none and where one is made, since an empty sheet that still says "listing"
   * reads as stuck.
   */
  function noneWords({ loaded, total }) {
    if (!loaded) return '正在列專案…';
    return total ? '沒有符合的專案' : '這台電腦還沒有專案。在聊天裡按 Alt+G，選「開新專案」，就有第一個。';
  }

  return { bytes, ago, gitWords, sizeWords, topLine, filterRows, untouched, noneWords, UNTOUCHED_DAYS };
});
