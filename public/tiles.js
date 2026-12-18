/**
 * The tiled workspaces on the page: which tiles there are, on which workspace, in what order, which one
 * is focused, and where each one sits. The order and the focus within a workspace are the page's to
 * change (it tells the server, which remembers them); tiles appearing, going away and moving between
 * workspaces, and which workspace is in front, come from the server.
 *
 * Every open tile stays on the page whether its workspace is in front or not, so an answer keeps
 * streaming into it and what is typed in its line stays there.
 */
(function (root) {
  const { arrange, firstFor, stepAlong, tileAt, pointerTakes, restsIn, firstsFrom, neighbour, swapped, placeOf, columnWidths, dividers, rowDividers,
    resizeEdge, resizeKey, sharesMap, isSingle } = root.FlaudeLayout;
  const { at, allTiles, step, focusFor, bar: barOf, modeOf, withMode, nextLayout, nextCols, withName, sharesOf, withShares } = root.FlaudeSpaces;
  const escapeText = (text) => String(text).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  // Wide enough that the wallpaper is seen between the tiles.
  const GAP = 12;
  const AWAY = { x: 0, y: 0, w: 0, h: 0, hidden: true };
  // How long a request of this page's own that moves the focus (a new tile, opening one) waits for the server's word.
  const ASKED_MS = 2000;

  /**
   * @param {{get:Function, post:Function, onNotice:(message:string)=>void, onFocus:(id:string)=>void, onDid:(step:string)=>void, onDismiss:()=>void,
   *   offers?:{names:()=>Promise<string[]|null>, carry:(id:string)=>void},
   *   kept?:{read:()=>string, write:(text:string)=>void}} deps  `offers`: the 帶去做事 button under a chat's answer (public/offer.js);  `kept` is a note that outlives a reload of the page
   */
  function create(doc, { get, post, onNotice, onFocus, onDid, onDismiss, memory, offers, delivery, onCarries, kept = { read: () => '', write: () => {} } }) {
    const holder = doc.getElementById('tiles');
    const bar = doc.getElementById('spaces');
    const vacant = doc.getElementById('vacant');
    let tiles = {};
    let spaces = {};
    let modes = {};
    // How big each tile is, as he made it, per workspace and layout (public/spaces.js).
    let sizes = {};
    let names = {};
    // The column at the left edge of each left-to-right workspace: where its row has been slid to.
    // Noted down for this tab, so a page that loads itself again shows the row where it was.
    let firsts = firstsFrom(kept.read());
    let space = 1;
    // Whether the server has said what is open: until then no tile is not the same as an empty workspace.
    let told = false;
    let order = [];
    let focus = '';
    // This page's own focus on each workspace: another window's never takes its place (see focusFor).
    let own = {};
    let askedAt = 0;
    let full = false;
    let setup = 'ok';
    // Whether codex or agy is here: the welcome offers asking them only then.
    let hasModels = false;
    let convs = {};
    // The file tiles open anywhere: id → {path} (public/filetile.js).
    let files = {};
    let held = {};
    let welcome = { done: {}, off: true };
    // The workspace last asked for, until the server says it is in front: a second key pressed before then counts from it.
    let aim = 0;

    const box = () => ({ w: holder.clientWidth, h: holder.clientHeight });
    const mode = () => modeOf(modes, space);
    const kindNow = () => (mode().layout === 'scroll' ? 'scroll' : 'tiling');
    const sharesNow = () => { const kept = sharesOf(sizes, space, kindNow()); return order.map((id) => kept[id]); };
    // How the row fits the screen with the columns' own widths, for the walks along it (public/layout.js).
    const fitNow = () => ({ widths: columnWidths(order.length, box(), mode().cols, sharesNow()), w: box().w });
    const rects = () => arrange(order.length, box(), { focus: Math.max(0, order.indexOf(focus)), full, ...mode(), first: firsts[space] || 0, shares: sharesNow() });
    // While a sheet is up the keyboard is the sheet's: a tile does not take it back.
    const sheetUp = () => Boolean(doc.querySelector('.veil:not([hidden])'));
    const inset = (rect) => ({ ...rect, x: rect.x + GAP / 2, y: rect.y + GAP / 2, w: rect.w - GAP, h: rect.h - GAP });
    // What the page itself has moved on the workspace in front, laid over what the server last said.
    const local = () => (order.length ? { ...spaces, [space]: { tiles: order, focus, full } } : spaces);

    const LAYOUT_NAMES = { tiling: () => '平鋪', scroll: (cols) => `左右排，一個畫面 ${cols} 欄` };

    /**
     * The workspaces at the top, as Omarchy's bar has them: one to five always, an empty one faint, a dot
     * where something waits; the one being looked at shows its layout (a square tiles, a circle scrolls).
     */
    function drawBar() {
      if (namer.isOpen()) return;
      const html = barOf(local(), space, convs, modes, names).map((one) => {
        const classes = ['ws', one.current ? 'on' : '', one.occupied || one.current ? '' : 'empty', one.dot, one.name ? 'named' : ''].filter(Boolean).join(' ');
        const called = one.name ? ` ${one.name}` : '';
        const says = escapeText(one.current ? `工作區 ${one.n}${called}：${LAYOUT_NAMES[one.layout](one.cols)}（點一下或 Alt+L 換排法，Alt+Shift+R 取名字）` : `工作區 ${one.n}${called}（Alt+${one.n}）`);
        const name = one.name ? `<span class="wn${one.given ? '' : ' guess'}">${escapeText(one.name)}</span>` : '';
        const shows = (one.current ? `<i class="glyph g-${one.layout}" aria-hidden="true"></i>` : one.n) + name;
        return `<button type="button" class="${classes}" data-n="${one.n}" title="${says}" aria-label="${says}">${shows}</button>`;
      }).join('');
      if (bar.dataset.html !== html) { bar.innerHTML = html; bar.dataset.html = html; }
    }

    function draw() {
      // Before the server has said what is open there is no row to slide.
      if (order.length) slideTo(firstFor(firsts[space] || 0, order.indexOf(focus), order.length, mode().cols, fitNow()));
      holder.classList.toggle('row', mode().layout === 'scroll');
      const placed = rects();
      // Whatever was just opened, closed, moved or focused: the pointer has not moved since, and the tile
      // now under it is the one it rests in.
      anchor = pointer;
      home = pointer ? order[tileAt(placed, within(pointer))] || '' : '';
      order.forEach((id, i) => {
        tiles[id].setRect(inset(placed[i]));
        tiles[id].setPlace(placeOf(order, id));
        tiles[id].setFocused(id === focus);
      });
      Object.keys(tiles).filter((id) => !order.includes(id)).forEach((id) => { tiles[id].setRect(AWAY); tiles[id].setFocused(false); });
      vacant.hidden = !told || order.length > 0;
      drawBar();
    }

    function slideTo(first) {
      if (first === (firsts[space] || 0)) return;
      firsts = { ...firsts, [space]: first };
      kept.write(JSON.stringify(firsts));
    }

    function tell() {
      post('/api/layout', { space, tiles: order, focus, full, visible: doc.visibilityState === 'visible' }).catch((err) => onNotice(err.message));
    }

    // Focus follows the pointer, as in a tiling window manager: the tile the pointer moves into is the focused one.
    // Only crossing into another tile counts (public/layout.js): a hand resting on the mouse trembles inside the tile
    // it is over, and that tile may be one the keys have just left or one the row has just slid under it.
    let pointer = null;
    let anchor = null;
    let home = '';
    const within = (pos) => { const edge = holder.getBoundingClientRect(); return { x: pos.x - edge.left, y: pos.y - edge.top }; };
    const busyElsewhere = () => sheetUp() || Boolean(doc.querySelector('.tile .menu:not([hidden]), .tile .confirm:not([hidden])'))
      || !doc.getSelection().isCollapsed;
    holder.addEventListener('mousemove', (event) => {
      pointer = { x: event.clientX, y: event.clientY };
      const over = tileAt(rects(), within(pointer));
      if (anchor === null) { anchor = pointer; home = order[over] || ''; return; }
      const seen = { anchor, pos: pointer, buttons: event.buttons, home: order.indexOf(home), over, focus: order.indexOf(focus) };
      if (!pointerTakes(seen) || busyElsewhere()) { home = order[restsIn(seen)] || ''; return; }
      setFocus(order[over]);
    });
    // Out of the tiles altogether (the bar, a side column): coming back in is a crossing.
    holder.addEventListener('mouseleave', () => { home = ''; });

    function setFocus(id, { say = true } = {}) {
      if (!tiles[id] || !order.includes(id)) return;
      const changed = id !== focus;
      focus = id;
      own = { ...own, [space]: id };
      draw();
      if (!sheetUp()) tiles[id].focus();
      if (changed) { onFocus(id); if (say) tell(); }
    }

    /** What a site tile was handed, as the quote of the conversation it is beside: the focused one, or the first here. */
    function takeInto(text, site) {
      const isConv = (one) => one && one.kind !== 'file' && one.kind !== 'site';
      const target = isConv(tiles[focus]) ? focus : order.find((one) => isConv(tiles[one]));
      if (!target) return false;
      tiles[target].setQuote({ text, source: new URL(site).host });
      setFocus(target);
      return true;
    }

    /** Where a question under file tile id goes: the conversation it was opened from, else the nearest one before it here. */
    function askTarget(id) {
      const isConv = (one) => Boolean(one) && Boolean(convs[one]) && !files[one];
      return root.FlaudeFileText.askTargetOf({ id, from: (files[id] && files[id].from) || '', order, isConv });
    }

    async function askFor(id, asked) {
      const target = askTarget(id);
      if (!target) throw new Error(files[id] && files[id].from ? '開這個檔的那格對話已經關了：從要問的那格對話再打開這個檔一次' : '這裡沒有對話可以問：先開一格對話（Alt+Enter）');
      await post('/api/send', { conv: target, text: asked.text, typed: true, ...(asked.quote ? { quote: asked.quote } : {}) });
      const named = convs[target];
      return (named && named.name) || '旁邊那格';
    }

    function ensure(id) {
      if (tiles[id]) return;
      if (files[id] && files[id].site) {
        const opened = root.FlaudeSiteTile.create(doc, id, { file: files[id].path, site: files[id].site, post, onNotice, onFocus: (which) => setFocus(which), onTake: takeInto });
        tiles = { ...tiles, [id]: opened };
        holder.appendChild(opened.el);
        return;
      }
      if (files[id]) {
        const opened = root.FlaudeFileTile.create(doc, id, { file: files[id].path, onNotice, onFocus: (which) => setFocus(which), onAsk: (asked) => askFor(id, asked), askWhere: () => { const to = askTarget(id); return to ? { name: convs[to].name || '旁邊那格', chat: Boolean(convs[to].chat) } : null; } });
        tiles = { ...tiles, [id]: opened };
        holder.appendChild(opened.el);
        return;
      }
      const tile = root.FlaudeTile.create(doc, id, { get, post, onNotice, onFocus: (which) => setFocus(which), onDid, onDismiss, memory, offers, delivery, onCarries });
      tile.setWelcome(welcome);
      tiles = { ...tiles, [id]: tile };
      holder.appendChild(tile.el);
      tile.setSetup(setup, hasModels);
      if (convs[id]) tile.setSummary(convs[id]);
      if (held[id]) tile.setItems(held[id]);
      const { [id]: used, ...rest } = held;
      held = rest;
    }

    /** @param {{space:number, spaces:object, setup:string}} workspace as the server has it */
    function apply(workspace) {
      const before = local();
      told = true;
      const asked = Date.now() - askedAt < ASKED_MS;
      askedAt = 0;
      setup = workspace.setup || setup;
      hasModels = Array.isArray(workspace.models) ? workspace.models.length > 0 : hasModels;
      spaces = workspace.spaces || {};
      modes = workspace.modes || {};
      if (!drag.busy()) sizes = workspace.sizes || {};
      names = workspace.names || {};
      files = workspace.files || files;
      space = workspace.space || 1;
      if (aim === space) aim = 0;
      const open = allTiles(spaces);
      open.forEach(ensure);
      Object.keys(tiles).filter((id) => !open.includes(id)).forEach((id) => {
        tiles[id].remove();
        const { [id]: gone, ...rest } = tiles;
        tiles = rest;
      });
      Object.values(tiles).forEach((tile) => tile.setSetup(setup, hasModels));
      const front = at(spaces, space);
      order = front.tiles.slice();
      full = Boolean(front.full);
      const next = focusFor(front, { known: at(before, space).tiles, mine: own[space] || '', asked });
      const moved = next !== focus;
      focus = next;
      own = { ...own, [space]: next };
      draw();
      if (tiles[focus] && !sheetUp()) tiles[focus].focus();
      // An empty workspace has no line to type in: the keyboard must not stay in a tile that is out of sight.
      if (!focus && doc.activeElement && holder.contains(doc.activeElement)) doc.activeElement.blur();
      if (moved) onFocus(focus);
      // Kept against what another window told the server: the window in use says where it is, so an answer
      // ending in front of the person is read.
      if (focus !== front.focus && doc.hasFocus()) tell();
    }

    function setConv(summary) {
      convs = { ...convs, [summary.id]: summary };
      if (tiles[summary.id]) tiles[summary.id].setSummary(summary);
      drawBar();
    }

    function setItems(conv, items) {
      if (tiles[conv]) tiles[conv].setItems(items);
      else held = { ...held, [conv]: items };
    }

    function move(dir) {
      if (!focus) return;
      const from = order.indexOf(focus);
      const placed = rects();
      const along = mode().layout === 'scroll' && (dir === 'left' || dir === 'right') && !placed.some((rect) => rect.hidden);
      if (!along) { setFocus(order[neighbour(placed, from, dir)]); return; }
      const next = stepAlong(firsts[space] || 0, from, order.length, mode().cols, dir, fitNow());
      if (next.focus !== from) { setFocus(order[next.focus]); return; }
      slideTo(next.first);
      draw();
    }

    function swap(dir) {
      if (!focus) return;
      const from = order.indexOf(focus);
      const to = neighbour(rects(), from, dir);
      if (to === from) return;
      swapPlaces(from, to);
    }

    /**
     * Two tiles change places. In tiling the sizes stay with the places (the two tiles' shares change hands too),
     * as Hyprland's swap keeps its splits; in a row a column takes its width with it.
     */
    function swapPlaces(from, to) {
      const kind = kindNow();
      if (kind === 'tiling') {
        const kept = sharesOf(sizes, space, kind);
        const [a, b] = [order[from], order[to]];
        const traded = { ...kept, [a]: kept[b], [b]: kept[a] };
        sizes = withShares(sizes, space, kind, Object.fromEntries(Object.entries(traded).filter(([, v]) => Number.isFinite(v))));
      }
      order = swapped(order, from, to);
      draw();
      tell();
      if (kind === 'tiling') keepShares();
    }

    // ---- Sizes: the keys (Alt+- Alt+= Alt+0), a drag of a tile's edge with Alt and the right button, a drag of a gap.
    const keepShares = () => say('/api/sizes', { n: space, layout: kindNow(), shares: sharesOf(sizes, space, kindNow()) });
    function showShares(list) {
      sizes = withShares(sizes, space, kindNow(), sharesMap(order, list, kindNow()));
      draw();
    }
    // A change by a key glides there (motion allowing); a drag follows the hand with no delay.
    function eased() {
      holder.classList.add('easing');
      clearTimeout(eased.timer);
      eased.timer = setTimeout(() => holder.classList.remove('easing'), 400);
    }
    const sizeContext = () => ({ layout: kindNow(), count: order.length, box: box(), cols: mode().cols, base: sharesNow() });
    const single = () => isSingle(box(), full);

    function resize(axis, px) {
      if (!focus || single()) return;
      const next = resizeKey({ ...sizeContext(), index: order.indexOf(focus), axis, px });
      if (!next) { onNotice(kindNow() === 'scroll' && axis === 'y' ? '左右排的每一欄都是整個高度' : '這一格旁邊沒有可以讓的地方'); return; }
      eased();
      showShares(next);
      keepShares();
    }

    function even() {
      eased();
      sizes = withShares(sizes, space, kindNow(), {});
      draw();
      keepShares();
    }

    const gapLines = () => {
      if (single()) return [];
      const placed = rects();
      const inner = kindNow() === 'scroll' ? rowDividers(placed, box()) : dividers(order.length, box(), sharesNow());
      return inner;
    };
    const drag = root.FlaudeTileDrag.create(doc, {
      holder,
      within: (pos) => within(pos),
      indexAt: (pos) => tileAt(rects(), pos),
      rectOf: (index) => rects()[index] || null,
      lines: gapLines,
      focus: (index) => setFocus(order[index]),
      elOf: (index) => (tiles[order[index]] ? tiles[order[index]].el : null),
      base: sharesNow,
      sized: (base, what, dx, dy) => {
        const context = { ...sizeContext(), base };
        if (what.line) {
          const line = what.line;
          const delta = line.axis === 'x' ? dx : dy;
          showShares(kindNow() === 'scroll' ? resizeEdge({ ...context, index: line.column, side: 'right', delta })
            : root.FlaudeLayout.moveDivider(order.length, box(), base, line.split, delta));
          return;
        }
        const wide = resizeEdge({ ...context, index: what.index, side: what.sides.x, delta: dx });
        showShares(resizeEdge({ ...context, base: wide, index: what.index, side: what.sides.y, delta: dy }));
      },
      keep: keepShares,
      swap: (from, to) => swapPlaces(from, to),
      even: (line) => {
        const list = sharesNow().slice();
        if (kindNow() === 'scroll') { list[line.column] = undefined; list[line.column + 1] = undefined; } else list[line.split] = undefined;
        eased();
        sizes = withShares(sizes, space, kindNow(), sharesMap(order, list, kindNow()));
        draw();
        keepShares();
      },
    });

    function toggleFull() {
      if (!focus) return;
      full = !full;
      draw();
      tell();
    }

    const say = (url, body) => post(url, body).then(() => onNotice(''), (err) => onNotice(err.message));
    /** The change shows at once and names its workspace: a second press, or one right after Alt+2, counts from it. */
    function setMode(change) {
      const n = aim || space;
      const patch = change(modeOf(modes, n));
      if (!patch) return;
      modes = withMode(modes, n, patch);
      draw();
      say('/api/mode', { n, ...patch });
    }
    const toggleLayout = () => setMode((now) => ({ layout: nextLayout(now.layout) }));
    /** Alt+D: 1, 2 or 3 columns to a screen, on a left-to-right workspace only. */
    const cycleCols = () => setMode((now) => {
      if (now.layout === 'scroll') return { cols: nextCols(now.cols) };
      onNotice('左右排的工作區才能選幾欄（Alt+L 換排法）');
      return null;
    });
    // Alt+Shift+R: the name shows at once; the server keeps it and tells every page.
    const namer = root.FlaudeSpaceName.create(doc, {
      bar,
      given: (n) => names[n] || '',
      keep: (n, name) => { names = withName(names, n, name); say('/api/space/name', { n, name }); },
      done: () => { bar.dataset.html = ''; drawBar(); if (tiles[focus]) tiles[focus].focus(); },
    });

    const goSpace = (n) => { if (n === (aim || space)) return; aim = n; post('/api/space', { n }).catch((err) => { aim = 0; onNotice(err.message); }); };

    // The holder changes size with the window and when the side columns fold or open.
    new ResizeObserver(draw).observe(holder);
    doc.addEventListener('visibilitychange', tell);
    bar.addEventListener('click', (event) => {
      const mark = event.target.closest('.ws');
      if (!mark) return;
      if (Number(mark.dataset.n) === space) toggleLayout();
      else goSpace(Number(mark.dataset.n));
    });

    return {
      apply, setConv, setItems, move, swap, resize, even, toggleFull, toggleLayout, cycleCols, tell, goSpace,
      renameSpace: () => namer.open(aim || space),
      /** What workspace n is called, for the list, notices and labels. */
      spaceLabel: (n) => root.FlaudeSpaces.label(local(), convs, names, n),
      /** This page is about to ask for something that moves the focus: the server's next word is followed. */
      expect: () => { askedAt = Date.now(); },
      stepSpace: (dir) => goSpace(step(local(), aim || space, dir)),
      sendTo: (n) => { if (focus && n !== space) say('/api/move', { id: focus, n }); },
      onItem: (conv, item) => { if (tiles[conv]) tiles[conv].onItem(item); },
      /** A file open in a tile changed on disk (lib/fileroutes.js). */
      /** LocalMonkey took a script's new version, or did not (lib/sitetool.js): the tiles showing its site hear of it. */
      onSite: (change) => Object.values(tiles).filter((tile) => tile.kind === 'site' && tile.file && tile.file.toLowerCase() === String(change.path).toLowerCase()).forEach((tile) => tile.onSite(change)),
      onFile: (change) => Object.values(tiles).filter((tile) => tile.kind === 'file' && tile.file.toLowerCase() === String(change.path).toLowerCase()).forEach((tile) => tile.onDisk(change)),
      onDelta: (conv, id, text) => { if (tiles[conv]) tiles[conv].onDelta(id, text); },
      focused: () => tiles[focus] || null,
      /** The tile an element of the page belongs to. */
      at: (el) => Object.values(tiles).find((tile) => tile.el === el) || null,
      focusId: () => focus,
      byId: (id) => tiles[id] || null,
      /** Something installed now takes text, or no longer does: the cards' 送去 follows. */
      redecorate: () => Object.values(tiles).forEach((tile) => tile.redecorate()),
      summaryOf: (id) => convs[id] || null,
      setWelcome: (next) => { welcome = next; Object.values(tiles).forEach((tile) => tile.setWelcome(next)); },
      drafts: () => Object.keys(tiles).map((id) => tiles[id].draft()),
      setDrafts: (drafts) => drafts.forEach((draft) => { if (tiles[draft.id]) tiles[draft.id].setDraft(draft); }),
      refocus: () => { if (tiles[focus]) tiles[focus].focus(); },
    };
  }

  root.FlaudeTiles = { create };
})(self);
