/**
 * The 交辦卡: in the tile work was handed over from, where that work stands. Its 做完是 as boxes ticked as the work
 * says each is met (進度：✓ N, lib/job.js), a bar for how far, 等你 when it asks, and when done the card in plain words
 * with 收下 (which takes it and closes the tile beside). A click on the card goes to the tile doing the work.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.FlaudeHanded = api;
})(typeof self !== 'undefined' ? self : this, function () {
  const esc = (text) => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const WORDS = { run: '在跑', wait: '等你', review: '做完了', taken: '收下了', ended: '結束了' };

  /** Which of its 做完是 are met: by the 做完： at its end when there is one, else by the 進度 lines so far. */
  function ticksOf(item) {
    const criteria = item.criteria || [];
    if (item.done && item.done.length) return criteria.map((_, i) => (item.done[i] ? item.done[i].ok : false));
    const met = new Set(item.progress || []);
    return criteria.map((_, i) => met.has(i + 1));
  }

  function html(item) {
    const state = WORDS[item.state] ? item.state : 'run';
    const criteria = item.criteria || [];
    const ticks = ticksOf(item);
    const met = ticks.filter(Boolean).length;
    const pct = criteria.length ? Math.round((met / criteria.length) * 100) : state === 'review' || state === 'taken' ? 100 : 0;
    const rows = criteria.length
      ? criteria.map((text, i) => `<li class="${ticks[i] ? 'ok' : ''}"><i>${ticks[i] ? '✓' : ''}</i><span>${esc(text)}</span></li>`).join('')
      : '<li class="wait"><i></i><span>它正在寫「做完是」…</span></li>';
    const card = item.card ? ['what', 'feel', 'todo'].map((key, i) => (item.card[key]
      ? `<div class="hd-cr${key === 'todo' && root_owes(item.card) ? ' todo' : ''}"><b>${['改了什麼', '感覺得到', '要你做'][i]}</b><span>${esc(item.card[key])}</span></div>` : '')).join('') : '';
    const take = state === 'review' ? `<button type="button" class="hd-take" data-to="${esc(item.to)}">收下</button>` : '';
    return `<div class="hd s-${state}" data-to="${esc(item.to)}" tabindex="0">`
      + `<div class="hd-h"><span class="hd-k">交辦</span><b>${esc(item.goal || item.name || '')}</b>`
      + `<span class="hd-s">${WORDS[state]}${criteria.length ? ` ${met}/${criteria.length}` : ''}</span></div>`
      + `<div class="hd-bar"><i style-w="${pct}"></i></div><ol class="hd-l">${rows}</ol>`
      + (card ? `<div class="hd-card">${card}</div>` : '')
      + `<div class="hd-f"><span>${state === 'taken' || state === 'ended' ? '' : '點一下跳到那格'}</span>${take}</div></div>`;
  }

  // What is the person's to do (public/checkface.js), where that is loaded.
  function root_owes(card) {
    const face = typeof self !== 'undefined' && self.FlaudeCheckFace;
    return face ? face.owesTodo(card) : Boolean(card && card.todo);
  }

  /** Bars are set by script: the page's CSP lets no style be written in the markup. */
  function fill(node) {
    node.querySelectorAll('.hd-bar i[style-w]').forEach((bar) => { bar.style.width = `${Number(bar.getAttribute('style-w')) || 0}%`; });
  }

  return { html, ticksOf, fill, WORDS };
});
