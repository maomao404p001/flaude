/**
 * 打勾就去做, in a tile: under an answer that ends by asking, a button that has the conversation list what is not
 * done yet (lib/trywork.js); the list as a card in the thread, ticked with the number keys or a click; Enter on an
 * empty line sends the ticked ones off, each to a copy of the project. What comes back is in 今天 (Alt+J).
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.FlaudePicks = api;
})(typeof self !== 'undefined' ? self : this, function () {
  const escape = (text) => String(text).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  // An answer that leaves something to be decided or done, by its last paragraph.
  const LEFT = /[?？]\s*$|還沒做|沒做的|要做嗎|下一步/;

  // A copy made by this very feature (lib/tries.js): there are no copies of a copy.
  const IN_COPY = /[\\/]tries[\\/]t-[0-9a-f]{12}(?:[\\/]|$)/;

  const STATE = { work: '在做', ready: '做完，等你收', kept: '收下了', dropped: '退掉了' };

  /** How a thing that was sent off stands now (lib/trywork.js writes it on the card): at work it moves. */
  function stateHtml(state) {
    if (!state || !STATE[state.s]) return '';
    const more = state.s === 'work' ? [state.n ? `第 ${Number(state.n)} 步` : '', state.doing].filter(Boolean).join(' · ') : state.s === 'ready' ? state.made : '';
    return `<span class="piks ${state.s}">${state.s === 'work' ? '<span class="tlive"><i></i></span>' : ''}${STATE[state.s]}${more ? ` · ${escape(more)}` : ''}</span>`;
  }

  /** The foot of a card that went: how many are at work and how many wait to be taken. */
  function sentFoot(sent, states) {
    const count = (s) => sent.filter((i) => states[i] && states[i].s === s).length;
    const parts = [[count('work'), '件在做'], [count('ready'), '件做完等你收'], [count('kept'), '件收下了'], [count('dropped'), '件退掉了']].filter(([n]) => n > 0);
    if (parts.length === 0) return `<span class="ac-gone">${sent.length} 件出發了</span><span class="dim">做完在「今天」等你收，Alt+J 看</span>`;
    const open = count('work') + count('ready') > 0;
    return `<span class="ac-gone">${parts.map(([n, words]) => `${n} ${words}`).join(' · ')}</span>${open ? '<span class="dim">Alt+J 到「今天」看、收下或退</span>' : ''}`;
  }

  /** @param {object} item a card of kind `act` with `picks` */
  function html(item) {
    const sent = Array.isArray(item.sent) ? item.sent : null;
    const states = item.states || {};
    const rows = item.picks.map((pick, i) => {
      const on = Boolean(sent && sent.includes(i));
      return `<li><button type="button" class="pik" data-i="${i}" aria-pressed="${on}"${sent ? ' disabled' : ''}><b>${i + 1}</b><span class="pikb" aria-hidden="true"></span>`
        + `<span class="pikt">${escape(pick.text)}${on ? stateHtml(states[i]) : ''}${pick.brief ? `<span class="pikd">${escape(pick.brief.replace(/`/g, ''))}</span>` : ''}</span></button></li>`;
    }).join('');
    const foot = sent ? sentFoot(sent, states)
      : '<button type="button" class="ac-key" data-go="1"><b>Enter</b> 勾好的去做</button><span class="dim">按數字打勾。各自在一份副本裡做，收下之前不會動到專案</span>';
    return `<ol class="pks">${rows}</ol><div class="ac-foot">${foot}</div>`;
  }

  /** The list that can be ticked now: the last thing in the thread. */
  function standing(items) {
    const last = items[items.length - 1];
    return last && last.kind === 'act' && Array.isArray(last.picks) && !last.sent ? last : null;
  }

  /** Whether the tile offers to list what is left: work in a project, at rest, its last answer leaving something open. */
  function offers(items, summary) {
    if (!summary || summary.chat || summary.mode !== 'idle' || summary.queued || summary.outside || IN_COPY.test(summary.cwd || '')) return false;
    const last = items[items.length - 1];
    return Boolean(last) && last.kind === 'text' && LEFT.test(String(last.text).trim().split(/\n\s*\n/).pop());
  }

  /**
   * @param {{el:Element, bar:Element, input:HTMLTextAreaElement, id:string, post:Function, onNotice:Function, summary:()=>object|null, items:()=>object[]}} deps
   *   bar: the button's place under the thread
   */
  function create({ el, bar, input, id, post, onNotice, summary, items }) {
    let busy = false;
    const cardOf = (item) => el.querySelector(`.msg.act[data-id="${item.id}"]`);
    const run = (url, body) => {
      busy = true;
      draw();
      return post(url, body).then((made) => { onNotice(''); return made; }, (err) => { onNotice(err.message); }).then((made) => { busy = false; draw(); return made; });
    };

    function draw() { bar.hidden = busy || !offers(items(), summary()); }

    /** Alt+Shift+J, or the button: the conversation lists what it has not done. */
    function list() {
      if (!busy) run('/api/tries/list', { id });
      input.focus();
    }

    function toggle(item, i) {
      const button = cardOf(item) && cardOf(item).querySelector(`.pik[data-i="${i}"]`);
      if (button) button.setAttribute('aria-pressed', String(button.getAttribute('aria-pressed') !== 'true'));
      return Boolean(button);
    }

    function go(item) {
      const card = cardOf(item);
      const chosen = card ? Array.from(card.querySelectorAll('.pik[aria-pressed="true"]')).map((button) => Number(button.dataset.i)) : [];
      if (busy) return;
      if (chosen.length === 0) { onNotice('先按數字把要做的打勾'); return; }
      run('/api/tries/go', { id, item: item.id, chosen });
    }

    /** On an empty line under the list: a number ticks, Enter goes. */
    function onKey(event) {
      const item = input.value || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.isComposing ? null : standing(items());
      if (!item) return false;
      if (/^[1-9]$/.test(event.key)) return Number(event.key) <= item.picks.length && toggle(item, Number(event.key) - 1);
      if (event.key !== 'Enter') return false;
      go(item);
      return true;
    }

    el.addEventListener('click', (event) => {
      if (event.target.closest('.trygo')) { list(); return; }
      const button = event.target.closest('.pik, [data-go]');
      const item = button ? standing(items()) : null;
      if (!item || button.closest('[data-id]').dataset.id !== item.id) return;
      if (button.dataset.go) go(item); else toggle(item, Number(button.dataset.i));
      input.focus();
    });

    /** What the empty line says while the list waits. */
    const placeholder = () => (standing(items()) ? '按數字打勾，Enter 出發；要說別的，別用數字開頭' : '');

    return { draw, list, onKey, placeholder };
  }

  return { create, html, standing, offers };
});
