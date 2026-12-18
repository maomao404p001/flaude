/**
 * The Html tool on the page. A document Claude rendered is shown under its tool line in a sandboxed frame
 * (served from /html/<id> with its own walls: lib/htmldoc.js); a frame is only running while it is near the
 * screen, and a click opens it larger over the page. A render Claude is waiting on is also run here, once,
 * in a frame of its own at the size asked, and what its harness reports goes to the server. A Look (the page a
 * project serves, seen by a headless browser) shows its real screenshots instead, and the address as a link.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.FlaudeHtml = api;
})(typeof self !== 'undefined' ? self : this, function () {
  const ID = /^[0-9a-f]{48}$/;
  const SANDBOX = 'allow-scripts';
  const escape = (text) => String(text).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const sizeOf = (html) => ({ width: Number(html.width) > 0 ? Math.round(html.width) : 0, height: Number(html.height) > 0 ? Math.round(html.height) : 480 });

  /** The top of a browser window, drawn: three dots, and the address or the page's name in its field. */
  const chromeHtml = (label, close) => `<div class="bchrome"><span class="bdots"><i></i><i></i><i></i></span>`
    + `<span class="burl">${escape(label || '')}</span>${close ? '<button type="button" class="hx" title="Esc">關掉</button>' : ''}</div>`;

  /** Under a Look's tool line: its screenshots, one per width, to click and see whole; the address; one quiet line. */
  function lookHtml(html) {
    const url = typeof html.url === 'string' && /^https?:\/\//.test(html.url) ? html.url : '';
    const shots = (Array.isArray(html.shots) ? html.shots : []).filter((shot) => shot && ID.test(String(shot.id)));
    const read = html.read ? html.read : null;
    const imgs = shots.map((shot) => `<button type="button" class="lshot" data-shot="${shot.id}" data-url="${escape(url)}" title="${Math.round(Number(shot.width)) || ''} px 寬 · 點開看整張">`
      + '<span class="bchrome mini"><span class="bdots"><i></i><i></i><i></i></span></span>' + `<img src="/look/${shot.id}" alt="${Math.round(Number(shot.width)) || ''} px 寬的截圖" loading="lazy"></button>`).join('');
    const link = url ? `<a href="${escape(url)}" target="_blank" rel="noopener noreferrer">${escape(url)}</a>` : '';
    const line = read ? escape(read.line) : '正在看…';
    return `<div class="hbox lbox">${imgs ? `<div class="lshots">${imgs}</div>` : ''}`
      + `<p class="hread${read && read.errors ? ' bad' : ''}">${link}<span>${line}</span></p></div>`;
  }

  /** Under a tool line: the place of the frame (it is put in when near the screen) and one quiet line. */
  function boxHtml(html) {
    if (html && html.look) return lookHtml(html);
    if (!html || !ID.test(String(html.id))) return '';
    const { width, height } = sizeOf(html);
    const read = html.read ? html.read : null;
    const line = read ? escape(read.line) : '畫面跑起來後，這裡會寫 Claude 讀回什麼';
    const title = html.title ? `<b>${escape(html.title)}</b> · ` : '';
    // The size is set from script when the box is seen: the page's own rules drop style attributes.
    return `<div class="hbox"><div class="hframe" data-render="${html.id}" data-w="${width}" data-h="${height}" data-title="${escape(html.title || '')}">`
      + '<span class="hwait">捲到這裡才跑</span></div>'
      + `<p class="hread${read && read.errors ? ' bad' : ''}">${title}${line}<button type="button" class="hz">放大</button></p></div>`;
  }

  const frameFor = (doc, id, width, height) => {
    const frame = doc.createElement('iframe');
    frame.setAttribute('sandbox', SANDBOX);
    frame.setAttribute('referrerpolicy', 'no-referrer');
    frame.title = 'Claude 畫的畫面';
    if (width) frame.width = String(width);
    frame.height = String(height);
    frame.src = `/html/${id}`;
    return frame;
  };

  /**
   * @param {Document} doc  @param {{post:(url:string, body:object)=>Promise, widthOf:(conv:string)=>number}} deps
   *   widthOf: how wide the conversation's tile is, for a render that did not say
   */
  function create(doc, { post, widthOf }) {
    const win = doc.defaultView;
    let jobs = {};
    const dock = doc.createElement('div');
    dock.className = 'hdock';
    doc.body.appendChild(dock);

    // Near the screen a frame runs; far from it, it is taken out (its document stops) until it comes back.
    const seen = new win.IntersectionObserver((entries) => entries.forEach((entry) => {
      const box = entry.target;
      const frame = box.querySelector('iframe');
      if (entry.isIntersecting && !frame) {
        box.appendChild(fitted(box));
        box.classList.add('on');
      } else if (!entry.isIntersecting && frame) {
        frame.remove();
        box.classList.remove('on');
      }
    }), { rootMargin: '400px 0px' });
    // At the size Claude asked for, scaled down to the tile when wider, so the person sees the layout Claude read.
    const scaleOf = (box) => {
      const width = Number(box.dataset.w);
      const room = box.parentElement ? box.parentElement.clientWidth : width;
      return width && room && width > room ? room / width : 1;
    };
    const sized = (box) => {
      const scale = scaleOf(box);
      if (box.dataset.w !== '0') box.style.width = `${Math.floor(Number(box.dataset.w) * scale)}px`;
      box.style.height = `${Math.floor(Number(box.dataset.h) * scale)}px`;
      seen.observe(box);
    };
    function fitted(box) {
      sized(box);
      const frame = frameFor(doc, box.dataset.render, Number(box.dataset.w), Number(box.dataset.h));
      const scale = scaleOf(box);
      if (scale < 1) {
        frame.style.width = `${box.dataset.w}px`;
        frame.style.height = `${box.dataset.h}px`;
        frame.style.transform = `scale(${scale})`;
        frame.style.transformOrigin = '0 0';
      }
      return frame;
    }
    const watch = (node) => {
      if (node.nodeType !== 1) return;
      if (node.matches('.hframe')) sized(node);
      node.querySelectorAll('.hframe').forEach(sized);
    };
    new win.MutationObserver((changes) => changes.forEach((change) => change.addedNodes.forEach(watch))).observe(doc.body, { childList: true, subtree: true });
    watch(doc.body);

    /**
     * A render Claude waits on: run here once, unseen, at the size asked, and once more at each other width
     * asked for; each frame's report goes to the server, which answers when all are in.
     */
    function run(job) {
      if (!ID.test(String(job.id)) || jobs[job.id]) return;
      const height = job.height || 480;
      const widths = [{ width: job.width || widthOf(job.conv) || 720, main: true }]
        .concat((Array.isArray(job.viewports) ? job.viewports : []).map((width) => ({ width, main: false })));
      const frames = widths.map((one) => ({ ...one, frame: frameFor(doc, job.id, one.width, height) }));
      frames.forEach((one) => dock.appendChild(one.frame));
      const timer = win.setTimeout(() => finish(job.id), (job.waitMs || 0) + 25000);
      jobs = { ...jobs, [job.id]: { frames, timer } };
    }

    function finish(id) {
      const job = jobs[id];
      if (!job) return;
      win.clearTimeout(job.timer);
      job.frames.forEach((one) => one.frame.remove());
      const { [id]: gone, ...rest } = jobs;
      jobs = rest;
    }

    win.addEventListener('message', (event) => {
      const data = event.data;
      const job = data && data.flaude === 'html-report' ? jobs[data.id] : null;
      const from = job ? job.frames.find((one) => one.frame.contentWindow === event.source) : null;
      if (!from) return;
      post('/api/html/report', { id: data.id, width: from.width, main: from.main, report: data.report,
        picture: from.main && typeof data.picture === 'string' ? data.picture : '' }).catch(() => {});
      const left = job.frames.filter((one) => one !== from);
      from.frame.remove();
      if (left.length) jobs = { ...jobs, [data.id]: { ...job, frames: left } };
      else finish(data.id);
    });

    // Larger, over the page, the same walls: never a tab of its own.
    let big = null;
    function closeBig() { if (big) { big.remove(); big = null; } }
    function open(id, title) {
      if (!ID.test(String(id))) return;
      closeBig();
      big = doc.createElement('div');
      big.className = 'hbig';
      big.innerHTML = chromeHtml(title || 'Claude 畫的畫面', true);
      big.appendChild(frameFor(doc, id, 0, 0));
      doc.body.appendChild(big);
    }
    // A screenshot whole, over the page, scrolled when taller than the screen; its close button stays put.
    function openShot(id, url) {
      if (!ID.test(String(id))) return;
      closeBig();
      big = doc.createElement('div');
      big.className = 'hbig lbig';
      big.innerHTML = `${chromeHtml(url, true)}<div class="lscroll"><img src="/look/${id}" alt="截圖"></div>`;
      doc.body.appendChild(big);
    }
    doc.addEventListener('click', (event) => {
      if (event.target.closest('.hbig .hx')) { closeBig(); return; }
      const shot = event.target.closest('.lshot');
      if (shot) { openShot(shot.dataset.shot, shot.dataset.url); return; }
      const zoom = event.target.closest('.hz');
      const box = zoom && zoom.closest('.hbox');
      if (box) { const frame = box.querySelector('.hframe'); open(frame.dataset.render, frame.dataset.title); }
    });
    doc.addEventListener('keydown', (event) => {
      if (big && event.key === 'Escape') { event.preventDefault(); event.stopImmediatePropagation(); closeBig(); }
    }, true);

    return { run, open, isOpen: () => Boolean(big), close: closeBig };
  }

  return { boxHtml, create };
});
