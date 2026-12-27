/**
 * Where the tiles go. Nothing is dragged: the layout is worked out from the order of the tiles alone,
 * as Hyprland's dwindle does, or as its scrolling layout does (a row of columns). Runs in the browser and in node tests.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.FlaudeLayout = api;
})(typeof self !== 'undefined' ? self : this, function () {
  // Under this width tiles side by side are too thin to read: one shows at a time.
  const NARROW = 700;
  const SIDES = { left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1] };

  // The least a tile is made, by a share or a drag: a line of text and its header still fit.
  const MIN = { w: 260, h: 150 };

  /** How long the first part of a split is: its share (a half unless he chose), kept to the least sizes on both sides. */
  function firstLength(length, share, least) {
    const wanted = length * (Number.isFinite(share) ? share : 0.5);
    return length < least * 2 ? length / 2 : clamp(wanted, least, length - least);
  }

  /**
   * Dwindle's splits in order: split i gives tile i its part of what is left, side by side when that is wider
   * than tall. `ratios[i]` is split i's share for tile i (a half when not given).
   * @returns {Array<{rest:object, axis:'x'|'y', first:number}>}
   */
  function splitsOf(count, box, ratios = []) {
    const splits = [];
    let rest = { x: 0, y: 0, w: box.w, h: box.h };
    for (let i = 0; i < count - 1; i += 1) {
      const axis = rest.w > rest.h ? 'x' : 'y';
      const first = axis === 'x' ? firstLength(rest.w, ratios[i], MIN.w) : firstLength(rest.h, ratios[i], MIN.h);
      splits.push({ rest, axis, first });
      rest = axis === 'x' ? { ...rest, x: rest.x + first, w: rest.w - first } : { ...rest, y: rest.y + first, h: rest.h - first };
    }
    return splits;
  }

  /** The first tile takes its share (half), the rest keep sharing what is left: side by side when wider than tall. */
  function dwindle(count, box, ratios = []) {
    if (count < 1) return [];
    const splits = splitsOf(count, box, ratios);
    const rects = splits.map(({ rest, axis, first }) => (axis === 'x' ? { ...rest, w: first } : { ...rest, h: first }));
    const last = splits.length ? splits[splits.length - 1] : null;
    const end = !last ? { x: 0, y: 0, w: box.w, h: box.h }
      : last.axis === 'x' ? { ...last.rest, x: last.rest.x + last.first, w: last.rest.w - last.first } : { ...last.rest, y: last.rest.y + last.first, h: last.rest.h - last.first };
    return rects.concat(end);
  }

  /** The lines between tiles: one per split, where it lies across the page (x for side by side). */
  function dividers(count, box, ratios = []) {
    return splitsOf(count, box, ratios).map(({ rest, axis, first }, split) => ({
      split, axis, pos: axis === 'x' ? rest.x + first : rest.y + first,
      from: axis === 'x' ? rest.y : rest.x, to: axis === 'x' ? rest.y + rest.h : rest.x + rest.w,
    }));
  }

  /** The shares with split `split` moved by `delta` pixels (toward right or down when positive), kept to the least sizes. */
  function moveDivider(count, box, ratios, split, delta) {
    const at = splitsOf(count, box, ratios)[split];
    if (!at) return ratios;
    const length = at.axis === 'x' ? at.rest.w : at.rest.h;
    const least = at.axis === 'x' ? MIN.w : MIN.h;
    const first = length < least * 2 ? length / 2 : clamp(at.first + delta, least, length - least);
    const next = Array.from({ length: Math.max(ratios.length, split + 1) }, (_, i) => ratios[i]);
    next[split] = first / length;
    return next;
  }

  /**
   * The split that is a tile's edge on one side, -1 when that edge is the page's. In dwindle what is left always
   * reaches the bottom right corner: a tile's right or bottom edge is its own split (when it runs that way), its
   * left or top edge the split before it that runs that way.
   * @param {'left'|'right'|'top'|'bottom'} side
   */
  function edgeSplit(count, box, ratios, index, side) {
    const splits = splitsOf(count, box, ratios);
    const axis = side === 'left' || side === 'right' ? 'x' : 'y';
    if (side === 'right' || side === 'bottom') return splits[index] && splits[index].axis === axis ? index : -1;
    for (let j = Math.min(index, splits.length) - 1; j >= 0; j -= 1) if (splits[j].axis === axis) return j;
    return -1;
  }

  const isSingle = (box, full) => Boolean(full) || box.w < NARROW;
  const clamp = (value, low, high) => Math.min(Math.max(value, low), high);

  /**
   * Each column's width: a screen's width over `cols` times its own factor (1 when not given), never under the
   * least width nor over the screen. Fewer columns than `cols` fill the whole width in their proportions.
   */
  function columnWidths(count, box, cols, factors = []) {
    const unit = box.w / Math.max(1, Math.min(count, cols));
    const raw = Array.from({ length: count }, (_, i) => clamp(unit * (Number.isFinite(factors[i]) ? factors[i] : 1), Math.min(MIN.w, box.w), box.w));
    if (count > cols) return raw;
    const sum = raw.reduce((a, b) => a + b, 0) || 1;
    return raw.map((w) => (w * box.w) / sum);
  }

  const sumTo = (widths, end) => widths.slice(0, end).reduce((a, b) => a + b, 0);

  /**
   * Hyprland's scrolling layout: full-height columns in a row, `cols` of them to a screen, the row
   * sliding sideways. `first` is the column at the left edge. Fewer columns than `cols` share the whole
   * width. A column not wholly on the screen is `off`, not hidden: it keeps its size, so an answer streams into it.
   * @param {{first?:number, cols?:number, widths?:number[]}} how widths in pixels (columnWidths), even when not given
   */
  function columns(count, box, { first = 0, cols = 2, widths = null } = {}) {
    const sized = widths && widths.length === count ? widths : columnWidths(count, box, cols);
    const left = sumTo(sized, first);
    return sized.map((w, i) => {
      const x = sumTo(sized, i) - left;
      const off = x < -1 || x + w > box.w + 1;
      // Partly on the screen (a column beside it was made narrower): shown as far as it reaches, so no desk is left bare.
      return { x, y: 0, w, h: box.h, hidden: false, off, part: off && x < box.w - 1 && x + w > 1 };
    });
  }

  /** How a row fits: the columns' widths and the screen's, or the even columns `cols` to a screen when not given. */
  function fitOf(count, cols, fit) {
    if (fit && fit.widths && fit.widths.length === count) return fit;
    const shown = Math.max(1, Math.min(count, cols));
    // Even columns, in pixels of a hundred (the tolerance of a pixel below is in pixels).
    return { widths: Array.from({ length: count }, () => 100), w: shown * 100 };
  }
  const inView = (fit, first, i) => i >= first && sumTo(fit.widths, i + 1) - sumTo(fit.widths, first) <= fit.w + 1;
  /**
   * The furthest the row slides: no further than it takes to show the last column whole. With even columns
   * that leaves no empty space after it; with uneven ones, as little as showing it whole allows.
   */
  function lastFirst(fit, count) {
    let first = 0;
    while (first < count - 1 && !inView(fit, first, count - 1)) first += 1;
    return first;
  }

  /**
   * The column at the left edge. The strip moves only as far as it must to bring the focused column fully into
   * view (the "fit" way of a scrolling window manager): in view already, nothing moves; out on the left, it becomes
   * the leftmost column; out on the right, the rightmost. No empty space at either end.
   * @param {number} prev where the view stood
   */
  function firstFor(prev, focus, count, cols, fitted) {
    const fit = fitOf(count, cols, fitted);
    const stood = clamp(prev, 0, lastFirst(fit, count));
    if (focus < 0) return stood;
    if (focus < stood) return focus;
    if (inView(fit, stood, focus)) return stood;
    let first = stood;
    while (first < focus && !inView(fit, first, focus)) first += 1;
    return first;
  }

  /**
   * A key along the row. The next tile is in view: focus goes to it and nothing slides. It is out of view: the row
   * slides one column and focus stays where it is, so the tile that was at the edge is now at the other side with
   * the next one beside it; the press after that moves focus onto it. When the slide would take the focused column
   * itself out of view (a wide one), focus moves on at once. At the end of the row nothing happens.
   * @param {number} first the column at the left edge  @param {'left'|'right'} dir
   * @returns {{first:number, focus:number}}
   */
  function stepAlong(first, focus, count, cols, dir, fitted) {
    const fit = fitOf(count, cols, fitted);
    const last = lastFirst(fit, count);
    const stood = clamp(first, 0, last);
    const to = focus + (dir === 'right' ? 1 : -1);
    if (to < 0 || to >= count) return { first: stood, focus };
    if (inView(fit, stood, to)) return { first: stood, focus: to };
    const slid = clamp(stood + (dir === 'right' ? 1 : -1), 0, last);
    if (inView(fit, slid, focus)) return { first: slid, focus };
    // A column too wide to keep in view beside the next one (one column to a screen, or one made wider): focus goes on
    // to the next column and the row brings it into view, as Enter on it would.
    return { first: firstFor(stood, to, count, cols, fit), focus: to };
  }

  /**
   * @param {{focus?:number, full?:boolean, layout?:'tiling'|'scroll', cols?:number, first?:number, shares?:Array<number|undefined>}} how
   *   shares by place: dwindle's split shares, or the row's column factors
   * @returns {Array<{x,y,w,h,hidden,off?}>} one per tile; on a narrow page or a filled tile only the focused one shows
   */
  function arrange(count, box, { focus = 0, full = false, layout = 'tiling', cols = 2, first = 0, shares = [] } = {}) {
    if (isSingle(box, full)) {
      return Array.from({ length: count }, (_, i) => ({ x: 0, y: 0, w: box.w, h: box.h, hidden: i !== focus }));
    }
    if (layout === 'scroll') return columns(count, box, { first, cols, widths: columnWidths(count, box, cols, shares) });
    return dwindle(count, box, shares).map((rect) => ({ ...rect, hidden: false }));
  }

  const POINTER_STEP = 4;
  /**
   * Whether the pointer has really moved since `anchor` (where it was when focus was last set), with no button
   * down. A layout that shifts under a still pointer, a tremble, and a drag are not moves.
   * @param {{x:number, y:number}|null} anchor  @param {{x:number, y:number}} pos  @param {number} buttons
   */
  function pointerMoved(anchor, pos, buttons) {
    if (!anchor || buttons) return false;
    return Math.abs(pos.x - anchor.x) + Math.abs(pos.y - anchor.y) >= POINTER_STEP;
  }

  /**
   * The tile a point is over, by where the tiles are placed and not by where a slide has got to; -1 for none.
   * @param {Array<{x,y,w,h,hidden?}>} rects  @param {{x:number, y:number}} pos in the holder's own coordinates
   */
  function tileAt(rects, pos) {
    return rects.findIndex((rect) => !rect.hidden && pos.x >= rect.x && pos.x < rect.x + rect.w && pos.y >= rect.y && pos.y < rect.y + rect.h);
  }

  /**
   * Whether the pointer takes focus to the tile it is over. It does when it has crossed into that tile: a
   * pointer still inside `home`, the tile it was over when the tiles were last drawn, takes nothing, however
   * far the hand moves in it. So focus the keys moved stays where the keys put it.
   * @param {{anchor:object|null, pos:object, buttons:number, home:number, over:number, focus:number}} seen  tiles by index, -1 for none
   */
  function pointerTakes({ anchor, pos, buttons, home, over, focus }) {
    if (over < 0 || over === focus || over === home) return false;
    return pointerMoved(anchor, pos, buttons);
  }

  /** The tile the pointer rests in after a move that took no focus: the focused one once the pointer is inside it. */
  function restsIn({ home, over, focus }) {
    return over >= 0 && over === focus ? over : home;
  }

  /** The line between tiles a point is on (within `reach` pixels), or null. */
  function gapAt(lines, pos, reach) {
    return lines.find((line) => {
      const along = line.axis === 'x' ? pos.y : pos.x;
      const across = line.axis === 'x' ? pos.x : pos.y;
      return Math.abs(across - line.pos) <= reach && along >= line.from && along <= line.to;
    }) || null;
  }

  /** The gaps of a row on the screen: after each column wholly on it but the last one there, by its index. */
  function rowDividers(rects, box) {
    return rects.map((rect, column) => ({ rect, column }))
      .filter(({ rect, column }) => !rect.off && rects[column + 1] && !rects[column + 1].off)
      .map(({ rect, column }) => ({ column, axis: 'x', pos: rect.x + rect.w, from: 0, to: box.h }));
  }

  /**
   * The shares after one edge of a tile moved by `delta` pixels (right or down positive). In tiling that edge is a
   * split (edgeSplit); in a row only a column's own width changes, from either side.
   * @param {{layout:string, count:number, box:object, cols:number, base:Array, index:number, side:string, delta:number}} how
   */
  function resizeEdge({ layout, count, box, cols, base, index, side, delta }) {
    if (layout === 'scroll') {
      if (side !== 'left' && side !== 'right') return base;
      const unit = box.w / Math.max(1, Math.min(count, cols));
      const now = columnWidths(count, box, cols, base)[index];
      const next = Array.from({ length: Math.max(base.length, index + 1) }, (_, i) => base[i]);
      next[index] = (now + (side === 'right' ? delta : -delta)) / unit;
      return next;
    }
    const split = edgeSplit(count, box, base, index, side);
    return split < 0 ? base : moveDivider(count, box, base, split, delta);
  }

  /**
   * Alt+- and Alt+= (Shift: height): the tile `px` pixels bigger or smaller, by its right or bottom edge when it
   * has one there, else its left or top edge. null when it has no edge to move that way.
   */
  function resizeKey({ layout, count, box, cols, base, index, axis, px }) {
    if (count < 2 && layout !== 'scroll') return null;
    if (layout === 'scroll') return axis === 'x' ? resizeEdge({ layout, count, box, cols, base, index, side: 'right', delta: px }) : null;
    const [end, start] = axis === 'x' ? ['right', 'left'] : ['bottom', 'top'];
    if (edgeSplit(count, box, base, index, end) >= 0) return resizeEdge({ layout, count, box, cols, base, index, side: end, delta: px });
    if (edgeSplit(count, box, base, index, start) >= 0) return resizeEdge({ layout, count, box, cols, base, index, side: start, delta: -px });
    return null;
  }

  const SHARE_LIMITS = { tiling: [0.05, 0.95], scroll: [0.2, 4] };
  /** The shares by place as the workspace keeps them: by tile, in range, the usual ones left out by the keeper. */
  function sharesMap(order, list, layout) {
    const [low, high] = SHARE_LIMITS[layout] || SHARE_LIMITS.tiling;
    return Object.fromEntries(order.map((id, i) => [id, list[i]]).filter(([, value]) => Number.isFinite(value))
      .map(([id, value]) => [id, Math.round(clamp(value, low, high) * 1000) / 1000]));
  }

  const MAX_SPACE = 9;
  /** The left-edge column of each workspace as the page noted it down, from the note's text; {} when it cannot be read. */
  function firstsFrom(text) {
    let noted = null;
    try { noted = JSON.parse(text); } catch { return {}; }
    if (!noted || typeof noted !== 'object' || Array.isArray(noted)) return {};
    const good = ([n, first]) => Number.isInteger(Number(n)) && Number(n) >= 1 && Number(n) <= MAX_SPACE && Number.isInteger(first) && first >= 0;
    return Object.fromEntries(Object.entries(noted).filter(good));
  }

  const overlap = (a0, a1, b0, b1) => Math.min(a1, b1) - Math.max(a0, b0) > 1;

  /** How far `to` lies from `from` on that side, or null when it is not on that side at all. */
  function reach(from, to, [dx, dy]) {
    const gap = dx > 0 ? to.x - (from.x + from.w) : dx < 0 ? from.x - (to.x + to.w)
      : dy > 0 ? to.y - (from.y + from.h) : from.y - (to.y + to.h);
    if (gap < -1) return null;
    const shares = dx !== 0 ? overlap(from.y, from.y + from.h, to.y, to.y + to.h) : overlap(from.x, from.x + from.w, to.x, to.x + to.w);
    const across = dx !== 0 ? Math.abs(to.y + to.h / 2 - (from.y + from.h / 2)) : Math.abs(to.x + to.w / 2 - (from.x + from.w / 2));
    return { shares, gap, across };
  }

  /** The index of the tile to go to from `index` in a direction; `index` itself at an edge. */
  function neighbour(rects, index, dir) {
    const count = rects.length;
    if (count < 2 || !rects[index]) return index;
    if (rects.some((rect) => rect.hidden)) {
      const step = dir === 'right' || dir === 'down' ? 1 : -1;
      return (index + step + count) % count;
    }
    const found = rects
      .map((rect, i) => ({ i, at: i === index ? null : reach(rects[index], rect, SIDES[dir]) }))
      .filter((entry) => entry.at)
      .sort((a, b) => (Number(b.at.shares) - Number(a.at.shares)) || (a.at.gap - b.at.gap) || (a.at.across - b.at.across) || (a.i - b.i));
    return found.length ? found[0].i : index;
  }

  function swapped(order, a, b) {
    return order.map((id, i) => (i === a ? order[b] : i === b ? order[a] : id));
  }

  /** "2/3": a tile's place among the tiles. */
  function placeOf(order, id) {
    const at = order.indexOf(id);
    return at === -1 ? '' : `${at + 1}/${order.length}`;
  }

  return { dwindle, dividers, moveDivider, edgeSplit, gapAt, rowDividers, resizeEdge, resizeKey, sharesMap, columns, columnWidths, firstFor, stepAlong, pointerMoved, tileAt, pointerTakes, restsIn, firstsFrom, arrange, neighbour, swapped, placeOf, isSingle, NARROW, MIN };
});
