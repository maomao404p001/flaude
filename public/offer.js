/**
 * 帶去做事 as a button. A chat's Claude ends an answer that has to be done in a project with one line of a
 * fixed form, `帶去做事：webshop` (lib/chat-prompt.md). Unrecognised, it still reads as a plain sentence;
 * recognised, it is not shown as prose but as a button that does what Alt+G → pick → Enter does, with the
 * project already chosen. It can offer nothing else: the name is only looked up in the projects the
 * server knows, and nothing happens without a click or the key. Runs in the page and in tests.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.FlaudeOffer = api;
})(typeof self !== 'undefined' ? self : this, function () {
  // One folder name or none: no spaces, no separators, nothing a shell or a path would read.
  const LINE = /^帶去做事[:：][ \t]*(?:`([^`\s\\/:*?"<>|]*)`|([^`\s\\/:*?"<>|]*))[ \t]*$/;
  const escape = (text) => String(text).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

  /** @returns {{name:string, body:string}|null} the offer on the answer's last line, and the answer without it */
  function offerOf(text) {
    const lines = String(text || '').replace(/\s+$/, '').split('\n');
    const found = LINE.exec(lines[lines.length - 1].trim());
    if (!found) return null;
    const name = found[1] !== undefined ? found[1] : found[2];
    if (name === '.' || name === '..') return null;
    const above = lines.slice(0, -1);
    // Inside a code block that has not closed, it is code, not an offer.
    if (above.filter((line) => /^\s*```/.test(line)).length % 2 === 1) return null;
    return { name, body: above.join('\n').replace(/\s+$/, '') };
  }

  // 回報問題：<one sentence>: a fault of Flaude itself, said by the person, that Claude offers to report (lib/chat-prompt.md).
  const REPORT_LINE = /^回報問題[:：][ \t]*(\S.{0,299})$/;

  /** @returns {{say:string, body:string}|null} a report offer on the answer's last line, and the answer without it */
  function reportOfferOf(text) {
    const lines = String(text || '').replace(/\s+$/, '').split('\n');
    const found = REPORT_LINE.exec(lines[lines.length - 1].trim());
    if (!found) return null;
    const above = lines.slice(0, -1);
    if (above.filter((line) => /^\s*```/.test(line)).length % 2 === 1) return null;
    return { say: found[1].trim(), body: above.join('\n').replace(/\s+$/, '') };
  }

  /** The button: it opens 回報問題 with the sentence already in it; nothing is sent from here. */
  function reportOfferHtml(offer) {
    return `<p class="offerp"><button type="button" class="offer rep" data-say="${escape(offer.say)}" disabled><span class="ow">回報這個問題</span><kbd>Alt+Z</kbd></button></p>`;
  }

  /** Once a conversation: the first report button in a thread can be pressed, any later one is not shown. */
  function markReports(container) {
    container.querySelectorAll('.offer.rep').forEach((button, i) => {
      button.classList.toggle('live', i === 0);
      button.disabled = i !== 0;
      button.closest('.offerp').hidden = i !== 0;
    });
  }

  /**
   * The buttons: the project the answer named (or the picker), and beside it, always, 開新的 (a new project
   * folder, named by him). Only the chat's latest answer has live ones; the rest are shown spent.
   */
  function offerHtml(offer, live) {
    const words = offer.name ? `帶去 ${escape(offer.name)} 做事` : '帶去做事';
    const state = live ? ' live' : '';
    const off = live ? '' : ' disabled';
    return `<p class="offerp"><button type="button" class="offer${state}" data-name="${escape(offer.name)}"${off}><span class="ow">${words}</span><kbd>Alt+G</kbd></button>`
      + `<button type="button" class="offer new${state}"${off}><span class="ow">開新的</span><kbd>Alt+Shift+G</kbd></button></p>`;
  }

  const NAME_MAX = 120;
  // Windows keeps none of these in a name, and these names are devices there.
  const NOT_IN_NAME = /[<>:"|?*\u0000-\u001f]/;
  const DEVICES = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;

  /** A new project's name: one folder. The server checks it again (lib/newproject.js). @returns {{ok:true, value:string}|{ok:false, error:string}} */
  function checkNewName(raw) {
    if (typeof raw !== 'string') return { ok: false, error: '要一個名字' };
    const name = raw.trim();
    if (!name) return { ok: false, error: '要一個名字' };
    if (/[\\/]/.test(name)) return { ok: false, error: '名字裡不能有斜線：只建一層資料夾' };
    if (/^\.+$/.test(name)) return { ok: false, error: '名字不能只有點' };
    if (NOT_IN_NAME.test(name)) return { ok: false, error: '名字裡不能有 < > : " | ? * 這些字' };
    if (DEVICES.test(name)) return { ok: false, error: `${name} 在 Windows 是保留的名字` };
    if (/[. ]$/.test(name)) return { ok: false, error: '名字不能用點或空白結尾' };
    if (name.length > NAME_MAX) return { ok: false, error: '名字太長了' };
    return { ok: true, value: name };
  }

  /** The full path 開新的 would make, shown under the name as he types. */
  function newPath(parent, sep, raw) {
    if (!parent) return { ok: false, error: '這台電腦還沒有做過事的專案，不知道要建在哪裡' };
    const checked = checkNewName(raw);
    if (!checked.ok) return checked;
    return { ok: true, path: `${parent.replace(/[\\/]+$/, '')}${sep}${checked.value}`, name: checked.value };
  }

  /**
   * What Alt+G (or the button) does now.
   * @param {{chat:boolean, turns:number}} summary  @param {{name:string}|null} offer the live one  @param {string[]} known project names
   * @returns {{kind:'project', name:string}|{kind:'pick'}|{kind:'talk'}|{kind:'none'}}
   */
  function carryPlan(summary, offer, known) {
    if (!summary.chat) return { kind: 'talk' };
    if (!summary.turns) return { kind: 'none' };
    const name = offer && offer.name ? offer.name.toLowerCase() : '';
    const hit = name ? known.find((one) => String(one).toLowerCase() === name) : '';
    return hit ? { kind: 'project', name: hit } : { kind: 'pick' };
  }

  /**
   * The offer that is live in a tile: a chat's, on its latest answer, with nothing after it, once the answer is written.
   * @returns {{id:string, name:string, body:string}|null}
   */
  function liveOffer(items, summary) {
    if (!summary || !summary.chat || summary.mode !== 'idle' || !items.length) return null;
    const last = items[items.length - 1];
    const offer = last.kind === 'text' ? offerOf(last.text) : null;
    return offer ? { id: last.id, ...offer } : null;
  }

  /**
   * The buttons in a thread: only the live one can be pressed. A name that is not one of this machine's
   * projects (`known`, lower case; null until it has been fetched) is offered as the plain 帶去做事.
   */
  function markOffers(container, liveId, known) {
    // A button already used (✓ 已帶到, public/tile.js) keeps what it says.
    container.querySelectorAll('.offer:not(.rep):not(.done)').forEach((button) => {
      const isNew = button.classList.contains('new');
      const holder = button.closest('[data-id]');
      const live = Boolean(holder) && holder.dataset.id === liveId;
      button.classList.toggle('live', live);
      button.disabled = !live;
      if (isNew) return;
      const name = button.dataset.name;
      const words = name && (!known || known.includes(name.toLowerCase())) ? `帶去 ${name} 做事` : '帶去做事';
      const label = button.querySelector('.ow');
      if (label && label.textContent !== words) label.textContent = words;
    });
  }

  return { offerOf, offerHtml, carryPlan, liveOffer, markOffers, reportOfferOf, reportOfferHtml, markReports, checkNewName, newPath };
});
