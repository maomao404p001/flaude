/**
 * 交辦 (lib/job.js) in a tile (what it is for stands in the tile's title, public/preview.js titleOf): one bar above the line while a piece of work is handed over. What it is for and
 * what counts as done, what Claude picked by itself (each can be vetoed), and at its end 收下. Always in sight:
 * what the person spent on it and what Claude did for it.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.FlaudeJobBar = api;
})(typeof self !== 'undefined' ? self : this, function () {
  const esc = (text) => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const STATES = { run: '交辦中', wait: '等你', review: '做完了' };
  const TICK_MS = 20000;

  /** "1 小時 52 分", "12 分", "不到 1 分鐘": the same words as lib/job.js. */
  function spent(ms) {
    const minutes = Math.floor(ms / 60000);
    if (minutes < 1) return '不到 1 分鐘';
    if (minutes < 60) return `${minutes} 分`;
    const rest = minutes % 60;
    return `${Math.floor(minutes / 60)} 小時${rest ? ` ${rest} 分` : ''}`;
  }

  const listHtml = (rows, cls) => (rows.length ? `<ol class="${cls}">${rows.join('')}</ol>` : '');

  /** What the bar says about a piece of work. @param {{busy:boolean, now:number}} at */
  function html(job, { busy, now }) {
    if (!job || !STATES[job.state]) return '';
    const worked = (job.workMs || 0) + (busy && job.roundAt ? Math.max(0, now - job.roundAt) : 0);
    const counts = `你出手 ${job.acts} 次 · 它做了 ${spent(worked)}${job.auto ? ` · 自己接了 ${job.auto} 次` : ''}`;
    const head = `<div class="jh"><b class="js ${job.state}">${STATES[job.state]}</b>`
      + `<span class="jg">${job.goal ? '' : '它正在寫目的和「做完是」…'}</span>`
      + `<span class="jl">${counts}</span><button type="button" class="jx" title="結束交辦：它不再自己接著做">×</button></div>`;
    const done = job.state === 'review' && Array.isArray(job.done);
    const criteria = done ? listHtml(job.done.map((row) => `<li class="${row.ok ? 'ok' : 'no'}">${esc(row.text)}</li>`), 'jc done')
      : listHtml((job.criteria || []).map((row) => `<li>${esc(row.text || row)}</li>`), 'jc');
    const not = job.not && !done ? `<p class="jn">不做：${esc(job.not)}</p>` : '';
    const vetoed = job.vetoed || [];
    const picked = (job.decisions || []).map((text, i) => (vetoed.includes(text)
      ? `<li class="vetoed"><s>${esc(text)}</s><span>已否決</span></li>`
      : `<li><span>${esc(text)}</span><button type="button" class="jv" data-i="${i}">否決</button></li>`));
    const decisions = picked.length ? `<p class="jdh">它自己決定的（不同意就否決，它會改回來）</p><ul class="jd">${picked.join('')}</ul>` : '';
    const wait = job.state === 'wait' ? '<p class="jw">它停下來了：回答它，或說一句接著做，它會繼續。</p>' : '';
    const review = job.state === 'review' ? '<p class="jr"><button type="button" class="jt">收下</button><span>不對就直接打字說哪裡要改，它會接著做</span></p>' : '';
    return head + criteria + not + decisions + wait + review;
  }

  /** @param {{bar:Element, id:string, post:Function, onNotice:Function, summary:Function}} deps */
  function create({ bar, id, post, onNotice, summary }) {
    let timer = 0;
    const jobOf = () => { const now = summary(); return now && !now.chat ? now.job || null : null; };

    function draw() {
      const job = jobOf();
      const now = summary();
      bar.hidden = !job;
      const words = html(job, { busy: Boolean(now) && now.mode !== 'idle', now: Date.now() });
      const col = bar.querySelector('.col');
      if (col.dataset.html !== words) { col.innerHTML = words; col.dataset.html = words; }
      // While it works the minutes go on without news from the server.
      const running = Boolean(job) && job.state === 'run';
      if (running && !timer) timer = setInterval(draw, TICK_MS);
      if (!running && timer) { clearInterval(timer); timer = 0; }
    }

    function act(body) {
      post('/api/job', { id, ...body }).then(() => onNotice(''), (err) => onNotice(err.message));
    }

    /** @returns {boolean} whether the click was the bar's */
    function onClick(event) {
      const target = event.target.closest ? event.target.closest('.jobbar button') : null;
      if (!target || !bar.contains(target)) return false;
      if (target.classList.contains('jt')) act({ act: 'take' });
      else if (target.classList.contains('jx')) act({ act: 'end' });
      else if (target.classList.contains('jv')) act({ act: 'veto', index: Number(target.dataset.i) });
      return true;
    }

    return { draw, onClick, remove: () => { clearInterval(timer); timer = 0; } };
  }

  return { html, create, spent };
});
