/**
 * Turns items into DOM. Everything that came from a model goes through FlaudeMd (escape first, then
 * format) or textContent — nothing from a model is ever placed into innerHTML unescaped.
 *
 * A reply is drawn block by block: while it streams, only the blocks whose html changed are replaced,
 * so the page does not jump and a selection or an open tool line above is left alone.
 */
(function (root) {
  const { render, escapeHtml, carriedOf } = root.FlaudeMd;
  const { askHtml, diffHtml, diffLines } = root.FlaudeAsking;
  const { agentHtml } = root.FlaudeAgents;
  const { offerOf, offerHtml, reportOfferOf, reportOfferHtml } = root.FlaudeOffer;
  const { boxHtml } = root.FlaudeHtml;
  const { runHtml } = root.FlaudeTestBar;
  const { statHtml } = root.FlaudeDiff;
  const { readOutput, tailOf, htmlOf } = root.FlaudeToolOut;
  const { madeAt, tookText } = root.FlaudeLive;
  const { dayPlan, isSaid, saidHtml, endText, endHtml } = root.FlaudeStamp;
  // Flaude's own three tools of the action system are named as the page names them, not by their MCP names.
  const ACTION_TOOL = /^mcp__flaude__(Actions|Act|Keep)$/;
  // An edit this short is shown open: it is read faster than it is clicked.
  const OPEN_LINES = 16;
  // The plan Claude Code writes to its own folder is shown as the plan it then asks about, not twice.
  const PLAN_FILE = /[\\/]\.claude[\\/]plans[\\/]/;
  // Tools that run a command: what they print is what was asked for.
  const COMMANDS = ['Bash', 'PowerShell'];
  // Claude Code's words for a tool the person themselves refused: they know.
  const SAID_NO = /^The user doesn't want to proceed with this tool use/;
  const OUT_LINES = 12;
  const OUT_CHARS = 1200;

  const wan = (n) => (n >= 10000 ? `${Math.round(n / 10000)} 萬` : String(Math.round(n)));
  const baseName = (dir) => String(dir).replace(/[\\/]+$/, '').split(/[\\/]/).pop() || String(dir);

  /** The pictures sent with a sentence, small. Their ids are the server's own; a picture it no longer has is hidden. */
  function picsHtml(images) {
    if (!Array.isArray(images) || images.length === 0) return '';
    const shots = images.map((image, i) => `<img alt="圖${i + 1}" src="/api/image?id=${encodeURIComponent(image.id)}">`).join('');
    return `<span class="shots">${shots}</span>`;
  }

  /** What the person sent: the block they were answering (if any) small and grey, then their words. */
  function userHtml(item) {
    // What the other models said went to Claude with it (public/md.js); here only whose, and the person's own words.
    const { names, said: own } = carriedOf(item.text);
    const chip = names.length ? `<span class="carried">帶了 ${escapeHtml(names.join('、'))} 的看法</span>` : '';
    const lines = own.split('\n');
    const cut = lines.findIndex((line) => !line.startsWith('> '));
    const quoted = lines.slice(0, cut === -1 ? lines.length : cut).map((line) => line.slice(2)).join('\n');
    const said = (cut === -1 ? [] : lines.slice(cut)).join('\n').trim();
    return chip + (quoted ? `<span class="quoted">${escapeHtml(quoted)}</span>` : '') + (said || !chip ? `<span class="said">${escapeHtml(said)}</span>` : '') + picsHtml(item.images) + saidHtml(item);
  }

  /** A change to a file: what goes out and what comes in, counted in the line and shown under it. */
  function editHtml(item) {
    const { out, into } = diffLines(item.diff);
    const count = `<span class="ecount"><b class="plus">+${into}</b>${out ? ` <b class="minus">-${out}</b>` : ''}</span>${statHtml(out, into)}`;
    // An edit that failed says why under its line, whether or not the change itself is folded.
    const shown = shownOutput(item);
    const failed = item.isError && item.result && !shown.whole ? wholeOutput(item) : '';
    return `<details class="tool edit${item.isError ? ' bad' : ''}"${out + into <= OPEN_LINES && !PLAN_FILE.test(item.diff.file) ? ' open' : ''}><summary><span class="tn k-${kindOf(item.name)}">${escapeHtml(item.name)}</span>`
      + `<span class="ts">${escapeHtml(baseName(item.diff.file))}</span>${count}</summary>${diffHtml(item.diff)}${failed}</details>${shown.html}`;
  }

  /** A tool a hook refused says so in its line, with the hook's own words under it. */
  const hookSaidNo = (item) => item.hook === true;
  /** The hook's own words, without the name of the event and the command line before them. */
  const hookWords = (text) => String(text || '').replace(/^\w+:\w+ hook error: (\[[^\]]*\]: )?/, '');

  /**
   * What stands under a tool's line without a click: a command's short output, and the output of anything
   * that failed (its end, when long: that is where the reason is). Long output that went well stays folded.
   * @returns {{html:string, whole:boolean}} whole: all of the output is in it, so the fold need not repeat it
   */
  function shownOutput(item) {
    const { text, pieces } = readOutput(item.result);
    if (!text || (item.isError && SAID_NO.test(text)) || (!item.isError && !COMMANDS.includes(item.name))) return { html: '', whole: false };
    // Short as it was printed: JSON set out on more lines is still shown, and scrolls inside its box.
    const short = text.split('\n').length <= OUT_LINES && text.length <= OUT_CHARS;
    if (!short && !item.isError) return { html: '', whole: false };
    const end = short ? { pieces, lines: 0, cut: false } : tailOf(pieces, OUT_LINES, OUT_CHARS);
    const more = end.cut ? `<span class="more">${end.lines ? `前面還有 ${end.lines} 行` : '前面還有'}，點上面那行看全部</span>\n` : '';
    return { html: `<pre class="to${item.isError ? ' bad' : ''}">${more}${htmlOf(end.pieces)}</pre>`, whole: !end.cut };
  }

  /** All of what a tool gave back, inside its fold: drawn as the short output is. */
  const wholeOutput = (item) => `<pre class="tr${item.isError ? ' bad' : ''}">${htmlOf(readOutput(item.result).pieces)}</pre>`;

  /** The kind of a tool, for the colour of its name: running, reading, changing, an agent, the web, or anything else. */
  function kindOf(name) {
    const n = String(name || '');
    if (/^(Bash|PowerShell|BashOutput|KillShell|Monitor)$/.test(n)) return 'run';
    if (/^(Read|Grep|Glob|LS|LSP)$/.test(n)) return 'read';
    if (/^(Edit|Write|MultiEdit|NotebookEdit)$/.test(n)) return 'edit';
    if (/^(Agent|Task)$/.test(n)) return 'agent';
    if (/^(WebFetch|WebSearch)$/.test(n)) return 'web';
    return 'other';
  }

  function toolHtml(item) {
    const blocked = hookSaidNo(item);
    if (item.diff && !blocked) return editHtml(item);
    // A file it works on: its name opens the file in a tile (public/client.js), the whole path on hover.
    // An action run or kept (lib/actiontool.js): the line says which in the person's words, and opens its run.js.
    const act = item.html && item.html.act ? item.html.act : null;
    const path = act ? act.file : item.file;
    const fileAt = path ? ` fl" data-path="${escapeHtml(path)}" title="打開 ${escapeHtml(path)}` : '';
    const words = act ? `${act.kept ? '記成動作：' : '套了 '}${act.says}` : item.summary;
    const summary = words ? `<span class="ts${fileAt}">${escapeHtml(words)}</span>` : '';
    // A test run is drawn as its bar (public/testbar.js); what it printed stays in the fold.
    const shown = blocked ? { html: '', whole: false } : item.run ? { html: runHtml(item.run), whole: false } : shownOutput(item);
    const result = blocked ? `<p class="hw">${escapeHtml(hookWords(item.result))}</p>` : item.result && !shown.whole ? wholeOutput(item) : '';
    return `<details class="tool${item.isError ? ' bad' : ''}"${blocked ? ' open' : ''}><summary><span class="tn k-${act || ACTION_TOOL.test(item.name) ? 'other' : kindOf(item.name)}">${escapeHtml(act || ACTION_TOOL.test(item.name) ? '動作' : item.name)}</span>${summary}`
      + `${blocked ? '<span class="hk">被 hook 擋下</span>' : ''}${stateHtml(item, blocked)}</summary><pre>${escapeHtml(item.detail || '')}</pre>${result}</details>${shown.html}`
      // A sub-agent it started: one quiet line under it, live (public/agents.js).
      + agentHtml(item.agent, Date.now(), COMMANDS.includes(item.name))
      // What the Html tool rendered: the frame and what Claude read back (public/htmlframe.js).
      + boxHtml(item.html);
  }

  const isRunning = (item) => item.result === undefined && !hookSaidNo(item);

  /**
   * The end of a tool's line: while it runs, a sweep in the tile's colour and its seconds (counted by
   * public/live.js); once done, a tick or a red mark, and how long it took when that was long enough to notice.
   */
  function stateHtml(item, blocked) {
    if (blocked) return '';
    if (isRunning(item)) {
      return `<span class="tlive"><i></i></span><span class="tsec" data-from="${madeAt(item)}"></span>${item.own ? '<span class="hk run">跑著，Esc 停</span>' : ''}`;
    }
    const took = tookText(item.took);
    return `<span class="tk ${item.isError ? 'bad' : 'ok'}"><i></i></span>${took ? `<span class="took">${took}</span>` : ''}`;
  }

  /** "已接力 · 行李 31 萬 → 9 萬": the number it dropped to is the one thing on the line that matters. */
  function lineHtml(item) {
    const text = escapeHtml(item.text);
    const arrow = text.lastIndexOf('→');
    // A hand-off's line says what 行李 and 只帶 N 字 mean on hover and on keyboard focus (public/tip.js).
    // 已帶到 with the work conversation it went to: the 帶去做事 button says it instead (public/tile.js).
    if (item.to) return `<span data-carried="${escapeHtml(item.to)}">${text}</span>`;
    if (/只帶 \d+ 字/.test(item.text)) return `<span tabindex="0" data-tip="carried">${text}</span>`;
    // Where a round that was stopped had no words of its own, its line says when it ended (public/stamp.js).
    if (!item.relay || arrow === -1) return `<span>${text}${item.ended ? ` · ${endText(item)}` : ''}</span>`;
    return `<span>${text.slice(0, arrow + 1)}<b class="drop">${text.slice(arrow + 1)}</b></span>`;
  }

  /** A card of Flaude's own; the sentence in it was said like any other, so it has its time too. */
  const actHtml = (item) => root.FlaudeActCard.html(item).replace('<div class="ac-said">', (start) => start + saidHtml(item));

  /** @returns {{className:string, parts:string[]|null, html:string, blocks:Array}} what one item looks like */
  function describe(item, askState) {
    if (item.kind === 'ask') return { className: `msg askrow${item.state === 'open' ? ' open' : ''}`, parts: null, html: askHtml(item, askState ? askState(item) : null), blocks: [] };
    // Where a sentence stands when it is not simply said (the words are in prose.css): waiting its turn, never arrived, cut off by a restart;
    // and a sentence said from a paired phone.
    const flags = `${item.queued ? ' queued' : ''}${item.unsent ? ' unsent' : ''}${item.cut ? ' cut' : ''}${item.phone ? ' phone' : ''}${item.auto ? ' auto' : ''}`;
    if (item.kind === 'user') return { className: `msg user${flags}`, parts: null, html: userHtml(item), blocks: [] };
    // own: a `!` command the person ran themselves (lib/bang.js), marked `!` in the prompt column.
    if (item.kind === 'tool') return { className: `msg toolrow${item.asked ? ' asked' : ''}${item.own ? ' own' : ''}${isRunning(item) ? ' running' : ''}`, parts: null, html: toolHtml(item), blocks: [] };
    // What Flaude did itself on a sentence from the line, or offers to keep (public/actcard.js).
    if (item.kind === 'act') return { className: `msg act${item.offer ? ' keepit' : ''}${item.undone ? ' undone' : ''}`, parts: null, html: item.picks ? (root.FlaudePicks ? root.FlaudePicks.html(item) : '') : actHtml(item), blocks: [] };
    if (item.kind === 'line') return { className: 'msg line', parts: null, html: lineHtml(item), blocks: [] };
    // Work handed over to the tile beside, as a card that ticks as it goes (public/handed.js).
    if (item.kind === 'handed') return { className: 'msg handed', parts: null, html: root.FlaudeHanded ? root.FlaudeHanded.html(item) : '', blocks: [] };
    if (item.kind === 'error') return { className: 'msg error', parts: null, html: escapeHtml(item.text) + endHtml(item), blocks: [] };
    // An answer ending in `帶去做事：<project>` shows that line as a button, not as words (public/offer.js).
    // One ending in `回報問題：<sentence>` shows it as a button that opens 回報問題 with the sentence in it.
    const offer = offerOf(item.text);
    const report = offer ? null : reportOfferOf(item.text);
    const out = render(offer ? offer.body : report ? report.body : item.text, { lead: Boolean(item.first), ask: true });
    const parts = out.parts.concat(offer ? offerHtml(offer, false) : report ? reportOfferHtml(report) : [], endHtml(item) || []);
    return { className: `msg text${item.first ? ' first' : ''}`, parts, html: '', blocks: out.blocks };
  }

  /** Replace only the children whose html differs from last time. */
  function patchParts(node, parts, before) {
    parts.forEach((html, i) => {
      const child = node.children[i];
      if (!child) node.insertAdjacentHTML('beforeend', html);
      else if (before[i] !== html) child.outerHTML = html;
    });
    Array.from(node.children).slice(parts.length).forEach((extra) => extra.remove());
  }

  // A long conversation draws its end first (400 items in four tiles held a reloading page for most of a
  // second); the rest comes a stretch at a time as the thread is scrolled near its top.
  const SHOWN = 80;
  const STEP = 80;
  /** The index of the first item drawn at once. */
  const firstShown = (total, shown) => Math.max(0, total - shown);
  /** Where the next stretch up begins, of the `left` items not drawn yet. */
  const moreFrom = (left, step) => Math.max(0, left - step);
  /**
   * The first item to draw when a thread being read is drawn again: what was scrolled up to stays drawn.
   * @param {{id:string}[]} items  @param {string} topId the first item of what was drawn  @param {number} shown
   */
  function keptFrom(items, topId, shown) {
    const first = items.findIndex((item) => item.id === topId);
    const last = firstShown(items.length, shown);
    return first < 0 ? last : Math.min(first, last);
  }
  /** Within a screen of the top: time to draw what is above. */
  const nearTop = (scrollTop, screen) => scrollTop < screen;

  /**
   * Keeps one element per item inside `container`; remembers each item's blocks for "複製". With a
   * `scroller`, only the last stretch of a long list is drawn at first, and older items are drawn when
   * the scroller comes near its top, the view kept where it was.
   */
  function createList(container, { askState, scroller, onMore = () => {} } = {}) {
    let nodes = {};
    let drawn = {};
    // Items above what is drawn, oldest first: not in the page until scrolled to.
    let older = [];
    // The first item of the stretch that is drawn. A waiting sentence drawn from further back is not it.
    let topId = '';
    let era = 0;
    // Whether what is drawn now arrives while the thread is watched (a rise) or is the thread being drawn whole (still).
    let arriving = false;
    // The sentences of the thread, drawn or not, and the dates that stand before some of them (public/stamp.js).
    let said = [];
    let days = {};
    let dayRows = {};

    function planDays(items) {
      said = items;
      days = dayPlan(said, Date.now());
    }

    /**
     * Each date before its sentence, wherever that sentence stands now (a tile moves the ones that waited their
     * turn); one already in its place is not touched. It has a data-id like any row, so a reader is held to it too.
     */
    function placeDays() {
      const rowOf = (id) => (nodes[id] && nodes[id].parentNode === container ? nodes[id] : null);
      Object.keys(dayRows).filter((id) => !days[id] || !rowOf(id)).forEach((id) => {
        const { [id]: gone, ...rest } = dayRows;
        gone.remove();
        dayRows = rest;
      });
      Object.keys(days).filter(rowOf).forEach((id) => {
        const row = dayRows[id] || document.createElement('div');
        if (!dayRows[id]) { row.className = 'dayrow'; row.dataset.id = `day-${id}`; dayRows = { ...dayRows, [id]: row }; }
        if (row.textContent !== days[id]) row.textContent = days[id];
        if (nodes[id].previousElementSibling !== row) nodes[id].before(row);
      });
    }

    /** The element for one item, made or brought up to date; not placed. */
    function render(item, now) {
      const view = describe(item, askState);
      const existing = nodes[item.id];
      const node = existing || document.createElement('div');
      const before = drawn[item.id];
      const wasOpen = Boolean(node.querySelector('details.tool[open]'));
      const agentOpen = Boolean(node.querySelector('details.agent[open]'));
      // A line that was running and is now done plays its settle once; one that came in while watching, its rise.
      const settled = existing && (existing.classList.contains('settled') || (existing.classList.contains('running') && !/\brunning\b/.test(view.className)));
      const entering = existing ? existing.classList.contains('enter') : arriving;
      node.className = `${view.className}${item.era < now && item.kind !== 'line' ? ' old' : ''}${settled ? ' settled' : ''}${entering ? ' enter' : ''}`;
      node.dataset.id = item.id;
      node.dataset.era = item.era;
      if (view.parts) patchParts(node, view.parts, before && before.parts ? before.parts : []);
      else if (!before || before.html !== view.html) node.innerHTML = view.html;
      if (item.kind === 'handed' && root.FlaudeHanded) root.FlaudeHanded.fill(node);
      // A tool line the person has opened stays open when its result arrives.
      if (wasOpen && node.querySelector('details.tool')) node.querySelector('details.tool').open = true;
      if (agentOpen && node.querySelector('details.agent')) node.querySelector('details.agent').open = true;
      nodes = { ...nodes, [item.id]: node };
      drawn = { ...drawn, [item.id]: view };
      return { node, fresh: !existing };
    }

    function draw(item, now) {
      era = now;
      if (isSaid(item)) planDays(said.some((one) => one.id === item.id) ? said.map((one) => (one.id === item.id ? item : one)) : said.concat(item));
      // One not drawn yet is kept as it now is, for when it is scrolled to.
      if (older.some((one) => one.id === item.id)) { older = older.map((one) => (one.id === item.id ? item : one)); return; }
      arriving = true;
      const { node, fresh } = render(item, now);
      arriving = false;
      if (fresh) container.appendChild(node);
      placeDays();
    }

    /** Draws the whole list again. `keep`: the thread is being read further up, so nothing drawn goes back to undrawn. */
    function drawAll(items, now, { keep = false } = {}) {
      container.textContent = '';
      nodes = {};
      drawn = {};
      dayRows = {};
      planDays(items.filter(isSaid));
      era = now;
      const from = !scroller ? 0 : keep ? keptFrom(items, topId, SHOWN) : firstShown(items.length, SHOWN);
      topId = items.length ? items[from].id : '';
      // A sentence still waiting its turn is drawn however far back it was said: it waits above the line (public/tile.js).
      const waits = (item) => item.kind === 'user' && item.queued === true && !item.unsent;
      older = items.slice(0, from).filter((item) => !waits(item));
      items.slice(0, from).filter(waits).concat(items.slice(from)).forEach((item) => { if (!older.some((one) => one.id === item.id)) container.appendChild(render(item, now).node); });
      placeDays();
      fill();
    }

    /** A stretch of short items (or folded ones) that does not fill the screen could not be scrolled up from: draw more now. */
    function fill() { while (scroller && older.length && scroller.scrollHeight < scroller.clientHeight * 2) more(); }

    /** The next stretch above what is drawn, put in over it. */
    function more() {
      if (!older.length) return;
      const from = moreFrom(older.length, STEP);
      const stretch = older.slice(from);
      older = older.slice(0, from);
      topId = stretch[0].id;
      const block = document.createDocumentFragment();
      stretch.forEach((item) => block.appendChild(render(item, era).node));
      container.insertBefore(block, container.firstChild);
      placeDays();
      onMore();
    }

    if (scroller) {
      scroller.addEventListener('scroll', () => {
        if (!older.length || !nearTop(scroller.scrollTop, scroller.clientHeight)) return;
        // What was on the screen stays on the screen: the new stretch goes in above it. Measured on an item,
        // not by the height added: the browser's own scroll anchoring may already have moved the view.
        const mark = container.firstElementChild;
        const at = () => (mark ? mark.getBoundingClientRect().top : 0);
        const was = at();
        more();
        scroller.scrollTop += at() - was;
      }, { passive: true });
    }

    /** After a relay everything said before it fades; nothing is redrawn. */
    function setEra(now) {
      era = now;
      Object.values(nodes).forEach((node) => {
        node.classList.toggle('old', Number(node.dataset.era) < now && !node.classList.contains('line'));
      });
    }

    /** The raw text of the block a "複製" button belongs to, or '' */
    function blockAt(button) {
      const holder = button.closest('[data-id]');
      const view = holder ? drawn[holder.dataset.id] : null;
      const block = view ? view.blocks[Number(button.dataset.i)] : null;
      return block ? block.raw : '';
    }

    /** The blocks of an item as drawn (public/md.js), for its block controls; [] when it is not drawn. */
    const blocksOf = (id) => (drawn[id] && drawn[id].blocks) || [];

    return { draw, drawAll, fill, placeDays, setEra, blockAt, blocksOf, count: () => Object.keys(nodes).length + older.length };
  }

  root.FlaudeView = { createList, describe, wan, baseName, firstShown, moreFrom, keptFrom, nearTop, SHOWN, STEP };
})(self);
