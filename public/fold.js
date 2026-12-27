/**
 * The process folds, the result stands. When a turn is done, each run of two or more of its tool lines is
 * hidden behind one quiet line that says what was done ("查了 2 處 · 改了 3 個檔 · 跑了 2 次測試"); a test
 * bar among them stays in sight. A click on the line (or Enter on it) opens the run again. While the last
 * turn is at work nothing in it is folded: the step running now is always shown whole.
 */
(function (root, factory) {
  const inNode = typeof module === 'object' && module.exports;
  const api = factory(inNode ? require('./live.js') : root.FlaudeLive, inNode ? require('./still.js') : root.FlaudeStill);
  if (inNode) module.exports = api;
  else root.FlaudeFold = api;
})(typeof self !== 'undefined' ? self : this, function (live, still) {
  const READS = ['Read', 'Grep', 'Glob', 'LS', 'WebFetch', 'WebSearch', 'NotebookRead'];
  const COMMANDS = ['Bash', 'PowerShell'];
  const MIN_RUN = 2;
  const escape = (text) => String(text).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

  // The person's own command and a picture Claude drew are results to see, not process to fold.
  const stands = (item) => item.own || Boolean(item.html);
  const hidden = (item) => item.asked === true;

  /** "查了 2 處 · 改了 2 個檔 · 跑了 2 次測試 · 跑了 1 個指令" for a run of tool items. */
  function wordsOf(run) {
    const shown = run.filter((item) => !hidden(item));
    const reads = shown.filter((item) => READS.includes(item.name)).length;
    const files = new Set(shown.filter((item) => item.diff).map((item) => item.diff.file)).size;
    const tests = shown.filter((item) => item.run).length;
    const commands = shown.filter((item) => COMMANDS.includes(item.name) && !item.run).length;
    const others = shown.length - reads - shown.filter((item) => item.diff).length - tests - commands;
    return [reads && `查了 ${reads} 處`, files && `改了 ${files} 個檔`, tests && `跑了 ${tests} 次測試`,
      commands && `跑了 ${commands} 個指令`, others && `用了 ${others} 個工具`].filter(Boolean).join(' · ');
  }

  function foldOf(run) {
    return {
      first: run[0].id,
      ids: run.map((item) => item.id),
      keep: run.filter((item) => item.run).map((item) => item.id),
      words: wordsOf(run),
      steps: run.filter((item) => !hidden(item)).length,
      bad: run.filter((item) => item.isError && !hidden(item)).length,
      took: run.reduce((sum, item) => sum + (item.took > 0 ? item.took : 0), 0),
    };
  }

  /** The runs of tool lines in one turn. @param {number} min a shorter run stands as it is */
  function runsOf(turn, min) {
    const runs = [];
    let current = [];
    const close = () => { if (current.filter((item) => !hidden(item)).length >= min) runs.push(current); current = []; };
    turn.forEach((item) => {
      if (item.kind === 'tool' && !stands(item)) current = current.concat(item);
      else close();
    });
    close();
    return runs;
  }

  /**
   * @param {object[]} items  the thread, oldest first
   * @param {boolean} busy  the last turn is still at work
   * @param {{min?:number, going?:boolean}} [how]  going: the turn at work folds too, all but the step it is at (the phone,
   *   where a screen holds a few lines)
   * @returns {{first:string, ids:string[], keep:string[], words:string, bad:number, took:number}[]}
   */
  function foldPlan(items, busy, { min = MIN_RUN, going = false } = {}) {
    const starts = items.map((item, i) => (item.kind === 'user' ? i : -1)).filter((i) => i >= 0);
    const bounds = [0].concat(starts).concat(items.length);
    const turns = bounds.slice(1).map((end, i) => items.slice(bounds[i], end)).filter((turn) => turn.length);
    const now = busy ? turns[turns.length - 1] || [] : [];
    const last = now[now.length - 1];
    const past = !going ? [] : last && last.kind === 'tool' ? now.slice(0, -1) : now;
    return (busy ? turns.slice(0, -1).concat([past]) : turns).flatMap((turn) => runsOf(turn, min)).map(foldOf);
  }

  function foldHtml(fold, open) {
    const bad = fold.bad ? `<span class="fbad">${fold.bad} 個沒成功</span>` : '';
    const took = live.tookText(fold.took);
    return `<button class="foldline${open ? ' open' : ''}" data-fold="${escape(fold.first)}" type="button"><span class="fw">${escape(fold.words)}</span>${bad}`
      + `${took ? `<span class="ft">${took}</span>` : ''}${open ? '<span class="fo">收起</span>' : ''}</button>`;
  }

  /** Ctrl+O: with any fold open, all close; with none, all open. */
  function nextOpened(opened, firsts) {
    return opened.size ? new Set() : new Set(firsts);
  }

  /**
   * Keeps a thread's folds in step with its items: rows hidden or kept to their test bar, and one line before
   * each folded run. What the person opened stays open.
   * @param {{min?:number, going?:boolean, words?:(fold:object)=>string}} [how]  as foldPlan's; words: what a fold's line says
   */
  function createFolds(thread, { words, ...how } = {}) {
    let opened = new Set();
    let plan = [];
    let drawn = '';

    function draw() {
      const rowOf = (id) => thread.querySelector(`:scope > [data-id="${CSS.escape(id)}"]`);
      const wanted = new Set(plan.map((fold) => fold.first));
      thread.querySelectorAll(':scope > .foldline').forEach((line) => { if (!wanted.has(line.dataset.fold)) line.remove(); });
      thread.querySelectorAll(':scope > .folded, :scope > .barkeep').forEach((row) => row.classList.remove('folded', 'barkeep'));
      plan.forEach((fold) => {
        // A run whose beginning is not drawn yet (a long thread draws its end first) has its line over what is.
        const first = fold.ids.map(rowOf).find(Boolean);
        if (!first) return;
        const open = opened.has(fold.first);
        const html = foldHtml(fold, open);
        const line = thread.querySelector(`:scope > .foldline[data-fold="${CSS.escape(fold.first)}"]`);
        if (!line) first.insertAdjacentHTML('beforebegin', html);
        else {
          if (line.nextElementSibling !== first) thread.insertBefore(line, first);
          if (line.outerHTML !== html) line.outerHTML = html;
        }
        if (open) return;
        fold.ids.forEach((id) => {
          const row = rowOf(id);
          if (row) row.classList.add(fold.keep.includes(id) ? 'barkeep' : 'folded');
        });
      });
    }

    /** Draws again only when what is folded changed; a reply streaming in costs a string compare. */
    function apply(items, busy, force) {
      plan = foldPlan(items, busy, how).map((fold) => (words ? { ...fold, words: words(fold) } : fold));
      const key = JSON.stringify(plan) + [...opened].join();
      if (key === drawn && !force) return;
      drawn = key;
      draw();
    }

    thread.addEventListener('click', (event) => {
      const line = event.target.closest('.foldline');
      if (!line) return;
      const id = line.dataset.fold;
      opened = new Set(opened.has(id) ? [...opened].filter((one) => one !== id) : [...opened, id]);
      redraw();
    });

    /**
     * Folded or opened by hand: the lines brought back stand as they were, their ticks do not settle again
     * (public/still.js). Only those lines: what is moving elsewhere in the thread goes on.
     */
    function redraw() {
      const away = Array.from(thread.querySelectorAll(':scope > .folded, :scope > .barkeep'));
      drawn = '';
      draw();
      away.forEach((row) => still.settle(row));
    }

    function toggleAll() {
      opened = nextOpened(opened, plan.map((fold) => fold.first));
      redraw();
    }

    return { apply, toggleAll };
  }

  return { foldPlan, foldHtml, createFolds, nextOpened };
});
