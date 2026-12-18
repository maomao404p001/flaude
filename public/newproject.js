/**
 * 開新專案: the name of a new project, typed in a sheet in the picker's style, with the full path it will be
 * under it as he types (the parent dim, the name in the accent). A name is offered from the chat, selected, so
 * Enter alone is usually enough and typing replaces it. Nothing is red before he has typed something unusable. Enter makes the folder and carries the chat there (the server makes it, and only on
 * this Enter: `typed`). A name already taken is not made again: it says so, and Enter goes there instead.
 */
(function (root) {
  const { newPath } = root.FlaudeOffer;
  const { suggestName, pathView, enterDoes } = root.FlaudeNewName;
  const { escapeHtml } = root.FlaudeMd;
  // With a chat it is carried there; from Alt+Shift+Enter there is no chat, and a work tile opens in the folder.
  const HINTS = { carry: [['Enter', '建立並帶過去'], ['Esc', '取消']], plain: [['Enter', '建立並開一格做事'], ['Esc', '取消']] };
  const SUB = { carry: '帶著這場聊天過去', plain: '一個新的空資料夾，在裡面開一格做事' };

  /**
   * @param {{get:Function, post:Function, onNotice:(message:string)=>void, onClose:()=>void}} deps
   */
  function create(doc, { get, post, onNotice, onClose }) {
    const $ = (id) => doc.getElementById(id);
    const input = $('newp-name');
    let place = { parent: '', sep: '\\', home: '' };
    let chat = null;
    let up = false;
    let then = null;
    // The folder that is already there under the name typed: Enter now goes to it.
    let existing = '';
    let busy = false;

    const isOpen = () => !$('newp').hidden;
    const showKeys = (kind) => { $('newp-keys').innerHTML = HINTS[kind].map(([keys, does]) => `<span><b>${escapeHtml(keys)}</b> ${escapeHtml(does)}</span>`).join(''); };

    let known = false;

    function draw(said, bad) {
      const line = $('newp-path');
      if (said || existing) {
        line.textContent = said || `已經有 ${existing} 了：Enter 改到那裡做事`;
        line.className = `newp-path${bad ? ' bad' : ''}${existing && !said ? ' there' : ''}`;
        return;
      }
      // Before the parent is known there is nothing to say yet, and nothing wrong.
      if (!known) { line.innerHTML = '<span class="np">…</span>'; line.className = 'newp-path'; return; }
      const view = pathView(place.parent, place.sep, input.value, place.home);
      line.className = `newp-path${view.state === 'bad' ? ' bad' : ''}`;
      line.title = view.state === 'ok' ? newPath(place.parent, place.sep, input.value).path : place.parent;
      line.innerHTML = view.state === 'bad' ? escapeHtml(view.error)
        : `<span class="np">${escapeHtml(view.parent)}</span>${view.name ? `<span class="nn">${escapeHtml(view.name)}</span>` : '<span class="np">…</span>'}`;
    }

    function shake() {
      const field = $('newp').querySelector('.newp-field');
      field.classList.remove('shake');
      // Read the layout so the animation starts again when it is asked for twice.
      void field.offsetWidth;
      field.classList.add('shake');
    }

    function close() {
      if (!isOpen()) return;
      $('newp').hidden = true;
      chat = null;
      up = false;
      then = null;
      onClose();
    }

    /**
     * @param {{id:string, name:string}|null} summary the chat carried there, or null: a new folder to work in (Alt+Shift+Enter)
     * @param {{done:Function}} after  @param {string} [answer] the chat's latest answer, for a name
     */
    async function open(summary, after, answer = '') {
      chat = summary;
      up = true;
      then = after;
      existing = '';
      known = false;
      const kind = summary ? 'carry' : 'plain';
      $('newp').querySelector('.newp-sub').textContent = SUB[kind];
      showKeys(kind);
      input.value = summary ? suggestName({ title: summary.name, answer }) : '';
      $('newp').hidden = false;
      draw();
      input.focus();
      input.select();
      try { place = await get('/api/newproject'); known = true; } catch (err) { onNotice(err.message); }
      if (isOpen()) draw();
    }

    async function make() {
      if (busy || !up) return;
      const going = chat ? { id: chat.id } : {};
      const route = chat ? '/api/handoff' : '/api/new';
      const after = then;
      const shown = newPath(place.parent, place.sep, input.value);
      if (!existing && !shown.ok) { draw(shown.error, true); return; }
      busy = true;
      draw(existing ? `帶去 ${existing}…` : `建立 ${shown.path}…`);
      try {
        await post(route, existing ? { ...going, cwd: existing } : { ...going, create: shown.name, typed: true });
        close();
        after.done();
      } catch (err) {
        if (err.exists) { existing = err.path; draw(); } else draw(err.message, true);
      } finally { busy = false; }
    }

    /** @returns {boolean} whether the key was the sheet's: while it is up, every key is */
    function onKey(event) {
      if (!isOpen()) return false;
      if (event.key === 'Escape') { close(); return true; }
      if (event.key === 'Enter' && !event.isComposing) {
        const does = enterDoes({ value: input.value, repeat: event.repeat });
        if (does === 'make') make();
        else if (does === 'shake') shake();
        return true;
      }
      return event.altKey;
    }

    input.addEventListener('input', () => { existing = ''; draw(); });
    $('newp').addEventListener('mousedown', (event) => { if (event.target === $('newp')) close(); });
    showKeys('carry');

    return { open, close, isOpen, onKey };
  }

  root.FlaudeNewProject = { create };
})(self);
