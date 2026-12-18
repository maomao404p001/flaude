/**
 * 回報問題 (Alt+Z, or 回報這個 on a red notice): one sentence, then the draft the person's own Claude wrote from it
 * (lib/report.js), shown whole and editable as a block, then GitHub's new-issue page opened with it. The person
 * presses GitHub's submit; Flaude sends nothing. Without the server (or without Claude) the draft is the sentence
 * and the facts the page has. Runs in the page.
 */
(function (root) {
  const Face = root.FlaudeReportFace;
  const escapeText = (text) => String(text).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const FOOT = {
    ask: '<span><b>Enter</b> 寫成回報</span><span><b>Esc</b> 關掉</span>',
    writing: '<span><b>Esc</b> 關掉</span>',
    draft: '<span><b>Enter</b> 打開 GitHub</span><span><b>E</b> 編輯</span><span><b>C</b> 複製全文</span><span><b>Esc</b> 關掉</span>',
    editing: '<span><b>Esc</b> 改好了</span>',
    opened: '<span><b>C</b> 再複製一次</span><span><b>Esc</b> 關掉</span>',
  };

  /**
   * @param {Document} doc
   * @param {{post:Function, issues:()=>string, lastTrouble:()=>string, onClose:()=>void, open?:(url:string)=>void}} deps
   */
  function create(doc, { post, issues, lastTrouble, onClose, open = (url) => root.open(url, '_blank', 'noopener') }) {
    const $ = (id) => doc.getElementById(id);
    const veil = $('report');
    const body = $('report-body');
    let state = 'ask';
    let draft = null;
    let trouble = '';
    let asked = 0;

    function show(next, html) {
      state = next;
      body.innerHTML = html;
      $('report-foot').innerHTML = FOOT[next];
    }

    const whereTo = () => {
      const address = issues() || (draft && draft.issues) || '';
      return address.replace(/^https:\/\//, '');
    };

    function askView(say = '') {
      show('ask', '<div class="line newp-field"><span class="prompt">&gt;</span><input id="report-say" class="rsay" type="text" maxlength="2000" spellcheck="false" autocomplete="off" placeholder="哪裡怪怪的？一句話就好" aria-label="哪裡怪怪的"></div>'
        + '<p class="dim">按 Enter，你的 Claude 會把這句寫成一則給 Flaude 的回報。送出之前，你會先看到全文。</p>'
        + (trouble ? `<p class="dim rlast">會附上剛才的錯誤：${escapeText(trouble)}</p>` : ''));
      $('report-say').value = say;
      $('report-say').focus();
    }

    function draftView(note = '') {
      const where = whereTo();
      const by = draft.by === 'plain' ? '<p class="dim">這次 Claude 沒有寫（沒登入、額度用完或連不到），下面是你那句加上 Flaude 自己記下的資料。</p>' : '';
      const send = where
        ? `<p class="rwhere">按 Enter 會在瀏覽器打開 <b>${escapeText(where)}</b> 的新 issue 頁，內容就是下面這段。送出要你在那裡自己按；Flaude 不會自己送出任何東西。</p>`
        : '<p class="rwhere">不知道要送到哪裡（Flaude 還沒說它的 GitHub 位址）：按 C 複製全文，貼到任何地方。</p>';
      show('draft', `${send}${by}<div class="rblock"><span class="rctl"><button type="button" data-do="edit">編輯</button>`
        + `<button type="button" data-do="copy">複製</button></span><pre id="report-draft" tabindex="0"></pre></div>`
        + '<p class="dim">沒有 GitHub 帳號也沒關係：按 C 複製全文，寄給作者或貼到任何地方。</p>'
        + (note ? `<p class="rnote">${escapeText(note)}</p>` : ''));
      $('report-draft').textContent = Face.joinDraft(draft);
      veil.querySelector('.sheet').focus();
    }

    function edit() {
      if (state !== 'draft') return;
      const area = doc.createElement('textarea');
      area.id = 'report-edit';
      area.className = 'redit';
      area.value = Face.joinDraft(draft);
      area.spellcheck = false;
      $('report-draft').replaceWith(area);
      state = 'editing';
      $('report-foot').innerHTML = FOOT.editing;
      area.focus();
      // At the top, where the title is: the caret would otherwise take it to the end.
      area.setSelectionRange(0, 0);
      area.scrollTop = 0;
    }

    function doneEditing() {
      const area = $('report-edit');
      draft = { ...draft, ...Face.splitDraft(area ? area.value : Face.joinDraft(draft)) };
      draftView('改好了，Enter 會用改過的這份');
    }

    const copyAll = () => root.navigator.clipboard.writeText(Face.joinDraft(draft)).then(() => true, () => false);

    function write(sentence) {
      const mine = ++asked;
      show('writing', '<p class="rwriting">Claude 在寫<span class="dots"><i>.</i><i>.</i><i>.</i></span></p>');
      const facts = { browser: root.navigator.userAgent, lastError: trouble };
      // Without the server the page writes it itself, from what it has: the sentence and the error it showed.
      const plain = () => ({ ...Face.plainDraft(Face.scrub(sentence), { browser: Face.browserOf(facts.browser), lastError: Face.scrub(trouble) }), by: 'plain' });
      post('/api/report/draft', { sentence, ...facts }).then((made) => made, plain).then((made) => {
        if (mine !== asked || veil.hidden) return;
        draft = made;
        draftView();
      });
    }

    function send() {
      const address = issues() || draft.issues || '';
      if (!address) { copyAll().then((ok) => draftView(ok ? '已複製全文' : '複製不了：選取上面的字，Ctrl+C')); return; }
      const made = Face.issueUrl(address, draft);
      if (!made.copy) {
        open(made.url);
        show('opened', '<p class="rwhere">已在瀏覽器打開 GitHub 的新 issue 頁。在那裡看一眼，按 <b>Submit new issue</b> 送出。</p>'
          + '<p class="dim">沒有 GitHub 帳號的話，那一頁會先請你登入；不想登入就按 C 複製全文，寄給作者。</p>');
        return;
      }
      // Too long for an address: the body goes by the clipboard, and the page says where to paste it.
      copyAll().then((ok) => {
        open(made.url);
        show('opened', ok
          ? '<p class="rwhere">內容太長放不進網址，已經複製好了。在打開的 GitHub 頁面，點內文欄，<b>貼上</b>（Ctrl+V），再按 Submit new issue。</p>'
          : '<p class="rwhere">內容太長放不進網址，也複製不了：回到這裡按 C 再試，或選取全文 Ctrl+C，到 GitHub 頁面貼上。</p>');
      });
    }

    /** @param {string} [message] the trouble it is about  @param {string} [say] a sentence already written (Claude's offer) */
    function openSheet(message, say = '') {
      trouble = String(message || (lastTrouble ? lastTrouble() : '') || '').slice(0, 300);
      draft = null;
      asked += 1;
      veil.hidden = false;
      askView(String(say || '').slice(0, 2000));
    }

    function close() { if (veil.hidden) return; veil.hidden = true; asked += 1; onClose(); }

    function onKey(event) {
      if (veil.hidden) return false;
      if (event.key === 'Escape') { if (state === 'editing') doneEditing(); else close(); return true; }
      if (state === 'ask' && event.key === 'Enter' && !event.isComposing) {
        const said = $('report-say').value.trim();
        if (said) write(said);
        return true;
      }
      if (state === 'editing' || event.altKey || event.ctrlKey || event.metaKey) return false;
      if (state === 'draft' && event.key === 'Enter') { send(); return true; }
      if (state === 'draft' && event.code === 'KeyE') { edit(); return true; }
      if ((state === 'draft' || state === 'opened') && event.code === 'KeyC') { copyAll().then((ok) => { if (state === 'draft') draftView(ok ? '已複製全文' : '複製不了：選取上面的字，Ctrl+C'); }); return true; }
      return false;
    }

    veil.addEventListener('mousedown', (event) => { if (event.target === veil) close(); });
    body.addEventListener('click', (event) => {
      const button = event.target.closest('button[data-do]');
      if (!button) return;
      if (button.dataset.do === 'edit') edit();
      if (button.dataset.do === 'copy') copyAll().then((ok) => draftView(ok ? '已複製全文' : '複製不了：選取上面的字，Ctrl+C'));
    });

    return { open: openSheet, close, onKey, isOpen: () => !veil.hidden };
  }

  root.FlaudeReportSheet = { create };
})(self);
