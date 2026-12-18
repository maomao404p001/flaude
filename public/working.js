/**
 * What a tile at work says and shows. The working line is pinned above the input, in view however far the
 * thread is scrolled: the step happening now in the person's words, the seconds, and Esc to stop. The frame
 * carries the motion (style.css, .glow): at work it moves in the tile's colour; waiting on the person it
 * is steady in the asking colour.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.FlaudeWorking = api;
})(typeof self !== 'undefined' ? self : this, function () {
  // Longer descriptions are cut: the line is one row in the narrowest tile.
  const MAX = 90;
  const cut = (text) => (text.length > MAX ? `${text.slice(0, MAX - 1)}…` : text);

  const atWork = (summary) => Boolean(summary) && summary.mode !== 'idle';

  /** The step Claude is on: the last tool line still without a result, not counting a question's own. */
  function runningTool(items) {
    const last = items.filter((item) => item.kind === 'tool' && !item.asked && !item.own).pop();
    return last && last.result === undefined ? last : null;
  }

  /** @returns {{words:string, stop:boolean}|null} null when the tile is not at work */
  function workingOf(summary, items) {
    if (!atWork(summary)) return null;
    if (summary.asking) return { words: 'Claude 在等你回答', stop: false };
    if (summary.doing === 'compacting') return { words: '正在壓縮這場對話', stop: true };
    if (summary.mode === 'relay') return { words: '正在接力到新的一場', stop: true };
    if (summary.mode === 'pack') return { words: summary.chat ? '正在整理要帶去做事的重點' : '正在背後整理這場對話', stop: true };
    const step = runningTool(items);
    if (step) return { words: cut(step.summary ? `${step.name} · ${step.summary}` : step.name), stop: true };
    const last = items.filter((item) => !(item.kind === 'tool' && item.asked)).pop();
    const words = !last || last.kind === 'user' ? 'Claude 正在想' : last.kind === 'tool' ? 'Claude 正在做事' : 'Claude 正在輸入';
    return { words, stop: true };
  }

  /** 'work', 'ask' (waiting on the person: steady), or '' (still). */
  function frameState(summary) {
    if (!atWork(summary)) return '';
    return summary.asking ? 'ask' : 'work';
  }

  return { workingOf, frameState };
});
