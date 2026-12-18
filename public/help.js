/**
 * The quiet key line at the foot of the page, the key sheet and the note beside it: the parts of the
 * page that are about the page itself. (The theme and the wallpaper are public/look.js.)
 */
(function (root) {
  const { escapeHtml } = root.FlaudeMd;
  const { KEY_GROUPS, LIST_KEYS, hintsFor } = root.FlaudeKeys;
  const { noticeFate } = root.FlaudeNotice;

  const table = (rows) => rows.map((row) => `<dt>${escapeHtml(row.keys)}</dt><dd>${escapeHtml(row.does)}</dd>`).join('');

  /** @param {{onReport?:(message:string)=>void}} [deps] what 回報這個 beside a red notice opens */
  function create(doc, { onReport = () => {} } = {}) {
    const $ = (id) => doc.getElementById(id);
    const isOpen = () => !$('help').hidden;
    const close = () => { $('help').hidden = true; };
    const toggle = () => { $('help').hidden = !$('help').hidden; };

    const drawHints = (models) => { $('hints').innerHTML = hintsFor(models).map(([keys, does]) => `<span class="hint"><b>${escapeHtml(keys)}</b> ${escapeHtml(does)}</span>`).join(''); };
    drawHints([]);
    // By what one wants to do; Alt stands where Omarchy has Super. Last, how to have Flaude as a window of its own.
    const APP = { title: '自己的視窗', rows: [
      { keys: '網址列的「安裝」', does: '在 Chrome 或 Edge 把 Flaude 裝成 App：自己的視窗、工作列有圖示、沒有網址列，按鍵都先給 Flaude' },
      { keys: 'flaude open', does: '在終端機打這行，打開那個視窗（還沒裝的話，用 Chrome 或 Edge 開成 App 視窗）' },
    ] };
    $('help-body').innerHTML = `<div class="hcols">${KEY_GROUPS.concat({ title: '清單裡（Alt+U）', rows: LIST_KEYS }, APP)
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

    return { toggle, close, isOpen, setNotice, keyed, setAbout, setModels: drawHints, lastTrouble: () => lastTrouble };
  }

  root.FlaudeHelp = { create };
})(self);
