/**
 * One line that says what a strange word means, shown under it while the mouse is on it or it has the keyboard's
 * focus: 行李, 回合, the permission word, the day on the bar, the words of a hand-off. An element asks for it
 * with data-tip="<key>" (or its own words in data-tip-text). Runs in the page; the words are tested.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.FlaudeTip = api;
})(typeof self !== 'undefined' ? self : this, function () {
  const HELP_WORDS = {
    bag: '行李：每說一句 Claude 都要重讀的字。越多越慢、越吃額度，太多時會自己接力到新的一場。',
    turns: '回合：你說一句、它做完一次，算一個回合。',
    pm: '權限：自動是它自己判斷要不要問你。Shift+Tab 換成每次都問、改檔不問、只規劃。',
    day: '今天：你在場多久，和今天寫下的結果做完幾個（Alt+J 寫下）。',
    carried: '帶過來的只有整理好的交接，不是整段對話，所以新的那一格很輕。',
  };

  /** Shows the line under whatever asks for it, on hover and on keyboard focus; one element for the whole page. */
  function attach(doc) {
    const tip = doc.createElement('div');
    tip.id = 'tip';
    tip.setAttribute('role', 'tooltip');
    tip.hidden = true;
    doc.body.appendChild(tip);
    const wordsOf = (el) => el.dataset.tipText || HELP_WORDS[el.dataset.tip] || '';
    function show(el) {
      const words = wordsOf(el);
      if (!words) return;
      tip.textContent = words;
      tip.hidden = false;
      const box = el.getBoundingClientRect();
      const width = tip.offsetWidth;
      const left = Math.max(8, Math.min(box.left, doc.documentElement.clientWidth - width - 8));
      const below = box.bottom + 6 + tip.offsetHeight < doc.documentElement.clientHeight;
      tip.style.left = `${left}px`;
      tip.style.top = `${below ? box.bottom + 6 : box.top - tip.offsetHeight - 6}px`;
    }
    const hide = () => { tip.hidden = true; };
    const asker = (event) => (event.target.closest ? event.target.closest('[data-tip],[data-tip-text]') : null);
    doc.addEventListener('mouseover', (event) => { const el = asker(event); if (el) show(el); else hide(); });
    doc.addEventListener('focusin', (event) => { const el = asker(event); if (el) show(el); else hide(); });
    doc.addEventListener('focusout', hide);
    doc.addEventListener('keydown', hide, true);
  }

  return { HELP_WORDS, attach };
});
