/**
 * 健檢 as the list shows it (lib/checks.js runs them): the three checks and their keys, what was typed to order
 * them, and one project's row and peek in words. Runs in the page, on the server and in tests.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.FlaudeCheckFace = api;
})(typeof self !== 'undefined' ? self : this, function () {
  const CHECKS = [
    { kind: 'security', key: '1', label: '資安' },
    { kind: 'speed', key: '2', label: '體驗快' },
    { kind: 'structure', key: '3', label: '結構' },
    { kind: 'upgrade', key: '4', label: '升級' },
    { kind: 'readme', key: '5', label: 'README' },
    { kind: 'site', key: '6', label: '官網' },
    { kind: 'pack', key: '7', label: '打包' },
    { kind: 'copy', key: '8', label: '行銷' },
    { kind: 'tests', key: '9', label: '測試' },
    { kind: 'fix', key: '0', label: '修理' },
    { kind: 'post', key: 'w', label: '寫文章' },
    { kind: 'guide', key: 'g', label: '說明' },
  ];
  const HOW = '打「全幹」：每個專案的健檢一次全部排下去。只要某幾種就打號碼（1 資安 2 體驗快 3 結構 4 升級 5 README 6 官網 7 打包 8 行銷 9 測試 0 修理 w 寫文章 g 使用說明，可以一次打好幾個）；'
    + '前面加「全部」就排給下面列著的每個專案。上面的搜尋找得到每個專案，Alt+P 釘在清單上';
  const STATES = { run: '在跑', wait: '等你', review: '待收', taken: '收下', ended: '結束了' };

  // 全幹: every check on every project shown, in a word.
  const ALL_IN = /^\s*(全幹|全搞|全部幹|全部搞|全做|全上|all in)\s*$/i;
  // The card a check ends its report with, for the person: what changed, what anyone using it notices, what is theirs to do.
  const CARD_WORDS = { what: '改了什麼', feel: '感覺得到', todo: '要你做' };
  const CARD_MAX = 200;
  /** The card at the end of a report; with none, its first line as what changed. @returns {{what:string, feel:string, todo:string}} */
  function cardOf(text) {
    const said = String(text || '');
    // Marks of bold and code off first: 「**改了什麼**：」 is the same line. The card is the last 改了什麼 line and what follows it.
    const plain = said.replace(/[*_`]+/g, '');
    const lineOf = (word) => new RegExp(`^[ \\t>\\-]*${word}[ \\t]*[:：][ \\t]*([^\\n]*)`, 'gm');
    const starts = [...plain.matchAll(lineOf(CARD_WORDS.what))];
    const part = starts.length ? plain.slice(starts[starts.length - 1].index) : '';
    const pick = (word) => { const hit = lineOf(word).exec(part); return hit ? hit[1].trim().slice(0, CARD_MAX) : ''; };
    const card = { what: pick(CARD_WORDS.what), feel: pick(CARD_WORDS.feel), todo: pick(CARD_WORDS.todo) };
    if (card.what) return card;
    const first = said.split(/\r?\n/).filter((line) => !/^\s*#/.test(line)).map((line) => line.replace(/^[>*\-\s]+/, '').replace(/[*_`]+/g, '').trim()).find(Boolean) || '';
    return { what: first.slice(0, CARD_MAX), feel: '', todo: '' };
  }
  /** Whether a card asks the person for something. */
  const owesTodo = (card) => Boolean(card && card.todo) && !/^(不用|不需要|無需?|沒有|none|n\/a|-)/i.test(card.todo.trim());
  // 全收: every report done taken, and the projects pushed (lib/harvest.js).
  const TAKE_ALL = /^\s*(全收|全部收|收全部|全推)\s*$/;

  /**
   * Typed in the line: "13", "資安 結構", "全部 2" → which checks, and whether for every project shown (全部 first, only).
   * 全部 with no check named, or 全幹, is every check.
   */
  function readOrder(text) {
    const said = String(text || '');
    const every = CHECKS.map((one) => one.kind);
    if (ALL_IN.test(said)) return { kinds: every, everyProject: true };
    const kinds = CHECKS.filter((one) => said.includes(one.key) || said.includes(one.label)).map((one) => one.kind);
    const everyProject = /^\s*(全部|all\b)/i.test(said);
    // 全部 alone is every check; 全部 with words that name none (全部 5, 全部取消) orders nothing.
    const bare = /^\s*(全部|all)\s*$/i.test(said);
    return { kinds: bare ? every : kinds, everyProject };
  }

  // A check's bar climbs a little with each step it takes (each file read, command run, edit), slower and slower, and
  // is full only when it is done: how many steps one takes is not known, the curve says it is going.
  const CLIMB_STEPS = 60;
  const minutes = (ms) => Math.max(0, Math.floor(ms / 60000));

  /**
   * One check of one project as a bar: how full, its colour, and its words.
   * @returns {{pct:number, tone:'none'|'queued'|'run'|'wait'|'done'|'off', label:string}}
   */
  function barOf(project, kind, now) {
    const last = project.checks && project.checks[kind];
    const atIt = last && (last.state === 'run' || last.state === 'wait');
    if (!atIt && project.queued && project.queued.includes(kind)) return { pct: 0, tone: 'queued', label: '' };
    if (!last) return { pct: 0, tone: 'none', label: '—' };
    const worked = last.since ? now - last.since : 0;
    const climbed = Math.round(5 + 85 * (1 - Math.exp(-(last.steps || 0) / CLIMB_STEPS)));
    if (last.state === 'run') return { pct: climbed, tone: 'run', label: `${last.steps || 0} 步 · ${minutes(worked)} 分` };
    if (last.state === 'wait') return { pct: climbed, tone: 'wait', label: '等你' };
    // Done, and being looked over by the reviewer, or not passed by it (lib/audit.js).
    if (last.audit && ['run', 'fixing'].includes(last.audit.state)) return { pct: 95, tone: 'run', label: '審查中' };
    if (last.audit && last.audit.state === 'fail') return { pct: 100, tone: 'fail', label: '審查沒過' };
    if (last.state === 'review' || last.state === 'taken') return { pct: 100, tone: 'done', label: last.n ? `${last.ok}/${last.n} ✓` : '完成' };
    return { pct: 100, tone: 'off', label: '結束' };
  }

  /** A project's push in 全收, as a bar: queued, going, pushed, refused, or left for later. */
  function pushBarOf(item) {
    if (!item) return null;
    const tone = { queued: 'queued', run: 'run', ok: 'done', branch: 'wait', fail: 'fail', skip: 'off' }[item.state] || 'off';
    return { pct: item.state === 'queued' ? 0 : item.state === 'run' ? 60 : 100, tone, label: item.state === 'fail' ? '推失敗' : item.state === 'skip' ? '先不推' : item.state === 'branch' ? '上分支' : '推送' };
  }

  /** 全收 as a few words and lines: how many pushed, each project and what git said. */
  function harvestOf(harvest) {
    const items = (harvest && harvest.items) || [];
    if (!items.length) return '';
    const pushed = items.filter((one) => one.state === 'ok').length;
    const mark = { queued: '⋯', run: '↑', ok: '✓', branch: '⑂', fail: '✗', skip: '–' };
    return `### 全收\n\n收下 ${harvest.taken} 份 · 推好 **${pushed}/${items.length}**${harvest.going ? ' · 推送中' : ''}\n\n`
      + items.map((one) => `- ${mark[one.state] || ''} **${one.name}**${one.note ? `：${one.note}` : ''}`).join('\n');
  }

  /** Everything ordered, as one: how many are done, at work, waiting for the person, and in the queue. */
  function totalOf(projects, now) {
    const bars = projects.flatMap((project) => CHECKS.map((one) => barOf(project, one.kind, now))).filter((bar) => bar.tone !== 'none');
    const count = (tone) => bars.filter((bar) => bar.tone === tone).length;
    const pct = bars.length ? Math.round(bars.reduce((sum, bar) => sum + bar.pct, 0) / bars.length) : 0;
    return { total: bars.length, done: count('done'), stopped: count('off'), run: count('run'), wait: count('wait'), queued: count('queued'), pct };
  }

  const day = (at) => { const d = new Date(at); return `${d.getMonth() + 1}/${d.getDate()}`; };

  /** One check of one project in a few words: "12/22 收下 3/3 ✓", "在跑", "排隊中", "—". */
  function cellOf(project, kind) {
    const last = project.checks && project.checks[kind];
    if (project.queued && project.queued.includes(kind)) return '排隊中';
    if (!last) return '—';
    const ticks = last.n ? ` ${last.ok}/${last.n} ✓` : '';
    return last.state === 'run' || last.state === 'wait' ? STATES[last.state] : `${day(last.at)} ${STATES[last.state] || ''}${last.state === 'taken' || last.state === 'review' ? ticks : ''}`.trim();
  }

  /** Under a project's name: each check where it stands. */
  const underOf = (project) => CHECKS.map((one) => `${one.label} ${cellOf(project, one.kind)}`).join(' · ');

  /** The peek beside a chosen project, as markdown: where it is, each check in a line, and the keys. */
  function peekOf(project, hold) {
    const said = (last) => (last && last.said ? `\n\n  ${last.said.replace(/\s*\n\s*/g, ' ')}` : '');
    const rows = CHECKS.map((one) => `- **${one.label}**：${cellOf(project, one.kind)}${said(project.checks && project.checks[one.kind])}`).join('\n');
    const about = project.about ? `${project.about}\n\n` : '';
    return `## ${project.name}\n\n${about}\`${project.cwd}\`\n\n### 健檢\n\n${rows}${hold ? `\n\n暫停：${hold}` : ''}\n\n${HOW}`;
  }

  /**
   * The page of all checks at once, for the morning: how far, what waits for the person, then each project's results.
   * @param {object[]} projects as /api/checks lists them
   */
  function reportOf(projects, now, harvest) {
    const total = totalOf(projects, now);
    const took = harvestOf(harvest);
    if (!total.total && took) return `## 健檢總報告\n\n${took}`;
    if (!total.total) return '## 健檢總報告\n\n還沒有排任何健檢。打「全幹」Enter，每個專案的健檢全部排下去。';
    const head = `## 健檢總報告\n\n完成 **${total.done}/${total.total}** · 在跑 ${total.run} · 排隊 ${total.queued}${total.wait ? ` · **等你 ${total.wait}**` : ''}${total.stopped ? ` · 停掉 ${total.stopped}` : ''}`;
    const pick = (state) => projects.flatMap((project) => CHECKS.filter((one) => project.checks && project.checks[one.kind] && project.checks[one.kind].state === state)
      .map((one) => ({ project, one, last: project.checks[one.kind] })));
    const waiting = pick('wait');
    const asks = waiting.length ? `\n\n### 等你回答\n\n${waiting.map(({ project, one }) => `- **${project.name}** ${one.label}`).join('\n')}\n\n在 Flaude 那頁點開它回一句，它就接著做。` : '';
    const done = projects.map((project) => {
      const lines = CHECKS.map((one) => [one, project.checks && project.checks[one.kind]])
        // Finished with an answer, and not ordered again since (a check in the queue again says 排隊中, not its old result).
        .filter(([one, last]) => last && ['review', 'taken'].includes(last.state) && !(project.queued || []).includes(one.kind))
        .map(([one, last]) => `- **${one.label}** ${cellOf(project, one.kind)}${last.said ? `：${last.said.replace(/\s*\n\s*/g, ' ').slice(0, 160)}` : ''}`);
      return lines.length ? `#### ${project.name}\n\n${lines.join('\n')}` : '';
    }).filter(Boolean);
    const results = done.length ? `\n\n### 做完的\n\n${done.join('\n\n')}\n\n健檢只 commit 在本機。打「全收」Enter：做完的全部收下，一個個專案 push 上去（先說要推哪些，再按一次才推）。` : '\n\n還沒有做完的，進度條在跑。';
    return `${head}${took ? `\n\n${took}` : ''}${asks}${results}`;
  }

  return { reportOf, cardOf, owesTodo, CARD_WORDS, CHECKS, HOW, TAKE_ALL, readOrder, barOf, pushBarOf, harvestOf, totalOf, cellOf, underOf, peekOf };
});
