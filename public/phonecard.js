/**
 * The phone's cards: a sheet pulled up from the bottom edge, with a grip to pull it down again (or a tap
 * outside it), and the long press that opens one over a block of an answer.
 */
(function (root) {
  const Face = root.FlaudePhoneFace;
  const escapeText = (text) => String(text).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  // How far the card is pulled down before letting go closes it.
  const CLOSE_PX = 80;

  /** @param {Document} doc */
  function createCard(doc) {
    const veil = doc.getElementById('card');
    const sheet = veil.querySelector('.card');
    const body = doc.getElementById('card-body');
    let actions = [];
    let pull = null;

    const isOpen = () => !veil.hidden;

    /**
     * @param {{title:string, note?:string, actions:Array<{label:string, run:()=>void, quiet?:boolean}>, html?:string}} what
     *   html: something to show above the actions, already escaped by the caller
     */
    function open(what) {
      actions = what.actions || [];
      body.innerHTML = `<h2>${escapeText(what.title)}</h2>${what.note ? `<p class="card-note">${escapeText(what.note)}</p>` : ''}${what.html || ''}`
        + actions.map((one, i) => `<button type="button" class="card-act${one.quiet ? ' quiet' : ''}${one.swatch && one.swatch.length ? ' swatched' : ''}" data-i="${i}">`
          + `${one.swatch && one.swatch.length ? `<span class="sw">${one.swatch.map((c) => `<i data-c="${escapeText(c)}"></i>`).join('')}</span>` : ''}${escapeText(one.label)}</button>`).join('');
      // The page allows no style written into its markup: each swatch is given its colour here.
      body.querySelectorAll('.sw i').forEach((el) => { el.style.background = el.dataset.c; });
      sheet.classList.remove('pulled');
      veil.hidden = false;
    }

    function close() {
      veil.hidden = true;
      body.innerHTML = '';
      actions = [];
    }

    body.addEventListener('click', (event) => {
      const button = event.target.closest('.card-act');
      if (!button) return;
      const chosen = actions[Number(button.dataset.i)];
      close();
      if (chosen) chosen.run();
    });
    veil.addEventListener('click', (event) => { if (event.target === veil) close(); });
    // Pulled down by its grip: it follows the finger, and past CLOSE_PX it goes.
    const grip = sheet.querySelector('.grip');
    grip.addEventListener('touchstart', (event) => { pull = { y: event.touches[0].clientY, by: 0 }; }, { passive: true });
    grip.addEventListener('touchmove', (event) => {
      if (!pull) return;
      pull = { ...pull, by: Math.max(0, event.touches[0].clientY - pull.y) };
      sheet.style.setProperty('--pull', `${pull.by}px`);
      sheet.classList.add('pulling');
    }, { passive: true });
    grip.addEventListener('touchend', () => {
      const far = pull && pull.by > CLOSE_PX;
      pull = null;
      sheet.classList.remove('pulling');
      sheet.style.removeProperty('--pull');
      if (far) close();
    });
    grip.addEventListener('click', close);

    return { open, close, isOpen };
  }

  /**
   * A finger held still on an element under `container`: onHold gets the element and where. A right click does
   * the same, for a mouse.
   */
  function onLongPress(container, onHold) {
    let held = null;
    const cancel = () => { if (held) clearTimeout(held.timer); held = null; };
    container.addEventListener('touchstart', (event) => {
      if (event.touches.length !== 1) { cancel(); return; }
      const at = { x: event.touches[0].clientX, y: event.touches[0].clientY };
      const target = event.target;
      cancel();
      held = { at, timer: setTimeout(() => { held = null; onHold(target, at); }, Face.HOLD_MS) };
    }, { passive: true });
    container.addEventListener('touchmove', (event) => {
      if (held && Face.movedTooFar(held.at, { x: event.touches[0].clientX, y: event.touches[0].clientY })) cancel();
    }, { passive: true });
    container.addEventListener('touchend', cancel);
    container.addEventListener('touchcancel', cancel);
    container.addEventListener('contextmenu', (event) => { event.preventDefault(); onHold(event.target, { x: event.clientX, y: event.clientY }); });
  }

  /** A swipe across `el`: onSwipe('back' | 'forward'). Not while text is being selected. */
  function onSwipe(el, handler) {
    let start = null;
    el.addEventListener('touchstart', (event) => { start = event.touches.length === 1 ? { x: event.touches[0].clientX, y: event.touches[0].clientY } : null; }, { passive: true });
    el.addEventListener('touchend', (event) => {
      if (!start) return;
      const touch = event.changedTouches[0];
      const way = Face.swipeOf(start, { x: touch.clientX, y: touch.clientY });
      start = null;
      const selecting = String(root.getSelection ? root.getSelection() : '').length > 0;
      if (way && !selecting) handler(way);
    });
  }

  root.FlaudePhoneCard = { createCard, onLongPress, onSwipe };
})(self);
