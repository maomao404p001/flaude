/**
 * The quiet key line at the foot of the page, the key sheet and the note beside it: the parts of the
 * page that are about the page itself. (The theme and the wallpaper are public/look.js.)
 */
(function (root) {
  const { escapeHtml } = root.FlaudeMd;
  const { KEY_GROUPS, LIST_KEYS, hintsFor } = root.FlaudeKeys;
  const { noticeFate } = root.FlaudeNotice;

  // What Flaude does for someone, before the keys: the sheet a new person opens first (the ? in the bar, or on the first run).
  const INTRO = [
    ['只按 Enter 就好', '它在忙的時候你照樣說。跟手上的事有關的先排著，輪到再做；無關的另開一份專案副本，同時做。'],
    ['它不會停下來等你說「繼續」', '說完「下一步做什麼」，三秒後自己接著做。不想要就按 × 或 Esc。'],
    ['它問「要我做嗎」，按一下就交給它做完', '做事的格子裡，回答下面有「好，交給它做完」：旁邊開一格接著做，這一格留給你繼續聊。它先寫目的和「做完是」，自己一路做到底，岔路自己選、寫下來給你否決，收不回的事才停下來問。做完逐條附證據，你按「收下」。'],
    ['同時開好幾場', '一格一場對話，這格在跑你去下一格。答完沒看的會一直標著，上面那條會數給你看。'],
    ['先想清楚再動手，比較便宜', '聊天格不帶你的規則和工具，一句話便宜十倍。想好了按 Alt+G，帶著結論去專案裡做。'],
    ['對話太長，它自己換新的一場', '你不用管。畫面不會斷，只會看到上面的數字掉下來。'],
  ];
  const introHtml = () => '<section class="intro"><h2>歡迎使用 Flaude</h2><p class="dim">一樣的 Claude Code，搬進瀏覽器，少按很多鍵。它可以這樣幫你：</p>'
    + `<dl>${INTRO.map(([what, how]) => `<dt>${escapeHtml(what)}</dt><dd>${escapeHtml(how)}</dd>`).join('')}</dl>`
    + '<p class="dim">下面是全部按鍵。這一頁隨時按右上角的 <kbd>?</kbd> 或 <kbd>Alt+/</kbd> 打開。</p></section>';

  const table = (rows) => rows.map((row) => `<dt>${escapeHtml(row.keys)}</dt><dd>${escapeHtml(row.does)}</dd>`).join('');

  /** @param {{onReport?:(message:string)=>void}} [deps] what 回報這個 beside a red notice opens */
  function create(doc, { onReport = () => {} } = {}) {
    const $ = (id) => doc.getElementById(id);
    const isOpen = () => !$('help').hidden;
    const close = () => { $('help').hidden = true; };
    const toggle = () => { $('help').hidden = !$('help').hidden; };
    const open = () => { $('help').hidden = false; $('help-body').scrollTop = 0; };

    const drawHints = (models) => { $('hints').innerHTML = hintsFor(models).map(([keys, does]) => `<span class="hint"><b>${escapeHtml(keys)}</b> ${escapeHtml(does)}</span>`).join(''); };
    drawHints([]);
    // By what one wants to do; Alt stands where Omarchy has Super. Last, how to have Flaude as a window of its own.
    const APP = { title: '自己的視窗', rows: [
      { keys: '網址列的「安裝」', does: '在 Chrome 或 Edge 把 Flaude 裝成 App：自己的視窗、工作列有圖示、沒有網址列，按鍵都先給 Flaude' },
      { keys: 'flaude open', does: '在終端機打這行，打開那個視窗（還沒裝的話，用 Chrome 或 Edge 開成 App 視窗）' },
    ] };
    $('help-body').innerHTML = `${introHtml()}<div class="hcols">${KEY_GROUPS.concat({ title: '清單裡（Alt+U）', rows: LIST_KEYS }, APP)
      .map((group) => `<section><h3>${escapeHtml(group.title)}</h3><dl>${table(group.rows)}</dl></section>`).join('')}</div>`;
    $('help').addEventListener('mousedown', (event) => { if (event.target === $('help')) close(); });

    /** The last line of the key sheet: where a problem is reported, the address read from package.json by the server. */
    function setAbout(about) {
      const issues = about && /^https:\/\//.test(about.issues || '') ? about.issues : '';
      const report = issues ? `遇到問題、想要什麼：<a href="${escapeHtml(issues)}" target="_blank" rel="noopener noreferrer">${escapeHtml(issues)}</a>` : '';
      // Updating itself (lib/updater.js), and how to turn it off.
      const updating = about && about.updating ? '自動更新開著：有新版時，沒在做事就自己換好重開。不要的話用 FLAUDE_NO_UPDATE=1 啟動；終端機打 flaude update 可以手動更新'
        : '自動更新關著';
      $('help-about').innerHTML = [report, updating].filter(Boolean).map((line) => `<div>${line}</div>`).join('');
    }

    let fading = 0;
    let fate = noticeFate('trouble');
    // The last trouble said, for 回報這個 and for the report's facts, even after it has faded.
    let lastTrouble = '';
    $('note-rep').addEventListener('click', () => onReport($('note-text').textContent || lastTrouble));
    /**
     * The one line over the foot's end. how: true for news (not trouble), 'stay' for what stays true until it is
     * replaced (the server being gone); otherwise trouble, which goes after a few seconds or at the next key.
     */
    function setNotice(message, how, more = {}) {
      clearTimeout(fading);
      const kind = how === 'stay' ? 'stay' : how ? 'news' : 'trouble';
      fate = noticeFate(kind);
      $('note-text').textContent = message;
      $('note').classList.toggle('none', !message);
      // Trouble can be reported from where it is said; news cannot.
      $('note-rep').hidden = !message || kind === 'news';
      if (message && kind !== 'news') lastTrouble = message;
      // The plain words on the line; the technical reason, when there is one, on hover.
      if (more.tip) $('note').dataset.tipText = more.tip;
      else delete $('note').dataset.tipText;
      $('note').classList.toggle('quiet', kind === 'news');
      if (message && fate.ms) fading = setTimeout(() => { if ($('note-text').textContent === message) setNotice(''); }, fate.ms);
    }

    /** A key was pressed: trouble said before it has been read. */
    function keyed() { if (fate.onKey && $('note-text').textContent) setNotice(''); }

    return { toggle, open, close, isOpen, setNotice, keyed, setAbout, setModels: drawHints, lastTrouble: () => lastTrouble };
  }

  root.FlaudeHelp = { create };
})(self);
