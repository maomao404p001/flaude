/**
 * How the list looks, row by row: the face that says where a conversation is, its name and how its
 * answer begins, and the head over the chosen one. Only text in, markup out; list.js keeps the state.
 */
(function (root) {
  const { escapeHtml } = root.FlaudeMd;
  const { wan, baseName } = root.FlaudeView;
  const { underline, faceOf, tagOf, whereOf, atWork, nameOf, jobTray, pressOf } = root.FlaudePreview;

  // Its push in 全收, after its checks.
  function pushHtml(project) {
    const bar = root.FlaudeCheckFace.pushBarOf(project.push);
    return bar ? `<span class="ck t-${bar.tone} push"><i data-w="${bar.pct}" data-k="${escapeHtml(`${project.cwd}|push`)}"></i><b>${escapeHtml(bar.label)}</b></span>` : '';
  }

  /** A project's checks as four bars, each filling as its check goes (public/checkface.js barOf). */
  function barsHtml(project) {
    const Face = root.FlaudeCheckFace;
    const now = Date.now();
    return `<div class="cks">${Face.CHECKS.map((one) => {
      const bar = Face.barOf(project, one.kind, now);
      return `<span class="ck t-${bar.tone}"><i data-w="${bar.pct}" data-k="${escapeHtml(`${project.cwd}|${one.kind}`)}"></i><b>${escapeHtml(one.label)}</b></span>`;
    }).join('')}${pushHtml(project)}</div>`;
  }

  function rowHtml(row, n, chosen) {
    const on = chosen ? ' on' : '';
    if (row.kind === 'new') {
      return `<div class="row${on}" role="option" data-n="${n}"><span class="face plain">+</span>`
        + `<div class="rb"><div class="rn">在這個資料夾做事</div><div class="ru">${escapeHtml(row.cwd)}</div></div></div>`;
    }
    // A project on the 專案 page (public/checkface.js): its checks under its name, how many wait in the queue at the right.
    if (row.kind === 'project' && row.report) {
      return `<div class="row${on}" role="option" data-n="${n}"><span class="face sq">報</span><div class="rb"><div class="rn">總報告</div><div class="ru">每個專案做了什麼，一頁看完</div></div></div>`;
    }
    if (row.kind === 'project') {
      const when = row.at ? row.ago : '';
      const waiting = row.queued.length ? `<span class="ago">排 ${row.queued.length}</span>` : `<span class="ago dim">${row.pinned ? '釘選 ' : ''}${escapeHtml(when)}</span>`;
      return `<div class="row${on}" role="option" data-n="${n}"><span class="face sq">${escapeHtml(faceOf(row.name))}</span>`
        + `<div class="rb"><div class="rn">${escapeHtml(row.name)}</div>${barsHtml(row)}</div><div class="rr">${waiting}</div></div>`;
    }
    if (row.kind === 'draft') {
      return `<div class="row draft${on}" role="option" data-n="${n}"><span class="face plain">${row.fork ? '⑂' : '+'}</span>`
        + `<div class="rb"><div class="rn">${escapeHtml(row.name)}</div><div class="ru">還沒開始</div></div></div>`;
    }
    const unread = row.unreadAt > 0;
    const busy = atWork(row);
    // Where it is stands under the tag; the tag then says when, not which workspace.
    const where = whereOf(row);
    const tag = tagOf(where ? { ...row, oneSpace: true } : row, Date.now());
    // What waits for him, and what 巡航 put away, has its one press here instead (public/preview.js pressOf).
    const press = pressOf(row);
    const lamp = unread ? `<span class="ago">✓ ${escapeHtml(tag)}</span><i class="dot"></i>` : `<span class="ago dim">${escapeHtml(tag)}</span>`;
    const told = where ? `<span class="rr-col"><span class="rr-tag">${lamp}</span><span class="rw">${escapeHtml(where)}</span></span>` : lamp;
    const side = press ? `<button type="button" class="do ${press.act}" data-do="${press.act}"${press.act === 'yes' ? ` title="${escapeHtml(row.cruise.yes.quote || row.cruise.yes.text)}"` : ''}>${press.word}</button>` : told;
    // The face says where it is: round for a tile, square for one with no tile that is still there, an outline for one that is closed.
    const there = row.kind === 'conv' ? row.open || row.kept : row.live;
    const quiet = !there && !unread && !busy;
    const square = row.kind === 'conv' && !row.open && !quiet;
    return `<div class="row${on}${unread ? ' unread' : ''}${busy ? ' busy' : ''}" role="option" data-n="${n}">`
      + `<span class="face${quiet ? ' plain' : ''}${square ? ' sq' : ''}${row.kind === 'session' && row.live ? ' term' : ''}">${escapeHtml(faceOf(nameOf(row)))}</span>`
      + `<div class="rb"><div class="rn">${escapeHtml(nameOf(row))}</div><div class="ru">${escapeHtml(underline(row))}</div></div>`
      + `<div class="rr">${side}</div></div>`;
  }

  function headHtml(row, justIn) {
    if (row && row.kind === 'project') return `<span class="pn">${escapeHtml(row.name)}</span><span class="pm">${row.report ? '全部專案' : '健檢'}</span>`;
    if (!row || row.kind === 'new' || row.kind === 'draft') return row && row.kind === 'draft' ? `<span class="pn">${escapeHtml(row.name)}</span>` : '';
    const where = row.chat ? '聊天' : baseName(row.cwd);
    // Where it is, as the panel says it; and whether its process has been given back (it starts again when spoken to).
    const place = row.kind === 'conv' && row.kept ? '沒有格子，在背景' : '';
    const resting = row.kind === 'conv' && (row.open || row.kept) && !row.alive && !atWork(row) ? '<span title="閒置一陣子，程序先收起來了；跟它說話就接回來">休息中</span>' : '';
    const bits = [row.live || row.outside ? '終端機' : '', where, place, resting, row.turns ? `${row.turns} 回合` : '',
      row.baggage ? `<span class="bag ${escapeHtml(row.level || 'ok')}">行李 ${wan(row.baggage)}</span>` : ''].filter(Boolean).join(' · ');
    const read = row.unreadAt > 0 ? '<button type="button" class="mr" id="mark-read">✓ 標為已讀　Alt+A</button>' : '';
    // Done and to be taken: taken from here, and its tile goes (lib/workspace.js, jobAct).
    const take = row.kind === 'conv' && jobTray(row) === 'review' ? '<button type="button" class="mr" id="take-job">收下</button>' : '';
    const right = justIn ? '<span class="in">✓ 回覆來了</span>' : bits;
    return `<span class="pn">${escapeHtml(nameOf(row))}</span>${take}${read}<span class="pm">${right}</span>`;
  }

  function draftNote(row) {
    return row.fork ? `從「${row.from}」分出來的新對話：那邊聊過的它都記得，從這裡各走各的，原本那個不受影響。在下面打第一句話，按 Enter 就在背景開始。`
      : '新對話。在下面打第一句話，按 Enter 就在背景開始。';
  }

  // How far each bar was drawn last, so a bar drawn again goes on from there to where it is now.
  let drawn = {};
  /**
   * The bars' widths: the page's policy refuses a style written in the markup, so they are set here. A bar that has
   * moved on since it was last drawn fills from where it was; a new one fills from nothing.
   */
  function fillBars(el) {
    const bars = Array.from(el.querySelectorAll('i[data-w]'));
    const next = {};
    bars.forEach((bar) => {
      const to = Number(bar.dataset.w) || 0;
      next[bar.dataset.k] = to;
      const from = drawn[bar.dataset.k];
      if (from === to) { bar.style.width = `${to}%`; return; }
      bar.style.width = `${from || 0}%`;
      requestAnimationFrame(() => requestAnimationFrame(() => { bar.style.width = `${to}%`; }));
    });
    drawn = { ...drawn, ...next };
  }

  root.FlaudeListFace = { rowHtml, headHtml, draftNote, fillBars };
})(self);
