/**
 * The button on a 交給 card (drawn by public/md.js, written by a work conversation's Claude, lib/work-prompt.md):
 * 在 webshop 開工 opens a tile there with the card's words as its first sentence. Pressed once, the same button says
 * how that goes and leads to it. The words are the card's as they are to be used: edited, if he edited them.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.FlaudeHandCard = api;
})(typeof self !== 'undefined' ? self : this, function () {
  const SAYS = { work: '在做', ask: '等你回答', done: '做完了', stuck: '停住了' };

  /**
   * What the button says.
   * @param {string} name the project Claude named ('' for none)  @param {string[]|null} known project names, lower case; null until fetched
   * @param {{project:string, state:string}|null} sent where the card went
   * @param {string} [where] the whole path, when Claude wrote that: the server knows whether it is a project here
   * @returns {{words:string, kind:'go'|'pick'|'work'|'ask'|'done'|'stuck'}}
   */
  function faceOf(name, known, sent, where = '') {
    if (sent) return { words: `${sent.project} · ${SAYS[sent.state] || SAYS.work}`, kind: sent.state };
    if (name && (where || !known || known.includes(name.toLowerCase()))) return { words: `在 ${name} 開工`, kind: 'go' };
    return { words: '選專案開工', kind: 'pick' };
  }

  /**
   * @param {HTMLElement} thread
   * @param {{textAt:(msg:string, i:number)=>string, names:()=>Promise<string[]|null>, onOpen:(id:string)=>void,
   *   onGo:(card:{msg:string, i:number, name:string, path:string, text:string, pick:boolean})=>Promise}} deps
   */
  function create(thread, deps) {
    let handed = {};
    let known = null;
    let asking = false;
    let going = {};

    const keyOf = (button) => `${button.closest('[data-id]').dataset.id}:${button.dataset.i}`;
    const faceFor = (button) => faceOf(button.dataset.name, known, handed[keyOf(button)] || null, button.dataset.path);

    function draw() {
      const buttons = thread.querySelectorAll('.hgo');
      if (buttons.length && !known && !asking) {
        asking = true;
        deps.names().then((names) => { known = names; draw(); }, () => {});
      }
      buttons.forEach((button) => {
        const face = faceFor(button);
        if (button.textContent !== face.words) button.textContent = face.words;
        if (button.dataset.kind !== face.kind) button.dataset.kind = face.kind;
        button.disabled = Boolean(going[keyOf(button)]);
      });
    }

    function press(button) {
      const key = keyOf(button);
      if (handed[key]) { deps.onOpen(handed[key].id); return; }
      if (going[key]) return;
      // A card still being edited is taken as it stands: leaving the text area keeps the edit.
      const area = button.closest('.blk').querySelector('.barea');
      if (area) area.blur();
      const i = Number(button.dataset.i);
      const msg = button.closest('[data-id]').dataset.id;
      going = { ...going, [key]: true };
      draw();
      const free = () => { const { [key]: gone, ...rest } = going; going = rest; draw(); };
      deps.onGo({ msg, i, name: button.dataset.name, path: button.dataset.path, text: deps.textAt(msg, i), pick: faceFor(button).kind === 'pick' }).then(free, free);
    }

    /** @returns {boolean} whether the click was on a card's button */
    function onClick(event) {
      const button = event.target.closest ? event.target.closest('.hgo') : null;
      if (!button) return false;
      press(button);
      return true;
    }

    // While the card is being edited, going down on its button must not take the focus from the text area, neither by
    // itself nor by the tile's own focusing of its line: the card would shrink and the button leave the pointer.
    thread.addEventListener('mousedown', (event) => {
      const button = event.target.closest ? event.target.closest('.hgo') : null;
      if (!button || !button.closest('.blk.editing')) return;
      event.preventDefault();
      event.stopPropagation();
    });

    return { draw, onClick, fromServer: (next) => { handed = next || {}; draw(); } };
  }

  return { create, faceOf };
});
