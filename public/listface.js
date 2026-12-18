/**
 * How the list looks, row by row: the face that says where a conversation is, its name and how its
 * answer begins, and the head over the chosen one. Only text in, markup out; list.js keeps the state.
 */
(function (root) {
  const { escapeHtml } = root.FlaudeMd;
  const { wan, baseName } = root.FlaudeView;
  const { underline, faceOf, tagOf, whereOf, atWork } = root.FlaudePreview;

  function rowHtml(row, n, chosen) {
    const on = chosen ? ' on' : '';
    if (row.kind === 'new') {
      return `<div class="row${on}" role="option" data-n="${n}"><span class="face plain">+</span>`
        + `<div class="rb"><div class="rn">在這個資料夾做事</div><div class="ru">${escapeHtml(row.cwd)}</div></div></div>`;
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
    const lamp = unread ? `<span class="ago">${escapeHtml(tag)}</span><i class="dot"></i>` : `<span class="ago dim">${escapeHtml(tag)}</span>`;
    const side = where ? `<span class="rr-col"><span class="rr-tag">${lamp}</span><span class="rw">${escapeHtml(where)}</span></span>` : lamp;
    // The face says where it is: round for a tile, square for one with no tile that is still there, an outline for one that is closed.
    const there = row.kind === 'conv' ? row.open || row.kept : row.live;
    const quiet = !there && !unread && !busy;
    const square = row.kind === 'conv' && !row.open && !quiet;
    return `<div class="row${on}${unread ? ' unread' : ''}${busy ? ' busy' : ''}" role="option" data-n="${n}">`
      + `<span class="face${quiet ? ' plain' : ''}${square ? ' sq' : ''}${row.kind === 'session' && row.live ? ' term' : ''}">${escapeHtml(faceOf(row.name))}</span>`
      + `<div class="rb"><div class="rn">${escapeHtml(row.name)}</div><div class="ru">${escapeHtml(underline(row))}</div></div>`
      + `<div class="rr">${side}</div></div>`;
  }

  function headHtml(row, justIn) {
    if (!row || row.kind === 'new' || row.kind === 'draft') return row && row.kind === 'draft' ? `<span class="pn">${escapeHtml(row.name)}</span>` : '';
    const where = row.chat ? '聊天' : baseName(row.cwd);
    // Where it is, as the panel says it; and whether its process has been given back (it starts again when spoken to).
    const place = row.kind === 'conv' && row.kept ? '沒有格子，在背景' : '';
    const resting = row.kind === 'conv' && (row.open || row.kept) && !row.alive && !atWork(row) ? '<span title="閒置一陣子，程序先收起來了；跟它說話就接回來">休息中</span>' : '';
    const bits = [row.live || row.outside ? '終端機' : '', where, place, resting, row.turns ? `${row.turns} 回合` : '',
      row.baggage ? `<span class="bag ${escapeHtml(row.level || 'ok')}">行李 ${wan(row.baggage)}</span>` : ''].filter(Boolean).join(' · ');
    const read = row.unreadAt > 0 ? '<button type="button" class="mr" id="mark-read">✓ 標為已讀　Alt+A</button>' : '';
    const right = justIn ? '<span class="in">✓ 回覆來了</span>' : bits;
    return `<span class="pn">${escapeHtml(row.name)}</span>${read}<span class="pm">${right}</span>`;
  }

  function draftNote(row) {
    return row.fork ? `從「${row.from}」分出來的新對話：那邊聊過的它都記得，從這裡各走各的，原本那個不受影響。在下面打第一句話，按 Enter 就在背景開始。`
      : '新對話。在下面打第一句話，按 Enter 就在背景開始。';
  }

  root.FlaudeListFace = { rowHtml, headHtml, draftNote };
})(self);
