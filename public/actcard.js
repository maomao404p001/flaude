/**
 * The tile's line and the kept actions. A sentence typed into a work tile is first offered to Flaude itself
 * (lib/actionpage.js): when it is plainly one kept action, it is run there and then with no turn, and a card in
 * the thread says so; otherwise the sentence goes to Claude as it always did and nothing is seen of the asking.
 * The card: the sentence, what was run, the files it changed, that no token was spent, and Ctrl+Z on an empty
 * line (or its button) to take it back. A second kind of card offers to keep a change as an action when the same
 * thing was asked for by hand again; Enter on an empty line accepts it.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.FlaudeActCard = api;
})(typeof self !== 'undefined' ? self : this, function () {
  const escapeText = (text) => String(text).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const SHOWN = 6;
  const SLOW_MS = 300;

  /** One changed file as the card says it: its path, whether it is new or gone, and its lines. */
  function changeWords(one) {
    const kind = one.status === 'A' ? '（新的）' : one.status === 'D' ? '（拿掉）' : '';
    return `${one.path}${kind} +${one.added || 0} −${one.removed || 0}`;
  }

  /** The sentence that asks the tile's Claude to keep what it did by hand as an action. */
  const keepSentence = (said) => `把「${said}」這件事記成動作：照剛才動手改的那一次寫成有空格的 run.js，用 Keep 存起來。`;

  function offerHtml(item) {
    return `<div class="ac-foot">這件事動手做過 ${Number(item.times) || 2} 次了。<button type="button" class="ac-key" data-keep="${escapeText(item.id)}"><b>Enter</b> 留成動作</button>`
      + '<span class="dim">之後說同樣的話就直接做（留的這一次要一個回合）</span></div>';
  }

  /** What an action is, in a few words: its description up to the first colon or bracket. */
  const shortOf = (act) => String(act.says || act.name || '').split(/[：:（(，,]/)[0].trim() || String(act.name || '');

  /** @param {object} item a card of kind `act` from the thread */
  /** A commit of a library project put onto this one: what it was, the files it changed here, and its way back. */
  function pieceHtml(item, said) {
    const from = item.replay;
    const changed = item.changed || [];
    const more = (item.files || changed.length) - Math.min(changed.length, SHOWN);
    const files = changed.slice(0, SHOWN).map((one) => `<li>${escapeText(changeWords(one))}</li>`).join('') + (more > 0 ? `<li class="dim">還有 ${more} 個</li>` : '')
      + ((from.secrets || []).length ? `<li class="dim">沒有帶過來（可能有密鑰）：${escapeText(from.secrets.join('、'))}</li>` : '');
    const left = (item.left || []).length ? `<span class="dim">這些後來又改過，沒有動：${escapeText(item.left.join('、'))}</span>` : '';
    const foot = item.undone ? `<span class="ac-gone">已還原</span>${left}`
      : `<span class="ac-zero">0 token</span><span class="dim">沒有經過 Claude</span><button type="button" class="ac-key" data-undo="${escapeText(item.id)}"><b>Ctrl+Z</b> 還原</button>`;
    return `${said}<div class="ac-did"><span class="tn">重播</span><span class="ts">${escapeText(from.project)} 的 ${escapeText(from.short)}${from.commits ? `（連同前面共 ${Number(from.commits)} 個 commit）` : ''}</span></div>`
      + `<div class="ac-blanks dim">${escapeText(from.subject)}</div><ul class="ac-files">${files}</ul><div class="ac-foot">${foot}</div>`;
  }

  /** A replay's card: what was made from which project at which commit, or the commits to choose from. */
  function replayHtml(item) {
    const from = item.replay;
    // A piece handed to Claude: the sentence follows as the person's own message, and is not said twice.
    const said = from.kind === 'handed' ? '' : `<div class="ac-said">${escapeText(item.said || '')}</div>`;
    if (item.choices) {
      const rows = item.choices.map((one) => `<li><button type="button" class="ac-key ac-pick" data-say="${escapeText(one.say)}"><b>${escapeText(one.short)}</b> ${escapeText(one.day)}　${escapeText(one.subject)}</button></li>`).join('');
      return `${said}<div class="ac-did"><span class="tn">重播</span><span class="ts">${escapeText(item.text || '')}</span></div><ul class="ac-files">${rows}</ul>`
        + `<div class="ac-foot"><span class="dim">點一個，那句話會放進輸入列，按 Enter 才做${item.count > item.choices.length ? `（最早的 ${item.choices.length} 個，共 ${item.count} 個）` : ''}</span></div>`;
    }
    if (item.still) return `${said}<div class="ac-did"><span class="tn">重播</span><span class="ts">${escapeText(item.text || '')}</span></div>`;
    if (from.kind === 'piece') return pieceHtml(item, said);
    const secrets = (from.secrets || []).length ? `<li class="dim">沒有帶過來（可能有密鑰）：${escapeText(from.secrets.join('、'))}</li>` : '';
    const other = from.left - (from.secrets || []).length;
    const foot = item.undone ? '<span class="ac-gone">已還原，資料夾拿掉了</span>'
      : `<span class="ac-zero">0 token</span><span class="dim">沒有經過 Claude</span><button type="button" class="ac-key" data-undo="${escapeText(item.id)}"><b>Ctrl+Z</b> 還原</button>`;
    // The folder is named as a tile names its project: its own name, the whole path on hover.
    return `${said}<div class="ac-did" title="${escapeText(item.made || '')}"><span class="tn">重播</span><span class="ts">新專案 ${escapeText(item.project || '')}</span></div>`
      + `<div class="ac-blanks dim">${escapeText(from.project)} 在 ${escapeText(from.short)}（${escapeText(new Date(from.at).toISOString().slice(0, 10))}）的樣子：${escapeText(from.subject)}</div>`
      + `<ul class="ac-files"><li title="${escapeText(item.made || '')}">${Number(from.files) || 0} 個檔，在 ${escapeText(item.project || '')} 資料夾</li>${secrets}${other > 0 ? `<li class="dim">另外 ${other} 個連結或子專案沒有帶</li>` : ''}</ul>`
      + `<div class="ac-foot">${foot}</div>`;
  }

  function html(item) {
    if (item.offer) return offerHtml(item);
    if (item.replay) return replayHtml(item);
    const act = item.act || {};
    const changed = item.changed || [];
    const more = (item.files || changed.length) - Math.min(changed.length, SHOWN);
    const files = changed.slice(0, SHOWN).map((one) => `<li>${escapeText(changeWords(one))}</li>`).join('') + (more > 0 ? `<li class="dim">還有 ${more} 個</li>` : '');
    const blanks = Object.entries(item.params || {}).map(([name, value]) => `${name} = ${value}`).join(' · ');
    const left = (item.left || []).length ? `<span class="dim">這些後來又改過，沒有動：${escapeText(item.left.join('、'))}</span>` : '';
    const foot = item.undone ? `<span class="ac-gone">已還原</span>${left}`
      : `<span class="ac-zero">0 token</span><span class="dim">沒有經過 Claude</span><button type="button" class="ac-key" data-undo="${escapeText(item.id)}"><b>Ctrl+Z</b> 還原</button>`;
    return `<div class="ac-said">${escapeText(item.said || '')}</div>`
      + `<div class="ac-did"><span class="tn">動作</span><span class="ts fl" data-path="${escapeText(act.file || '')}" title="${escapeText(act.says || act.name || '')}">套了 ${escapeText(shortOf(act))}</span></div>`
      + (blanks ? `<div class="ac-blanks dim">${escapeText(blanks)}</div>` : '')
      + `<ul class="ac-files">${files}</ul><div class="ac-foot">${foot}</div>`;
  }

  /** Whether a typed line may be offered to the actions at all: one plain line of a work tile that is not at work. */
  function mayAct(typed, summary) {
    const text = String(typed || '').trim();
    return Boolean(text) && Boolean(summary) && !summary.chat && summary.mode === 'idle' && !summary.queued && !/^[!/]/.test(text) && !/\n/.test(text) && text.length <= 200;
  }

  /** The latest run card that can still be taken back: nothing was said in the tile since. */
  function undoable(items) {
    const from = items.map((item) => item.kind === 'user').lastIndexOf(true);
    const cards = items.slice(from + 1).filter((item) => item.kind === 'act' && !item.offer && !item.undone && !item.still);
    return cards.length ? cards[cards.length - 1] : null;
  }

  /** The offer that stands at the end of the thread, if the last thing there is one. */
  const standingOffer = (items) => { const last = items[items.length - 1]; return last && last.kind === 'act' && last.offer ? last : null; };

  /**
   * @param {{el:Element, input:HTMLTextAreaElement, id:string, post:Function, onNotice:(message:string)=>void, summary:()=>object|null, items:()=>object[]}} deps
   */
  function create({ el, input, id, post, onNotice, summary, items }) {
    let busy = false;

    /**
     * @param {string} typed  @param {()=>void} [onSlow] the answer is taking a while: the line need not wait for it
     * @returns {Promise<boolean>} whether the sentence was done as an action (then it is not sent)
     */
    async function beforeSend(typed, onSlow = () => {}) {
      if (!mayAct(typed, summary())) return false;
      // "Not an action" is answered at once. An answer that takes longer is an action being run (a moment as a
      // rule, seconds when the disk is busy): the line is empty meanwhile, so it says what is happening, and it
      // is given back, so the next sentence is not held up by this one.
      const slow = setTimeout(() => { onNotice('這是做過的動作，直接做，不經過 Claude…'); onSlow(); }, SLOW_MS);
      try { return (await post('/api/actions/line', { id, text: typed.trim(), typed: true })).ran === true; } catch { return false; } finally { clearTimeout(slow); }
    }

    function undo(item) {
      if (busy || !item) return;
      busy = true;
      post('/api/actions/undo', { id, item: item.id, typed: true }).then(() => onNotice(''), (err) => onNotice(err.message)).then(() => { busy = false; });
    }

    /** Enter on an empty line under an offer: the request to keep it goes to this tile's Claude. */
    function acceptOffer() {
      const offer = standingOffer(items());
      if (!offer || busy) return false;
      busy = true;
      post('/api/send', { conv: id, text: keepSentence(offer.said) }).then(() => onNotice(''), (err) => onNotice(err.message)).then(() => { busy = false; });
      return true;
    }

    /** Ctrl+Z in an empty line takes the latest run back; with text in the line it is the line's own undo. */
    function onKey(event) {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey || event.code !== 'KeyZ' || input.value) return false;
      const card = undoable(items());
      if (!card) return false;
      undo(card);
      return true;
    }

    el.addEventListener('click', (event) => {
      const button = event.target.closest('.ac-key');
      if (!button) return;
      if (button.dataset.say) { input.value = button.dataset.say; input.dispatchEvent(new Event('input', { bubbles: true })); }
      else if (button.dataset.undo) undo(items().find((item) => item.id === button.dataset.undo));
      else if (button.dataset.keep) acceptOffer();
      input.focus();
    });

    return { beforeSend, acceptOffer, onKey };
  }

  return { create, html, changeWords, keepSentence, mayAct, undoable, standingOffer };
});
