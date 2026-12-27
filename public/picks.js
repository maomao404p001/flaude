/**
 * 打勾就去做, in a tile: under an answer that ends by asking, a button that has the conversation list what is not
 * done yet (lib/trywork.js); the list as a card in the thread, ticked with the number keys or a click; Enter on an
 * empty line sends the ticked ones off, each to a copy of the project. What comes back is in 今天 (Alt+J).
 * Ctrl+Enter on a typed line skips the list: that sentence is done in a copy at once, also while Claude is at work.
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

  const STATE = { work: '在做', merge: '跟專案合併中', ready: '做完，等你收', kept: '收下了', dropped: '退掉了' };

  /** How a thing that was sent off stands now (lib/trywork.js writes it on the card): at work it moves. */
  function stateHtml(state) {
    if (!state || !STATE[state.s]) return '';
    const moving = state.s === 'work' || state.s === 'merge';
    const more = moving ? [state.n ? `第 ${Number(state.n)} 步` : '', state.doing].filter(Boolean).join(' · ') : state.s === 'ready' ? state.made : '';
    return `<span class="piks ${state.s}">${moving ? '<span class="tlive"><i></i></span>' : ''}${STATE[state.s]}${more ? ` · ${escape(more)}` : ''}</span>`;
  }

  /** The foot of a card that went: how many are at work and how many wait to be taken. */
  function sentFoot(sent, states) {
    const count = (s) => sent.filter((i) => states[i] && states[i].s === s).length;
    const parts = [[count('work'), '件在做'], [count('merge'), '件合併中'], [count('ready'), '件做完等你收'], [count('kept'), '件收下了'], [count('dropped'), '件退掉了']].filter(([n]) => n > 0);
    if (parts.length === 0) return `<span class="ac-gone">${sent.length} 件出發了</span><span class="dim">做完在「今天」等你收，Alt+J 看</span>`;
    const open = count('work') + count('merge') + count('ready') > 0;
    return `<span class="ac-gone">${parts.map(([n, words]) => `${n} ${words}`).join(' · ')}</span>${open ? '<span class="dim">Alt+J 到「今天」看、收下或退</span>' : ''}`;
  }

  /** Every thing sent off from these cards, with its place and how it stands. */
  const sentOff = (items) => items.filter((item) => item.kind === 'act' && Array.isArray(item.picks) && Array.isArray(item.sent))
    .flatMap((item) => item.sent.map((i) => ({ item: item.id, i, text: item.picks[i] ? item.picks[i].text : '', s: ((item.states || {})[i] || {}).s, live: ((item.states || {})[i] || {}).live })));

  /** The thing 收下 takes: the first that came back. */
  function firstReady(items) {
    const one = sentOff(items).find((sent) => sent.s === 'ready');
    return one ? { item: one.item, i: one.i, text: one.text } : null;
  }

  /**
   * What is out in copies, said in one line above the input: the cards scroll away with the thread, this does not.
   * The thing named is one that waits to be taken, and is taken right there; else one at work. '' when nothing is out.
   */
  function outHtml(items) {
    const out = sentOff(items);
    const parts = [['ready', '件做完等你收'], ['no', '件收下了，還沒上線'], ['going', '件上線中'], ['merge', '件合併中，好了自己收'], ['work', '件在做']]
      .map(([s, words]) => ({ s, words, all: out.filter((one) => one.s === s || (one.live === 'again' ? 'no' : one.live) === s) })).filter(({ all }) => all.length);
    if (parts.length === 0) return '';
    const has = (s) => parts.some((part) => part.s === s);
    const keys = (has('ready') ? '<button type="button" class="outk" data-take="1">收下 <kbd>Ctrl+Enter</kbd></button>' : '')
      + (has('no') ? '<button type="button" class="outk ship" data-ship="1">上線 <kbd>Ctrl+Shift+Enter</kbd></button>' : '');
    return `<button type="button" class="outs" title="Alt+J 到「今天」看">${parts.map(({ s, words, all }) => `<b class="${s}">${all.length} ${words}</b>`).join('')}<span class="ow">${escape(parts[0].all[0].text)}</span></button>`
      + (keys || '<kbd>Alt+J</kbd>');
  }

  /** An idea's title is the beginning of what was said: what follows it is worth a line, the same words again are not. */
  const repeats = (pick) => pick.brief.startsWith(pick.text.replace(/…$/, ''));

  /** @param {object} item a card of kind `act` with `picks` */
  /**
   * A card Enter made (public/route.js): the tile was at work and the sentence did not lean on that work, so it went to a
   * copy with what was said. Until the copy is back it can still wait its turn in the tile instead.
   */
  function routedHtml(item) {
    if (!item.routed) return '';
    const now = (item.states || {})[0];
    const movable = !now || now.s === 'work';
    return `<div class="ac-foot routed"><span class="dim">這格在忙，這句跟手上的事無關，所以帶著說過的話分去副本同時做</span>${movable ? '<button type="button" class="ac-key" data-back="1">改排隊</button>' : ''}</div>`;
  }

  function html(item) {
    const sent = Array.isArray(item.sent) ? item.sent : null;
    const states = item.states || {};
    const alone = sent && item.picks.length === 1 && states[0];
    const rows = item.picks.map((pick, i) => {
      const on = Boolean(sent && sent.includes(i));
      return `<li><button type="button" class="pik" data-i="${i}" aria-pressed="${on}"${sent ? ' disabled' : ''}><b>${i + 1}</b><span class="pikb" aria-hidden="true"></span>`
        + `<span class="pikt">${escape(pick.text)}${on ? stateHtml(states[i]) : ''}${pick.brief && !(alone && repeats(pick)) ? `<span class="pikd">${escape(pick.brief.replace(/`/g, ''))}</span>` : ''}</span></button></li>`;
    }).join('');
    const foot = alone ? '' : sent ? sentFoot(sent, states)
      : '<button type="button" class="ac-key" data-go="1"><b>Enter</b> 勾好的去做</button><span class="dim">按數字打勾。各自在一份副本裡做，收下之前不會動到專案</span>';
    return `<ol class="pks${alone ? ' one' : ''}">${rows}</ol>${foot ? `<div class="ac-foot">${foot}</div>` : ''}${routedHtml(item)}`;
  }

  /** Ctrl+Enter: the typed line is something to do in a copy, not to say here. */
  const isIdea = (event) => event.key === 'Enter' && Boolean(event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && !event.isComposing;

  /** Ctrl+Shift+Enter: what was taken goes online. Not the key that takes: that one pressed twice must not publish anything. */
  const isShip = (event) => event.key === 'Enter' && Boolean(event.ctrlKey || event.metaKey) && Boolean(event.shiftKey) && !event.altKey && !event.isComposing && !event.repeat;

  /** 'go', 'held' while the key repeats by itself (the line is empty by then, and would take something), or ''. */
  const ideaKey = (event) => (isIdea(event) ? (event.repeat ? 'held' : 'go') : '');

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
   *   bar: the button's place under the thread; out: the line above the input, of what is out in copies
   */
  function create({ el, bar, out, input, id, post, onNotice, summary, items }) {
    let busy = false;
    const cardOf = (item) => el.querySelector(`.msg.act[data-id="${item.id}"]`);
    const run = (url, body) => {
      busy = true;
      draw();
      return post(url, body).then((made) => { onNotice(''); return made; }, (err) => { onNotice(err.message); }).then((made) => { busy = false; draw(); return made; });
    };

    let outNow = '';
    function draw() {
      bar.hidden = busy || !offers(items(), summary());
      const html = outHtml(items());
      if (html === outNow) return;
      outNow = html;
      out.hidden = !html;
      out.querySelector('.col').innerHTML = html;
    }

    /** 收下 on the line above the input, or Ctrl+Enter with nothing typed: the thing named there goes into the project. */
    function take() {
      const one = firstReady(items());
      if (!one || busy) return;
      onNotice('正在放進專案…');
      busy = true;
      post('/api/tries/take', { id, item: one.item, i: one.i }).then((made) => onNotice(made.says, true), (err) => onNotice(err.message))
        .then(() => { busy = false; draw(); });
      input.focus();
    }

    /** 上線, the button or Ctrl+Shift+Enter: this conversation pushes and deploys what was taken. */
    function ship() {
      if (busy || !out.querySelector('[data-ship]')) return;
      run('/api/tries/ship', { id });
      input.focus();
    }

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
      if (event.target.closest('[data-take]')) { take(); return; }
      if (event.target.closest('[data-ship]')) { ship(); return; }
      const back = event.target.closest('[data-back]');
      if (back) { run('/api/tries/back', { id, item: back.closest('[data-id]').dataset.id }); return; }
      const button = event.target.closest('.pik, [data-go]');
      const item = button ? standing(items()) : null;
      if (!item || button.closest('[data-id]').dataset.id !== item.id) return;
      if (button.dataset.go) go(item); else toggle(item, Number(button.dataset.i));
      input.focus();
    });

    /** What the empty line says while the list waits. */
    const placeholder = () => (standing(items()) ? '按數字打勾，Enter 出發；要說別的，別用數字開頭' : '');

    return { draw, list, take, ship, onKey, placeholder };
  }

  return { create, html, outHtml, firstReady, standing, offers, isIdea, ideaKey, isShip };
});
