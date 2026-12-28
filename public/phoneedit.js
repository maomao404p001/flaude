/**
 * A picture edited before it goes from the phone: tapped on its thumbnail over the line (public/phonepics.js), it
 * opens over the whole screen to be cropped, made smaller, and marked with a pen, a box, an arrow or words.
 * The original is kept by the strip: opened again, the same crop and marks come back to be changed or taken off.
 * Done, the picture is drawn anew (the crop, then the marks, at the size picked) and stands in place of the old one.
 * Marks and the crop are kept in the original's own pixels, so the size picked last changes nothing of them.
 */
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.FlaudePhoneEdit = api;
})(typeof self !== 'undefined' ? self : this, function (root) {
  const COLORS = ['#e5484d', '#f5a524', '#30a46c', '#0090ff', '#ffffff', '#111111'];
  // 0: the crop as it is. Never made larger than it is.
  const SIZES = [{ label: '原本', side: 0 }, { label: '大', side: 2048 }, { label: '中', side: 1280 }, { label: '小', side: 800 }];
  const TOOLS = [['crop', '裁剪'], ['pen', '畫筆'], ['box', '方框'], ['arrow', '箭頭'], ['text', '文字'], ['erase', '擦掉']];
  // How near a finger must be to a corner of the crop to take it, in CSS px.
  const GRAB = 30;
  // The smallest crop, in the picture's own pixels.
  const MIN_CROP = 16;
  const QUALITY = 0.9;

  /** The whole of a w×h picture shown in a box: its scale and where its top left corner stands. */
  function fit(w, h, boxW, boxH) {
    const scale = Math.min(boxW / w, boxH / h);
    return { scale, x: (boxW - w * scale) / 2, y: (boxH - h * scale) / 2 };
  }

  /** A crop kept inside the picture and no smaller than MIN_CROP (or the picture, when that is smaller). */
  function clampRect(r, W, H) {
    let x0 = Math.min(r.x, r.x + r.w);
    let y0 = Math.min(r.y, r.y + r.h);
    let x1 = Math.max(r.x, r.x + r.w);
    let y1 = Math.max(r.y, r.y + r.h);
    x0 = Math.max(0, Math.min(W, x0)); x1 = Math.max(0, Math.min(W, x1));
    y0 = Math.max(0, Math.min(H, y0)); y1 = Math.max(0, Math.min(H, y1));
    const minW = Math.min(MIN_CROP, W);
    const minH = Math.min(MIN_CROP, H);
    if (x1 - x0 < minW) { x1 = Math.min(W, x0 + minW); x0 = x1 - minW; }
    if (y1 - y0 < minH) { y1 = Math.min(H, y0 + minH); y0 = y1 - minH; }
    return { x: Math.round(x0), y: Math.round(y0), w: Math.round(x1 - x0), h: Math.round(y1 - y0) };
  }

  /** The size the edited picture is drawn at: the crop's, or smaller so its longer side is at most `side`. */
  function outSize(crop, side) {
    const scale = side ? Math.min(1, side / Math.max(crop.w, crop.h)) : 1;
    return { width: Math.max(1, Math.round(crop.w * scale)), height: Math.max(1, Math.round(crop.h * scale)) };
  }

  /** Which part of the crop (on the screen) a finger at px,py takes: a corner, its inside, or nothing. */
  function grabOf(rect, px, py, near = GRAB) {
    const corners = { nw: [rect.x, rect.y], ne: [rect.x + rect.w, rect.y], sw: [rect.x, rect.y + rect.h], se: [rect.x + rect.w, rect.y + rect.h] };
    let best = '';
    let bestD = near;
    for (const [name, [cx, cy]] of Object.entries(corners)) {
      const d = Math.hypot(px - cx, py - cy);
      if (d <= bestD) { best = name; bestD = d; }
    }
    if (best) return best;
    return px > rect.x && px < rect.x + rect.w && py > rect.y && py < rect.y + rect.h ? 'move' : '';
  }

  /** The crop after a finger that took `which` of `start` moved by dx,dy (picture pixels); 'new' draws one afresh from the start point. */
  function dragCrop(start, which, dx, dy, W, H) {
    if (which === 'move') {
      const x = Math.max(0, Math.min(W - start.w, start.x + dx));
      const y = Math.max(0, Math.min(H - start.h, start.y + dy));
      return { x: Math.round(x), y: Math.round(y), w: start.w, h: start.h };
    }
    let x0 = start.x;
    let y0 = start.y;
    let x1 = start.x + start.w;
    let y1 = start.y + start.h;
    if (which === 'new') { x1 = x0 + dx; y1 = y0 + dy; }
    if (which === 'nw' || which === 'sw') x0 += dx;
    if (which === 'ne' || which === 'se') x1 += dx;
    if (which === 'nw' || which === 'ne') y0 += dy;
    if (which === 'sw' || which === 'se') y1 += dy;
    return clampRect({ x: x0, y: y0, w: x1 - x0, h: y1 - y0 }, W, H);
  }

  /** The two short strokes of an arrow's head at x1,y1. */
  function arrowHead(x0, y0, x1, y1, len) {
    const a = Math.atan2(y1 - y0, x1 - x0);
    const spread = Math.PI / 7;
    return [[x1 - len * Math.cos(a - spread), y1 - len * Math.sin(a - spread)], [x1 - len * Math.cos(a + spread), y1 - len * Math.sin(a + spread)]];
  }

  /** A mark drawn on a 2D context in the picture's own pixels. */
  function paint(pen, mark) {
    pen.save();
    pen.strokeStyle = mark.c;
    pen.fillStyle = mark.c;
    pen.lineWidth = mark.w;
    pen.lineCap = 'round';
    pen.lineJoin = 'round';
    if (mark.t === 'pen') {
      pen.beginPath();
      mark.p.forEach(([x, y], i) => (i ? pen.lineTo(x, y) : pen.moveTo(x, y)));
      if (mark.p.length === 1) pen.lineTo(mark.p[0][0] + 0.01, mark.p[0][1]);
      pen.stroke();
    } else if (mark.t === 'box') {
      pen.strokeRect(Math.min(mark.a[0], mark.b[0]), Math.min(mark.a[1], mark.b[1]), Math.abs(mark.b[0] - mark.a[0]), Math.abs(mark.b[1] - mark.a[1]));
    } else if (mark.t === 'arrow') {
      const [[hx0, hy0], [hx1, hy1]] = arrowHead(mark.a[0], mark.a[1], mark.b[0], mark.b[1], mark.w * 4);
      pen.beginPath();
      pen.moveTo(mark.a[0], mark.a[1]); pen.lineTo(mark.b[0], mark.b[1]);
      pen.moveTo(hx0, hy0); pen.lineTo(mark.b[0], mark.b[1]); pen.lineTo(hx1, hy1);
      pen.stroke();
    } else if (mark.t === 'text') {
      pen.font = `600 ${mark.s}px system-ui, -apple-system, "Noto Sans CJK TC", sans-serif`;
      pen.textBaseline = 'middle';
      // An outline of the other shade, so the words read on any picture.
      pen.lineWidth = Math.max(2, mark.s / 7);
      pen.strokeStyle = mark.c === '#111111' ? '#ffffff' : '#000000';
      pen.strokeText(mark.text, mark.x, mark.y);
      pen.fillText(mark.text, mark.x, mark.y);
    }
    pen.restore();
  }

  /** A mark too small to be meant (a tap with the box or the arrow). */
  /** How far a point is from the segment a–b. */
  function toSegment(px, py, [ax, ay], [bx, by]) {
    const dx = bx - ax;
    const dy = by - ay;
    const len = dx * dx + dy * dy;
    const t = len ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len)) : 0;
    return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
  }

  /** The topmost mark within `reach` of x,y (the picture's own pixels), by its index; -1 when none is. */
  function markAt(marks, x, y, reach) {
    for (let i = marks.length - 1; i >= 0; i -= 1) {
      const m = marks[i];
      const near = reach + (m.w || 0) / 2;
      let d = Infinity;
      if (m.t === 'pen') d = m.p.length === 1 ? Math.hypot(x - m.p[0][0], y - m.p[0][1]) : Math.min(...m.p.slice(1).map((pt, j) => toSegment(x, y, m.p[j], pt)));
      else if (m.t === 'arrow') d = toSegment(x, y, m.a, m.b);
      else if (m.t === 'box') {
        const [x0, y0, x1, y1] = [Math.min(m.a[0], m.b[0]), Math.min(m.a[1], m.b[1]), Math.max(m.a[0], m.b[0]), Math.max(m.a[1], m.b[1])];
        d = Math.min(toSegment(x, y, [x0, y0], [x1, y0]), toSegment(x, y, [x1, y0], [x1, y1]), toSegment(x, y, [x1, y1], [x0, y1]), toSegment(x, y, [x0, y1], [x0, y0]));
      } else if (m.t === 'text') {
        // Words are taken anywhere in the box they stand in: a CJK letter is about as wide as it is tall.
        const inX = x >= m.x - reach && x <= m.x + [...m.text].length * m.s + reach;
        d = inX && Math.abs(y - m.y) <= m.s / 2 + reach ? 0 : Infinity;
      }
      if (d <= near) return i;
    }
    return -1;
  }

  const tooSmall = (mark, minLen) => (mark.t === 'box' || mark.t === 'arrow') && Math.hypot(mark.b[0] - mark.a[0], mark.b[1] - mark.a[1]) < minLen;

  /**
   * The edited picture drawn whole: the crop, then the marks, at the size picked, on white (a JPEG has nothing see-through).
   * @returns {HTMLCanvasElement}
   */
  function render(doc, img, state) {
    const { crop } = state;
    const size = outSize(crop, SIZES[state.size || 0].side);
    const canvas = doc.createElement('canvas');
    canvas.width = size.width;
    canvas.height = size.height;
    const pen = canvas.getContext('2d');
    pen.fillStyle = '#fff';
    pen.fillRect(0, 0, size.width, size.height);
    pen.drawImage(img, crop.x, crop.y, crop.w, crop.h, 0, 0, size.width, size.height);
    const k = size.width / crop.w;
    pen.setTransform(k, 0, 0, k, -crop.x * k, -crop.y * k);
    state.marks.forEach((mark) => paint(pen, mark));
    return canvas;
  }

  /** @param {Document} doc @param {{onNotice:(text:string)=>void}} deps */
  function create(doc, { onNotice }) {
    let sheet = null;
    let img = null;
    let state = null;
    let undo = [];
    let tool = 'pen';
    let color = COLORS[0];
    let finish = null;
    let drag = null;
    let textAt = null;
    let view = { scale: 1, x: 0, y: 0 };

    const W = () => img.naturalWidth;
    const H = () => img.naturalHeight;
    const part = (name) => sheet.querySelector(`[data-pe="${name}"]`);

    function build() {
      sheet = doc.createElement('div');
      sheet.id = 'pic-edit';
      sheet.hidden = true;
      sheet.setAttribute('role', 'dialog');
      sheet.setAttribute('aria-label', '編輯圖片');
      sheet.innerHTML = '<div class="pe-top"><button type="button" data-pe="cancel">取消</button><span class="pe-top-mid"><button type="button" data-pe="undo" class="pe-undo">↶ 復原</button><button type="button" data-pe="clear" class="pe-undo">全部清掉</button></span><button type="button" data-pe="done" class="pe-done">完成</button></div>'
        + '<div class="pe-stage" data-pe="stage"><canvas data-pe="canvas"></canvas></div>'
        + '<div class="pe-text" data-pe="textbar" hidden><input type="text" data-pe="text" enterkeyhint="done" placeholder="要寫的字" aria-label="要寫的字"><button type="button" data-pe="text-ok">加上</button></div>'
        + `<div class="pe-row pe-colors"><span data-pe="colors">${COLORS.map((c) => `<button type="button" data-color="${c}" aria-label="顏色"></button>`).join('')}</span><span class="pe-crop-acts" data-pe="cropacts"><button type="button" data-pe="crop-reset">整張</button></span><span class="pe-erase-hint" data-pe="erasehint">點一下或劃過要擦掉的標記</span><button type="button" data-pe="size" class="pe-size"></button></div>`
        + `<div class="pe-row pe-tools" data-pe="tools">${TOOLS.map(([key, label]) => `<button type="button" data-tool="${key}">${label}</button>`).join('')}</div>`;
      doc.body.appendChild(sheet);
      // Set here, not in the markup: the page's policy refuses a style written there.
      sheet.querySelectorAll('[data-color]').forEach((b) => b.style.setProperty('--c', b.dataset.color));
      const canvas = part('canvas');
      canvas.addEventListener('pointerdown', down);
      canvas.addEventListener('pointermove', move);
      canvas.addEventListener('pointerup', up);
      canvas.addEventListener('pointercancel', up);
      part('cancel').addEventListener('click', () => close(null));
      part('done').addEventListener('click', done);
      part('undo').addEventListener('click', back);
      part('clear').addEventListener('click', () => { if (!state.marks.length) return; undo.push({ cleared: state.marks }); state.marks = []; drawBar(); redraw(); });
      part('size').addEventListener('click', () => { state.size = ((state.size || 0) + 1) % SIZES.length; drawBar(); });
      part('crop-reset').addEventListener('click', () => { undo.push({ crop: state.crop }); state.crop = { x: 0, y: 0, w: W(), h: H() }; redraw(); });
      part('tools').addEventListener('click', (event) => { const b = event.target.closest('[data-tool]'); if (b) pick(b.dataset.tool); });
      part('colors').addEventListener('click', (event) => { const b = event.target.closest('[data-color]'); if (b) { color = b.dataset.color; drawBar(); } });
      part('text-ok').addEventListener('click', addText);
      part('text').addEventListener('keydown', (event) => { if (event.key === 'Enter') { event.preventDefault(); addText(); } });
      root.addEventListener('resize', () => { if (!sheet.hidden) redraw(); });
    }

    function pick(next) {
      tool = next;
      textAt = null;
      part('textbar').hidden = true;
      drawBar();
      redraw();
    }

    function drawBar() {
      sheet.querySelectorAll('[data-tool]').forEach((b) => b.classList.toggle('on', b.dataset.tool === tool));
      sheet.querySelectorAll('[data-color]').forEach((b) => b.classList.toggle('on', b.dataset.color === color));
      part('colors').hidden = tool === 'crop' || tool === 'erase';
      part('cropacts').hidden = tool !== 'crop';
      part('erasehint').hidden = tool !== 'erase';
      part('clear').disabled = !state.marks.length;
      const size = outSize(state.crop, SIZES[state.size || 0].side);
      part('size').textContent = `${SIZES[state.size || 0].label} ${size.width}×${size.height}`;
      part('undo').disabled = !undo.length;
    }

    /** What is shown: in 裁剪 the whole picture with the crop over it, else the crop alone. */
    function shown() { return tool === 'crop' ? { x: 0, y: 0, w: W(), h: H() } : state.crop; }

    function redraw() {
      const canvas = part('canvas');
      const box = part('stage').getBoundingClientRect();
      const ratio = root.devicePixelRatio || 1;
      canvas.width = Math.max(1, Math.round(box.width * ratio));
      canvas.height = Math.max(1, Math.round(box.height * ratio));
      canvas.style.width = `${box.width}px`;
      canvas.style.height = `${box.height}px`;
      const area = shown();
      const pad = 12;
      view = fit(area.w, area.h, Math.max(1, box.width - pad * 2), Math.max(1, box.height - pad * 2));
      view.x += pad; view.y += pad;
      const pen = canvas.getContext('2d');
      pen.setTransform(ratio, 0, 0, ratio, 0, 0);
      pen.clearRect(0, 0, box.width, box.height);
      // The picture's pixels to the screen's: x on screen = view.x + (ix - area.x) * view.scale.
      pen.save();
      pen.translate(view.x - area.x * view.scale, view.y - area.y * view.scale);
      pen.scale(view.scale, view.scale);
      pen.beginPath();
      pen.rect(area.x, area.y, area.w, area.h);
      pen.clip();
      pen.drawImage(img, 0, 0);
      state.marks.forEach((mark) => paint(pen, mark));
      if (drag && drag.mark) paint(pen, drag.mark);
      pen.restore();
      if (tool === 'crop') {
        const r = toScreenRect(state.crop);
        pen.save();
        pen.fillStyle = 'rgba(0, 0, 0, .55)';
        pen.beginPath();
        pen.rect(view.x, view.y, W() * view.scale, H() * view.scale);
        pen.rect(r.x, r.y, r.w, r.h);
        pen.fill('evenodd');
        pen.strokeStyle = '#fff';
        pen.lineWidth = 2;
        pen.strokeRect(r.x, r.y, r.w, r.h);
        pen.lineWidth = 4;
        const arm = Math.min(22, r.w / 3, r.h / 3);
        [[r.x, r.y, 1, 1], [r.x + r.w, r.y, -1, 1], [r.x, r.y + r.h, 1, -1], [r.x + r.w, r.y + r.h, -1, -1]].forEach(([x, y, sx, sy]) => {
          pen.beginPath();
          pen.moveTo(x + sx * arm, y); pen.lineTo(x, y); pen.lineTo(x, y + sy * arm);
          pen.stroke();
        });
        pen.restore();
      }
    }

    function toScreenRect(r) {
      const area = shown();
      return { x: view.x + (r.x - area.x) * view.scale, y: view.y + (r.y - area.y) * view.scale, w: r.w * view.scale, h: r.h * view.scale };
    }
    function toImage(event) {
      const box = part('canvas').getBoundingClientRect();
      const area = shown();
      return [area.x + (event.clientX - box.left - view.x) / view.scale, area.y + (event.clientY - box.top - view.y) / view.scale];
    }
    function screenOf(event) {
      const box = part('canvas').getBoundingClientRect();
      return [event.clientX - box.left, event.clientY - box.top];
    }

    // Marks scale with what is shown, so a line looks the same on a big photo and a small screenshot.
    const lineWidth = () => Math.max(2, Math.max(state.crop.w, state.crop.h) / 160);
    const textSize = () => Math.max(14, Math.max(state.crop.w, state.crop.h) / 22);

    function down(event) {
      if (drag) return;
      event.preventDefault();
      part('canvas').setPointerCapture(event.pointerId);
      const at = toImage(event);
      if (tool === 'crop') {
        const [sx, sy] = screenOf(event);
        let which = grabOf(toScreenRect(state.crop), sx, sy);
        let start = state.crop;
        if (!which) { which = 'new'; start = { x: at[0], y: at[1], w: 0, h: 0 }; }
        drag = { id: event.pointerId, which, start, from: at, before: state.crop };
        return;
      }
      if (tool === 'erase') {
        drag = { id: event.pointerId, erase: true };
        rub(at);
        return;
      }
      if (tool === 'text') {
        textAt = at;
        part('textbar').hidden = false;
        part('text').value = '';
        part('text').focus();
        return;
      }
      const mark = tool === 'pen' ? { t: 'pen', c: color, w: lineWidth(), p: [at] } : { t: tool, c: color, w: lineWidth(), a: at, b: at };
      drag = { id: event.pointerId, mark };
      redraw();
    }

    function move(event) {
      if (!drag || event.pointerId !== drag.id) return;
      event.preventDefault();
      const at = toImage(event);
      if (drag.erase) { rub(at); return; }
      if (drag.which) {
        state.crop = dragCrop(drag.start, drag.which, at[0] - drag.from[0], at[1] - drag.from[1], W(), H());
        drawBar();
      } else if (drag.mark.t === 'pen') {
        const last = drag.mark.p[drag.mark.p.length - 1];
        // Points closer than a pixel of the screen add nothing but weight.
        if (Math.hypot(at[0] - last[0], at[1] - last[1]) * view.scale >= 1.5) drag.mark.p.push(at);
      } else {
        drag.mark.b = at;
      }
      redraw();
    }

    function up(event) {
      if (!drag || event.pointerId !== drag.id) return;
      const was = drag;
      drag = null;
      if (was.erase) return;
      if (was.which) {
        if (was.which === 'new' && (state.crop.w < MIN_CROP * 2 || state.crop.h < MIN_CROP * 2)) state.crop = was.before;
        else undo.push({ crop: was.before });
      } else if (!tooSmall(was.mark, 8 / view.scale)) {
        state.marks.push(was.mark);
        undo.push({ mark: true });
      }
      drawBar();
      redraw();
    }

    function addText() {
      const text = part('text').value.trim();
      part('textbar').hidden = true;
      part('text').blur();
      if (!text || !textAt) { textAt = null; return; }
      state.marks.push({ t: 'text', c: color, s: textSize(), x: textAt[0], y: textAt[1], text: text.slice(0, 200) });
      undo.push({ mark: true });
      textAt = null;
      drawBar();
      redraw();
    }

    /** The mark under a finger taken off; each one can be brought back with 復原. */
    function rub(at) {
      // A finger is wide: about 18 CSS px around it.
      const i = markAt(state.marks, at[0], at[1], 18 / view.scale);
      if (i < 0) return;
      undo.push({ removed: state.marks[i], at: i });
      state.marks = state.marks.filter((_, j) => j !== i);
      drawBar();
      redraw();
    }

    function back() {
      const last = undo.pop();
      if (!last) return;
      if (last.crop) state.crop = last.crop;
      else if (last.cleared) state.marks = last.cleared;
      else if (last.removed) state.marks = state.marks.slice(0, last.at).concat(last.removed, state.marks.slice(last.at));
      else state.marks.pop();
      drawBar();
      redraw();
    }

    async function done() {
      try {
        const canvas = render(doc, img, state);
        const blob = await new Promise((resolve) => { canvas.toBlob(resolve, 'image/jpeg', QUALITY); });
        if (!blob) throw new Error('這張圖存不起來');
        close({ blob, state: { crop: state.crop, marks: state.marks.slice(), size: state.size || 0 } });
      } catch (err) { onNotice(err.message || '這張圖存不起來'); }
    }

    function close(result) {
      sheet.hidden = true;
      doc.body.classList.remove('pic-editing');
      drag = null;
      textAt = null;
      const end = finish;
      finish = null;
      if (end) end(result);
    }

    /**
     * @param {HTMLImageElement} picture the original, loaded
     * @param {{crop:object, marks:object[], size:number}|null} kept what an earlier edit left, to go on from
     * @returns {Promise<{blob:Blob, state:object}|null>} null when called off
     */
    function open(picture, kept) {
      if (!sheet) build();
      if (finish) close(null);
      img = picture;
      state = kept ? { crop: clampRect(kept.crop, W(), H()), marks: kept.marks.slice(), size: kept.size || 0 } : { crop: { x: 0, y: 0, w: W(), h: H() }, marks: [], size: 0 };
      undo = [];
      tool = 'pen';
      part('textbar').hidden = true;
      sheet.hidden = false;
      doc.body.classList.add('pic-editing');
      drawBar();
      // Laid out first, so the stage has its size.
      root.requestAnimationFrame(redraw);
      return new Promise((resolve) => { finish = resolve; });
    }

    return { open, close: () => close(null) };
  }

  return { create, fit, clampRect, outSize, grabOf, dragCrop, arrowHead, tooSmall, markAt, SIZES, COLORS };
});
