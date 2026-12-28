<h1><picture><source media="(prefers-color-scheme: light)" srcset="assets/wordmark-light.svg"><img src="assets/wordmark-dark.svg" alt="Flaude" width="520"></picture></h1>

**把 Claude Code 從黑視窗搬出來。** 一樣的 Claude，同時開好幾場，額度少燒一大半。

[English](README.md) · [官網，可以直接在頁面上試](https://jeffrey0117.github.io/flaude/)

<picture>
  <source media="(prefers-color-scheme: light)" srcset="assets/hero-light.png">
  <img src="assets/hero-dark.png" alt="Flaude：瀏覽器裡平鋪三場對話，中間開著配色選單">
</picture>

```
npx github:Jeffrey0117/flaude
```

然後打開 <http://127.0.0.1:4497>。不用 API 金鑰，用的是你電腦上已經登入的 Claude Code。

> Flaude 是非官方專案，與 Anthropic 沒有關係，也沒有獲得其背書。Claude 與 Claude Code 是 Anthropic 的。
> Flaude 不提供 Claude：你自己裝好 Claude Code、用自己的帳號登入，Flaude 只是把同一個 `claude` 指令搬到網頁上用。

## 這個 fork 的修改

這是 [Jeffrey0117/flaude](https://github.com/Jeffrey0117/flaude) 的 fork，Flaude 本身是 Jeffrey0117 做的。這個 fork 由 [@maomao404p001](https://github.com/maomao404p001) 維護，加上了下面這些功能：

**手機**（2026-12-18 到 12-20）
- 手機介面改成聊天 App 的樣子，串起終端機和 Claude App 的對話
- 清單左滑標為已讀、右滑釘選，長按跳出像 LINE 一樣的預覽，可以重新命名
- 清單右上角「選取」，一次選多個對話放回、關閉、已讀或刪除
- 配色選單和主題桌布，選好的配色記在這支手機上
- 對話裡的 ＋ 可以傳圖片和檔案
- 可以對終端機裡的對話說話
- ＋ 開聊天；聊天時回「要」，就自動帶去做事
- 通知點了直接跳到對的地方（Claude App 的對話跳 App，Flaude 的對話打開並準備好回覆）

**手機**（2026-12-28）
- 語音輸入：點麥克風開始說，說完按確定，電腦上的 Superwhisper 轉成文字（簡體自動轉繁體）
- 點已選的圖片可以編輯：裁剪、縮小尺寸，用畫筆、方框、箭頭、文字標註，可復原、擦掉、全部清掉
- 終端機的對話顯示在 Claude Code 裡改好的名稱（/rename）
- Claude 做事中從手機傳的句子，也會出現在對話裡
- 終端機的對話顯示最近 10 段，不只最後一段
- 「更多」頁最上面顯示用量：5 小時和本週各一條，剩多少、什麼時候重算

**電腦**
- 背景面板：在跑的對話、程式、服務集中在一處，能打開、暫停、停止
- 清單標出對話在桌面的哪個工作區、哪個螢幕
- 清單排序統一為：在跑 → 沒讀 → 讀過，各組新的在前

## 三十秒看完

![空工作區上的 FLAUDE 大字、歡迎畫面、串流回答、配色選單一路換過去、收件匣裡不開對話直接回一句、把聊天帶去做事](assets/demo.gif)

這是用 repo 裡附的示範站錄的（`npm run demo`）：對話是預先寫好的，沒有用到 Claude。
同一個示範站在[官網](https://jeffrey0117.github.io/flaude/)上可以直接玩。

## 六個原因

1. **同時開好幾場。** 一格一場對話，這格在跑，你去下一格講別的；你不在的時候答完的會一直標著沒讀，上面那條會數給你看（`2 封新回覆 · 1 個在跑`）。不用再等一場跑完才能問下一件事。
2. **聊天便宜十倍。** 聊天格不帶你的規則、skill 和 MCP 工具：第一句話大約 7 千 token；在規則很多的終端機對話裡是 8 萬起跳。
   這是在作者自己的設定上量的，你的會不一樣。
3. **一個鍵從聊到做。** 聊了十幾回合，按 Alt+G，只帶四百字左右的結論去專案，不是整場搬過去。
4. **對話太長它自己換新的。** 對話變重的時候，Flaude 請 Claude 寫一根接力棒，換到新的一場接著做。畫面不會斷，你只會看到上面的數字掉下來。
5. **想聽第二意見時，ChatGPT 和 Gemini 就在旁邊。** 有裝 `codex` 或 `agy` 的話，Alt+I 問它們怎麼看（看你正要說的那句，或 Claude 上一個回答），Alt+C 把它們的看法帶給 Claude。Enter 只問 Claude。各用各的登入，另外兩家只能讀。
6. **好看到想一直開著。** 回覆排得像文章、能貼圖、能排數學式、深淺共 12 套配色、全鍵盤操作。

| | |
|---|---|
| ![所有對話的清單](assets/list.png) | ![第一次打開的歡迎](assets/welcome.png) |
| Alt+U：所有對話，不用打開就能回下一句 | 第一分鐘：五件事可以試，做過的會打勾 |

## 聊天 vs 做事

```
┌─ chat ─────────────────┐            ┌─ work ──────────────────┐
│ no rules, no tools     │   Alt+G    │ your rules, hooks, MCP  │
│ reads files, searches  │ ─────────▶ │ edits files, runs cmds  │
│ ~7k a sentence         │  ~400 ch.  │ 80k+ a sentence         │
└────────────────────────┘            └─────────────────────────┘
```

想事情的時候開聊天格。想清楚了按 Alt+G：聊天自己把結論寫成一段交接，你選一個專案，那裡開一格做事，
交接就是它的第一句話。聊天留在原地。

## 用結果來排一天

按 Alt+J 打開今天。寫下今天要拿到的東西，一行一條：一個結果、一個要開的專案、一個要做的決定。每一條按一個鍵交給 AI（Claude 到專案裡做或開聊天，或請別的模型只查不改），它們同時在背景跑，不用開格子。這一頁就是今天的全貌：誰在做哪一條、最新回覆的第一段、哪一條在等你。完成由你說了算。

在場時間從你在頁面上的動作和正在跑的回合算出來，一天按時段攤開：花了幾小時，拿到幾個結果。做滿四小時會問一次方向還對不對。紀錄一天一個檔，放在資料夾裡。

![今天這一頁：五條和各自的狀態、誰在做，底下是按時段的時間軸](assets/today.png)

在做事的格子上按 Alt+G 是反方向：它寫一段現況，旁邊開一格聊天便宜地討論方向，談完在那格再按 Alt+G，
結論帶回原本同一場做事的對話。

做事做到一半，發現有件事屬於別的專案，Claude 會把它寫成一張「交給」的卡。按「在 webshop 開工」，
旁邊就開一格、用卡上的字開始做；那顆鍵接著顯示在做、等你回答或做完了，再按就過去看。

## 按鍵

Alt 是主鍵（網頁收不到 Super）。在 Flaude 裡按 `?` 看這張表。

| 按鍵 | 做什麼 |
|---|---|
| Alt+Enter | 開一格新的聊天 |
| Alt+Shift+Enter | 選一個專案，在它的資料夾裡開一格做事 |
| Alt+G | 帶去做事：把這場聊天的結論帶到專案裡動手；在做事的格子上是帶去聊，談完再帶回來 |
| Alt+J | 今天：列出要拿到的結果，交給 AI，看在場時間 |
| Alt+H | 時間：今天在場多久、AI 做了多久、幾個回合、幾個 commit；按 D 看每一天的紀錄 |
| Alt+R | 更新：列上出現「新版」時，馬上換成新版（打到一半的字會留著） |
| Alt+U（或 Ctrl+K） | 清單：所有對話分成沒讀的 / 在跑 / 讀過的 / 已關閉。打字按 Enter 直接回選到的那場，不用打開；空著按 Enter 才打開；Tab 跳到下一個沒讀的；Alt+N 在背景開一場新的；Alt+B 分岔；Alt+A 標為已讀 |
| Alt+← ↑ ↓ → | 換到旁邊那一格 |
| Alt+Shift+← ↑ ↓ → | 跟旁邊那一格換位置 |
| Alt+W | 關掉這一格（對話留在清單裡） |
| Alt+M | 這一格放到最大，再按一次還原 |
| Alt+1 … 9 | 到第幾個工作區 |
| Alt+Shift+1 … 9 | 把這一格帶到那個工作區 |
| Alt+] / Alt+[ | 下一個 / 上一個有東西的工作區 |
| Alt+L | 這個工作區換排法：平鋪 / 左右排 |
| Alt+D | 左右排的時候，一個畫面排幾欄：1、2、3 |
| Alt+I | 問 codex、agy 的看法：輸入列有字就看那句，沒字就看 Claude 上一個回答 |
| Alt+C | 把它們的看法跟下一句一起帶給 Claude（不打字直接 Enter 就只送看法） |
| Alt+O | 收起 / 打開旁邊的 codex、agy |
| Alt+T | 配色選單：邊選整頁邊跟著換，Enter 就用，Esc 還原 |
| Alt+P | 換這個配色的下一張桌布（加 Shift 回到它自己畫的那張） |
| Alt+Y | 字體和大小 |
| Enter / Shift+Enter | 送出（Claude 還在答也可以送，會排隊）/ 換行 |
| Ctrl+Enter（在做事的格子） | 突然想到的：這一句馬上在專案的一份副本裡做，這一格做到一半也可以；想到幾件按幾次。做完列在輸入列上面：空著按 Ctrl+Enter 收下，Ctrl+Shift+Enter 上線（推上去、部署、確認） |
| ↑（輸入列是空的） | 叫回上一句 |
| Ctrl+V | 貼上圖片 |
| 選字，Alt+Q | 問這一段：選到的字變成引用，接著打你要問的（或點選取旁邊的「問 AI」） |
| Esc | 取消引用；沒有引用時停下 Claude |

介面目前是繁體中文。Claude 會用你跟它說話的語言回答。

## 改成自己的樣子

跟 Omarchy 一樣，外觀就是幾個資料夾和小檔案，放在 Flaude 的資料夾（`~/.flaude`）裡，自己加就有：

- **一套配色就是一個資料夾**，裡面一個 `colors.toml`。內建 12 套；可以自己加，也可以在配色選單（Alt+T）
  複製一套來改。Omarchy 的配色資料夾直接放進來就能用。
- **桌布跟著配色走。** 每套配色有一張用它自己的顏色畫出來的桌布；把圖貼到或拖到空的工作區就多一張，
  Alt+P 換下一張。
- **上面那條列是一份清單**（`bar.json`）：可以換順序、拿掉，也可以用幾行程式加一個自己的項目。

格式和完整的例子在這一頁：[docs/themes.md](docs/themes.md)（英文）。

![空的工作區就是桌面：這套配色自己畫的桌布、時間、日期](assets/desktop.png)

## 給別的程式用的門

Flaude 留了一扇門給同一台電腦上的其他程式：一組小小的 HTTP API，帶資料夾裡的 token 才能用。
聊天機器人可以把你的對話帶到手機上，腳本可以到某個專案開工再等回覆，小工具可以顯示今天的結果板。
它能讀收件匣、一場對話、今天這一頁，能說一句話（可以附圖或文字檔）、開始和停下對話、回答 Claude 問的問題，
事情發生時也會主動通知。從門進來的程式能做的和你在頁面上能做的一樣，不會更多：該問的權限照樣會問。

說明在這一頁：[docs/door.md](docs/door.md)（英文），附一個不用安裝任何東西的 Node 範例：
[examples/door-client.js](examples/door-client.js)。

## 它怎麼運作

1. 一個只聽 `127.0.0.1` 的小 Node 伺服器，每場對話開一個 `claude` 程序（`claude -p`，進出都是 stream-json），
   把它的輸出用 server-sent events 送到網頁。
2. 做事的格子就是在你專案資料夾裡的那個程序，跟終端機裡一模一樣。聊天的格子開它的時候不帶你的設定、skill 和
   MCP 伺服器，在一個空資料夾裡，只給唯讀的工具。
3. 網頁是原生 JavaScript，沒有打包步驟。沒有任何 npm 依賴；KaTeX 和兩套字體放在 repo 裡。

## 需要什麼

- Node.js 20 以上
- Claude Code（`npm install -g @anthropic-ai/claude-code`），而且已經登入（`claude auth login`）
- 想要旁邊多兩欄的話：OpenAI 的 `codex` CLI、Google 的 Antigravity CLI `agy`，各自登入。沒裝就是乾淨的一欄。
- Windows、macOS、Linux。是在 Windows 上開發的，macOS 和 Linux 的路徑和程序處理有測試涵蓋；遇到問題請開 issue。

## 怎麼開

```
npx github:Jeffrey0117/flaude          # 在這個終端機裡跑，Ctrl+C 停掉
npx github:Jeffrey0117/flaude start    # 背景執行，輸出寫到 ~/.flaude/flaude.log
npx github:Jeffrey0117/flaude stop     # 停掉背景那一個
npx github:Jeffrey0117/flaude .        # 在這個資料夾開一格做事（Flaude 沒在跑就先在背景啟動）
```

或是 clone 下來：`git clone https://github.com/Jeffrey0117/flaude && cd flaude && npm start`。沒有要安裝的套件。

| 設定 | 預設 | 意思 |
|---|---|---|
| `FLAUDE_PORT` | 4497 | 埠號 |
| `FLAUDE_DATA_DIR` | `~/.flaude` | 桌面、每場對話、接力棒、log 放哪裡 |
| `FLAUDE_RELAY_AT` | 250000 | 行李（token）到多少就接力；`0` 是不接力 |
| `FLAUDE_LOOKUP_HOOKS` | 沒有 | 聊天格用的查詢 hook，可以不設，見下面 |

**查詢 hook（可以不設）。** 聊天格開的時候不帶你的 Claude Code hook。如果你有寫成 `UserPromptSubmit` hook、
會印出有用背景的腳本（專案現況、相關筆記），把它們列在 `FLAUDE_LOOKUP_HOOKS`（跟 `PATH` 一樣的分隔方式），
或寫在 `~/.flaude/lookup-hooks.json`（一個路徑的 JSON 陣列）。Flaude 會在每句聊天送出前跑它們，
把印出來的東西放在那句話前面。沒設就照你打的送。

## 問答

**要 API 金鑰嗎？** 不用，Flaude 完全不用它。它跑的是你已經登入的 `claude` 指令，額度跟你在終端機裡用是同一份。

**這是官方的嗎？** 不是。它是非官方的開源前端，跟 Anthropic 沒有關係。

**我的程式碼會被送到哪裡？** Flaude 自己只聽 `127.0.0.1`，自己不發任何網路請求。它替你開的是你自己的
Claude Code，會送出去的就是 Claude Code 本來會送的那些。有裝 `codex` 或 `agy` 的話，只有在你按 Alt+I 問它們的時候，
最近一問一答（加上輸入列裡的字）才會透過它們自己的 CLI 給它們。

**可以把這個埠開給別台機器嗎？** 不要。它開的 Claude 能在你的電腦上執行指令（權限模式是 `auto`），前面沒有登入。

**我的資料放在哪？** `~/.flaude`（哪幾格開著、每場對話的內容、看得懂的純文字接力棒）。Claude Code 自己的對話紀錄
照舊放在它原本的地方；你在終端機裡開的對話也會出現在 Flaude 的清單裡。還開在終端機裡的那幾場會顯示它現在在跑還是在等你，可以看、不能從這裡回：同一場對話不會兩邊同時跑。要在這裡接著聊就按 Alt+B 分一場出來。

**為什麼我的數字不是 7 千？** 聊天的第一句話只背 Claude Code 自己的系統提示。做事的對話背多少，看你的規則、skill 和 MCP 伺服器有多少。

## 一起改

歡迎開 issue 和 pull request。

```
npm test         # node --test，零依賴
npm run demo     # 一個接假 Claude 的 Flaude，在 http://127.0.0.1:4498：改畫面用，不花額度
npm run site     # 把官網建到 _site，開在 http://127.0.0.1:4496/flaude/
```

- `app.js` 匯出 `create(opts)`，不 listen、不讀環境變數；那是 `server.js` 的事。
- `lib/workspace.js` 所有對話和哪幾格開著 · `lib/conversation.js` 一場對話與排隊 · `lib/relay.js` 接力 ·
  `lib/handoff.js` 帶去做事 · `lib/rows.js` 讀 claude 的 stream-json · `lib/sessions.js`、`lib/projects.js` 既有的對話和專案。
- 網頁和測試共用的純邏輯放在 `public/*.js`（UMD：`md.js`、`layout.js`、`keys.js`、`spaces.js`…）。模型輸出一律先跳脫再套格式。
- 先寫測試、檔案保持小、不就地修改物件。設計筆記：`docs/design.md`。
- 官網在 `site/`：文字在 `site/text/zh.json` 和 `site/text/en.json`；上面那個能玩的示範，是真的 `public/` 前端，
  加上在網頁裡跑的 `lib/` 和一個假的 Claude。

## 授權

[MIT](LICENSE)。附帶的第三方檔案：KaTeX（MIT）、JetBrains Mono 與 IBM Plex Mono（SIL OFL 1.1），授權條款在 `public/vendor/`。
