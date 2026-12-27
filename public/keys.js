/**
 * The keyboard. A page never receives the Super key, so Alt stands in for it, with Omarchy's own
 * letters where Chrome on Windows leaves them free (it keeps Alt+F, E, Home, Space, Tab, F4; Alt+D is
 * its address bar unless the page takes the key first, which this page does).
 *
 * Keys are matched by the physical key (event.code): an input method changes event.key, not this.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.FlaudeKeys = api;
})(typeof self !== 'undefined' ? self : this, function () {
  // The arrows only, as in Omarchy: there Super+L is the layout and Super+J the split, not directions.
  const DIRS = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' };
  const PLAIN = { KeyT: 'themes', KeyW: 'close', KeyA: 'read', KeyU: 'list', KeyM: 'full', KeyO: 'sides', KeyY: 'type', Slash: 'keys', KeyL: 'layout', KeyD: 'cols', KeyG: 'carry', KeyB: 'fork', KeyJ: 'day', KeyI: 'others', KeyC: 'bring', KeyH: 'time', KeyR: 'update', KeyK: 'kit', KeyS: 'sendto', KeyV: 'carries', KeyX: 'files', KeyZ: 'report' };
  // Omarchy steps through workspaces with Super+Tab; Alt+Tab is Windows' own, so the brackets stand in.
  const STEP = { BracketRight: 1, BracketLeft: -1 };

  /** @returns {null|{name:string, dir?:string|number, n?:number, back?:boolean}} what a keydown asks for, if anything */
  function actionOf(event) {
    if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.code === 'KeyK') return { name: 'list' };
    // As in Claude Code, Ctrl+O shows the process: here it opens a tile's folded tool lines, and closes them.
    if (event.ctrlKey && !event.altKey && !event.shiftKey && !event.metaKey && event.code === 'KeyO') return { name: 'process' };
    if (!event.altKey || event.ctrlKey || event.metaKey) return null;
    const { code, shiftKey } = event;
    if (DIRS[code]) return { name: shiftKey ? 'swap' : 'focus', dir: DIRS[code] };
    if (code === 'Enter' || code === 'NumpadEnter') return { name: shiftKey ? 'work' : 'new' };
    // With Shift, as it was before there was a menu: straight to the palette before this one.
    if (code === 'KeyT' && shiftKey) return { name: 'palette', back: true };
    if (code === 'KeyP') return { name: 'wall', own: Boolean(shiftKey) };
    if (/^Digit[1-9]$/.test(code)) return { name: shiftKey ? 'send' : 'space', n: Number(code.slice(5)) };
    if (code === 'KeyY' && shiftKey) return { name: 'motion' };
    if (code === 'KeyN' && shiftKey) return { name: 'notify' };
    // Beside Alt+U (the conversations): with Shift, everything that runs in the background.
    if (code === 'KeyU' && shiftKey) return { name: 'background' };
    // The phones paired with this Flaude (public/pairsheet.js): M for mobile, beside Alt+M's full tile.
    if (code === 'KeyM' && shiftKey) return { name: 'phone' };
    if (code === 'KeyR' && shiftKey) return { name: 'rename-space' };
    if (code === 'KeyG' && shiftKey) return { name: 'carry-new' };
    // Beside Alt+J (今天), where what is sent off here comes back.
    if (code === 'KeyJ' && shiftKey) return { name: 'picks' };
    // Beside Alt+S (送去): with Shift the answer is kept as a file.
    if (code === 'KeyS' && shiftKey) return { name: 'save-answer' };
    // Omarchy's resize keys, Super+- and Super+= (Shift for height), a hundred pixels a press; Alt+0 back to even shares.
    if (code === 'Minus' || code === 'Equal') return { name: 'size', axis: shiftKey ? 'y' : 'x', px: code === 'Minus' ? -100 : 100 };
    if (code === 'Digit0' && !shiftKey) return { name: 'even' };
    if (shiftKey) return null;
    if (STEP[code]) return { name: 'step', dir: STEP[code] };
    // Alt+Home is Chrome's home page; Alt+End is free.
    if (code === 'End') return { name: 'latest' };
    return PLAIN[code] ? { name: PLAIN[code] } : null;
  }

  /** What the list adds while it is up. Alt stands in for the U panel's Ctrl, which a browser keeps for itself (Ctrl+N, Ctrl+W, Ctrl+R). */
  function listActionOf(event) {
    if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return null;
    const name = { KeyR: 'rename', KeyB: 'fork', KeyA: 'read', KeyX: 'close', KeyN: 'fresh', KeyT: 'page', KeyP: 'pin', ArrowUp: 'scroll-up', ArrowDown: 'scroll-down' }[event.code];
    return name ? { name } : null;
  }

  /** Ctrl+K, then one key, as in the U panel: the rarer things, and where the list stands. Any other key goes back. */
  function prefixActionOf(event) {
    if (event.ctrlKey || event.metaKey || event.altKey) return null;
    return { KeyR: 'rename', KeyF: 'fork', KeyX: 'close', KeyH: 'closed', KeyN: 'fresh', KeyT: 'takeall', KeyG: 'group', KeyC: 'tidy', Slash: 'find', ArrowLeft: 'left', ArrowRight: 'right', ArrowDown: 'middle' }[event.code] || null;
  }

  /** @param {string} order  @param {{withClosed?:boolean, hidden?:number}} [closed] whether the closed ones are shown, and how many are not */
  const PREFIX_HINT = (order, closed = {}) => `R 改名　F 分岔出新對話　X 關掉它　T 終端機開著的全部接過來　G 依專案分組　C 收掉這個專案停著的　`
    + `H ${closed.withClosed ? '收起' : '顯示'}已關閉的對話${closed.hidden ? `（${closed.hidden}）` : ''}　/ 找對話　← → 靠左靠右看後面　↓ 回中間　其他鍵返回`;
  // The keys of the list itself, named on that page too, for looking up.
  const PREFIX_EVERYDAY = ['↑↓ 換對話', 'Alt+↑↓ 捲回覆', 'Alt+A 已讀', 'Shift+Tab 回剛剛那個', 'Alt+N 新對話', 'Alt+X 關掉', 'Enter 沒打字就打開'];

  // By what one wants to do, the most used first in each group; talking and tiles first, what a first day needs.
  const KEY_GROUPS = [
    { title: '說話', rows: [
      { keys: 'Enter', does: '送出。這格在忙時：跟手上的事有關（回話、剛剛、然後、提到它改的檔）就排隊；無關的帶著這場說過的話，分去專案的一份副本同時做。排隊那句可以改去副本做或 × 拿掉，分出去的可以改排隊' },
      { keys: 'Shift+Enter', does: '換行' },
      { keys: 'Ctrl+V', does: '貼上圖片，會變成 [圖1]' },
      { keys: '↑ ↓', does: '叫回打過的字，一次往回一句；↓ 回到正在打的（清單和今天裡是 Ctrl+↑ ↓）' },
      { keys: '選字，Alt+Q', does: '選一段回覆裡的字，按旁邊的「問 AI」或 Alt+Q：它變成引用，接著打你要問的' },
      { keys: 'Esc', does: '停下 Claude，或取消引用' },
    ] },
    { title: '格子', rows: [
      { keys: 'Alt+Enter', does: '開一格新的聊天' },
      { keys: 'Alt+B', does: '分支：從這一格的全部內容分岔出一格新的，原本那格不動' },
      { keys: 'Alt+← ↑ ↓ →', does: '換到旁邊那一格' },
      { keys: 'Alt+1 … 9', does: '到第幾個工作區（每個工作區一組格子）' },
      { keys: 'Alt+W', does: '關掉這一格，對話留在清單裡' },
      { keys: 'Alt+U', does: '清單：所有對話，不用打開就能看、能回（Ctrl+K 也可以）' },
      { keys: 'Alt+Shift+U', does: '背景：在跑的對話、程式、服務，一個一個打開、暫停、停止（點上面那條列的收件匣也可以）' },
      { keys: 'Alt+A', does: '這一格的回覆標為已讀（點格子下面的「未讀」也可以）' },
      { keys: 'Alt+M', does: '這一格放到最大，再按一次還原' },
      { keys: 'Alt+Shift+← ↑ ↓ →', does: '跟旁邊那一格換位置' },
      { keys: 'Alt+- / Alt+=', does: '這一格窄一點 / 寬一點（左右排就是這一欄）' },
      { keys: 'Alt+Shift+- / Alt+Shift+=', does: '這一格矮一點 / 高一點' },
      { keys: 'Alt+0', does: '這個工作區的格子回到一樣大' },
      { keys: 'Alt + 左鍵拖', does: '搬這一格：放到另一格上就換位置' },
      { keys: 'Alt + 右鍵拖', does: '拉這一格的大小（拖格子之間的縫也可以，連點兩下縫回到一樣大）' },
    ] },
    { title: '工作區', rows: [
      { keys: 'Alt+Shift+1 … 9', does: '把這一格帶到那個工作區' },
      { keys: 'Alt+] / Alt+[', does: '下一個 / 上一個有東西的工作區' },
      { keys: 'Alt+L', does: '這個工作區換排法：平鋪 / 左右排' },
      { keys: 'Alt+Shift+R', does: '幫這個工作區取名字：在上面那條列直接打，Enter 留下，Esc 取消，清空就拿掉名字' },
      { keys: 'Alt+D', does: '左右排的時候，一個畫面排幾欄：1、2、3' },
    ] },
    { title: '做事', rows: [
      { keys: 'Alt+Shift+Enter', does: '選一個專案，在它的資料夾裡開一格做事' },
      { keys: 'Alt+G', does: '帶去做事：把這場聊天的結論帶到專案裡動手，聊天留著' },
      { keys: 'Alt+G（在做事的格子）', does: '帶去聊：它寫一段現況，旁邊開一格聊天討論方向；在那格再按 Alt+G，結論帶回原本這一格' },
      { keys: '/', does: '指令和技能的選單（/compact、/model、/usage…），↑↓ 選，Tab 補完' },
      { keys: '@', does: '找專案裡的檔案放進句子，↑↓ 選，Tab 補完' },
      { keys: 'Tab（輸入列空著）', does: '帶入灰字的那句：Claude 猜你接下來要說的，可以改完再 Enter' },
      { keys: 'Shift+Tab', does: '換這一格的權限：自動 / 每次問 / 改檔不問 / 只規劃' },
      { keys: 'Ctrl+Enter', does: '突然想到的：打一句就在專案的一份副本裡開做，這一格做到一半也可以，想到幾件就按幾次；做完列在輸入列上面' },
      { keys: 'Ctrl+Enter（輸入列空著）', does: '收下輸入列上面做完的那一件；專案在同一個地方也改過的話，它自己合併好再收' },
      { keys: 'Ctrl+Shift+Enter', does: '上線：把收下的推上 GitHub，照這個專案的方式部署，再到網站上確認是新版' },
      { keys: 'Alt+Shift+J', does: '還沒做的，挑幾件去做：Claude 列出來，你按數字打勾、Enter 出發；每件在專案的一份副本裡自己做完，回「今天」等你收' },
      { keys: 'Alt+End', does: '到最新，之後跟著寫到哪看到哪（輸入列空著時 End 也可以）；往上捲就不跟了' },
      { keys: 'Alt+Shift+G', does: '開新的：把聊天的結論帶去一個現在才建的新專案（取名字，Enter 建立）' },
      { keys: 'Ctrl+S', does: '檔案格：存檔（Alt+V 的 Enter、回答裡的檔案、改動上的檔名都會開成檔案格）' },
      { keys: 'Ctrl+Shift+V', does: 'Markdown 檔案格：看排好的樣子 / 改原始碼（檔名旁邊的「編輯」也是）' },
      { keys: '檔案格最下面', does: '問這個檔：Enter 送去開它的那格對話，選起來的那段（和行號）一起帶去；在排好的樣子上直接打字也會跳到這裡' },
      { keys: 'Alt+V', does: '這一格的 Claude 帶了什麼：你的指示和規則、專案的 CLAUDE.md、記憶、技能、MCP、hooks，各多大、何時改的（在格子裡打 /memory 也會開）' },
      { keys: 'Enter', does: '在做事的格子打一句話：是做過、留下來的動作（換顏色、改一段字、加一頁…）而且要填的都說了，就直接做，不經過 Claude、不花額度，對話裡留一張卡；其他的照常交給 Claude' },
      { keys: 'Ctrl+Z', does: '輸入列空的時候：還原剛才直接做的那個動作（只動它改過、之後沒再變的檔案）' },
      { keys: 'Ctrl+O', does: '做完的回合，過程收成一行（測試結果留著）：全部打開，再按一次收回；點那一行只開那一段' },
      { keys: 'Enter', does: '對話開在終端機裡的時候：接過來在這裡聊（會先問一次）' },
    ] },
    { title: 'Claude 問你的時候', rows: [
      { keys: '1 2 3', does: '按數字回答：允許、不允許，或選一個選項' },
      { keys: 'Enter', does: '允許（計畫：照這個做）' },
      { keys: '打字 + Enter', does: '不允許，並告訴它改怎麼做；問題則是用自己的話回答' },
      { keys: 'Esc', does: '不允許，這一輪停下來' },
    ] },
    { title: '問其他模型', rows: [
      { keys: 'Enter', does: '只問 Claude；旁邊的 codex、agy（有裝才有）不會動' },
      { keys: 'Alt+I', does: '問旁邊兩家的看法：輸入列有字就看「我正要這樣說」，沒字就看 Claude 上一個回答。字留在輸入列' },
      { keys: 'Alt+C', does: '把它們的看法帶給 Claude：跟下一句一起送，不打字直接 Enter 也可以；再按一次取消' },
    ] },
    { title: '裝好的', rows: [
      { keys: 'Alt+K', does: '裝在 Flaude 裡的東西：Enter 打開（網站在 Flaude 旁邊開成自己的視窗，再按一次回到同一個），N 加一個網站，X 拿掉' },
      { keys: 'Alt+K 1 … 9', does: '直接打開第幾個（上面那條列右邊的小記號，順序一樣）' },
      { keys: 'Alt+S', does: '送去：選起來的字；沒選就是最新回答裡的區塊（幾個就用 ↑↓ 選，預設最後一個；改過就用改過的），沒有區塊才是整則回答；送出前會給你看全文和送去哪裡' },
      { keys: 'Alt+X', does: '檔案：所有專案，各自 Claude 上次做事的時間和場數、git 狀態、多大（大的是哪幾個資料夾），上面一行是總數、九十天沒動的、共多大、磁碟還剩多少；Enter 到那裡做事，Shift+Enter 聊它，Ctrl+Enter 打開 README，Alt+C 複製路徑；只看不改' },
      { keys: 'Alt+Shift+S', does: '存檔：最新的回答存成 markdown 檔（資料夾裡的 docs/），回答下面會寫檔名，點檔名打開；再按一次告訴你在哪' },
    ] },
    { title: '外觀', rows: [
      { keys: 'Alt+T', does: '配色選單：邊選邊看，Enter 就用，Esc 還原' },
      { keys: 'Alt+P', does: '換這個配色的下一張桌布（加 Shift 回到它自己畫的）' },
      { keys: 'Alt+Y', does: '字體：用看的選字體和大小' },
      { keys: 'Alt+Shift+Y', does: '動態：開 / 關（進度條、滑入這些；系統關掉動畫也照樣動，除非在這裡關）' },
      { keys: 'Alt+Shift+M', does: '手機：用手機的相機掃 QR 碼配對，之後在手機上看對話、回 Claude；配好的手機列在這裡，X 登出。要先照 docs/hooking-up.md 打開手機的連線' },
      { keys: 'Alt+Shift+N', does: '桌面通知：開 / 關。Flaude 不在前面時，格子做完或在等你回答就跳通知，點一下回到那格（第一次按會問瀏覽器；Windows 的設定 → 系統 → 通知 裡也要允許這個瀏覽器）' },
      { keys: 'Alt+O', does: '收起 / 打開旁邊的 codex、agy' },
      { keys: '?', does: '這張按鍵表（打字中用 Alt+/）' },
    ] },
    { title: '今天', rows: [
      { keys: 'Alt+J', does: '今天：列出今天要拿到的結果，一行一條；? 開頭是要做的決定，+ 是要開的專案' },
      { keys: 'Alt+R', does: '更新：列上出現「新版」或「有新版」時，馬上換成新版（打到一半的字會留著）；「已更新」時看改了什麼' },
      { keys: 'Alt+Z', does: '回報問題：說一句哪裡怪怪的，你的 Claude 把它寫成給 Flaude 的回報；你先看全文、可以改，再自己到 GitHub 按送出（紅字的錯誤旁邊也有「回報這個」）' },
      { keys: 'Alt+H', does: '時間：今天在場多久、AI 做了多久、幾個回合、幾個 commit；D 看每一天（點上面那條列的時間也可以）' },
      { keys: 'Enter', does: '看選到哪一條：寫下、交給 Claude、回它一句（不用打開）、寫下決定' },
      { keys: 'Alt+P', does: '選一個專案，把這一條交到那裡做' },
      { keys: 'Alt+M', does: '換誰做：Claude，或只查不改的其他模型' },
      { keys: '今天裡 Alt+H', does: '同一條再交給一場新的對話' },
      { keys: 'Alt+S', does: '這一條太大：請 Claude 拆成幾個小的；回來後 Alt+S 一條一條收下，Alt+Shift+S 不要' },
      { keys: '↑ ↓（今天裡）', does: '選一條：選到的那一條，它的回答整篇攤開在原地；PgUp PgDn 捲它' },
      { keys: 'Alt+O', does: '把負責這一條的對話打開成一格：整場對話、它做過的每一步都在那裡' },
      { keys: 'Alt+A（在副本裡做的）', does: '收下：把改動放進專案並 commit，不會 push' },
      { keys: 'Alt+R（在副本裡做的）', does: '退：丟掉那份副本，專案沒有動過' },
      { keys: 'Alt+D', does: '完成（由你說了算），再按一次改回來' },
      { keys: 'Alt+↑ ↓', does: '調順序' },
      { keys: 'Ctrl+↑ ↓', does: '叫回在這裡打過的字' },
      { keys: 'Alt+X', does: '拿掉這一條' },
      { keys: 'Alt+Y', does: '回頭看前一天（只能看）' },
    ] },
  ];
  const KEYS = KEY_GROUPS.flatMap((group) => group.rows);

  const LIST_KEYS = [
    { keys: '打字', does: '對選到的那一場說話，Enter 直接送，不用打開' },
    { keys: 'Enter', does: '沒打字就把它打開成一格' },
    { keys: '↑ ↓', does: '換一場' },
    { keys: 'Tab', does: '下一個等你的或沒讀的（Shift+Tab 回剛剛那個）' },
    { keys: 'Alt+↑ ↓', does: '捲右邊的回覆' },
    { keys: 'Ctrl+↑ ↓', does: '叫回在清單裡打過的字，↓ 回到正在打的' },
    { keys: 'Alt+A', does: '標成已讀' },
    { keys: 'Alt+N', does: '新對話：打第一句，在背景開始，不開格子' },
    { keys: 'Alt+B', does: '分岔：從這場的全部內容開一場新的' },
    { keys: 'Enter', does: '選到開在終端機裡的那一場：接過來在這裡聊（會先問一次，打了字就一起送）' },
    { keys: '/', does: '找對話；貼上資料夾路徑就在那裡做事' },
    { keys: 'Alt+R', does: '改名字' },
    { keys: 'Alt+X', does: '關掉它那一格（還在跑要按兩次）' },
    { keys: 'Ctrl+K', does: '再按一鍵：← → 清單靠左靠右，↓ 回中間，還有上面這些' },
  ];

  const HINTS = [['Alt+U', '等你的、所有對話'], ['Alt+Enter', '新聊天'], ['Alt+Shift+Enter', '到專案做事'], ['Alt+G', '帶去做事'], ['Alt+←→', '換格'], ['Alt+W', '關'], ['Alt+/', '全部按鍵']];

  /**
   * The foot's keys: the few used all day, the rest are in Alt+/. Where codex or agy is installed, the key that asks
   * them is named too (Enter never asks them), before the way to all keys, which stays at the end.
   */
  const hintsFor = (models) => (models && models.length
    ? HINTS.slice(0, -1).concat([['Alt+I', '第二意見']], HINTS.slice(-1)) : HINTS);

  const PICK_HINTS = [['↑↓', '選'], ['Enter', '就在這裡'], ['打字', '找專案，或貼上資料夾路徑'], ['Esc', '離開']];

  // The foot names a few keys only, as the U panel's does; the rest are a Ctrl+K away.
  const LIST_HINTS = [['Enter', '回覆，沒打字就打開'], ['Tab', '下個等你的'], ['Ctrl+↑', '打過的字'], ['Alt+N', '新對話'], ['Alt+T', '換頁'], ['Ctrl+K', '全部按鍵']];

  /** The list's foot while closed conversations are left out: how many, and the keys that show them. */
  const closedHint = (hidden, withClosed) => (hidden > 0 && !withClosed ? `已關閉和健檢 ${hidden} · Ctrl+K H 顯示` : '');

  return { closedHint, actionOf, listActionOf, prefixActionOf, KEYS, KEY_GROUPS, LIST_KEYS, HINTS, hintsFor, LIST_HINTS, PREFIX_HINT, PREFIX_EVERYDAY, PICK_HINTS };
});
