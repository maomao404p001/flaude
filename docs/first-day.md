# A first day with Flaude

Someone clones Flaude onto a machine where Claude Code has never been used. This page is what they ran into.

## How the walk was done

- **The machine.** A scratch home folder with no `.claude` folder, no transcripts, nothing installed and no Flaude data
  folder. PATH held only node, npm, git and Windows itself. Codex and agy were not installed.
- **Three starts:**
  - with a stand-in `claude` that answers like a logged-in one;
  - with no `claude` on PATH;
  - with a stand-in whose `claude auth status` says `{"loggedIn": false}`. The real CLI's logged-out answer was not
    captured. That shape is the one `lib/claude.js` reads, but it was not seen on a real logged-out machine.
- **The command.** README's own: `npx github:Jeffrey0117/flaude`, with a cold npm cache. It fetched the published repo,
  which matched this branch, and served the page in under a minute. The walk afterwards ran the same code from this branch.
- **The input.** A headless browser driven by real key presses and mouse events, at 1366×768 and at 1920×1080.
- **The screenshots** are `firstday-NN-*.png`, kept with the other screenshots (not in the repo).
- **What test/firstday.test.js covers.** It starts the real server.js on such a machine and checks the server's side of
  the same path: a chat, its answer, the first project folder made, and work in it.

Severity:
- **blocked**: he cannot go on.
- **confused**: he can go on, but does not know what happened or what to do.
- **ugly**: it works but looks wrong.
- **fine**: nothing to change.

Cure, in order of preference:
- (a) remove the cause;
- (b) one line of words at the place and moment;
- (c) a line in README.

**Empty** marks a stumble that only happens on a machine with no projects yet.

## Stumbles

1. **Alt+G picks the home folder by default.** confused, **empty**. `firstday-04-altg-empty.png`.
   - On a machine with no projects, the picker opens with 家目錄 selected.
   - Enter starts Claude at work in the whole home folder. 開新專案, the thing he wants, is one row up.
   - Cure (a): when there is no project, select 開新專案.
2. **Alt+Shift+Enter has no 開新專案.** confused, **empty**. `firstday-38-empty-alt-shift-enter.png`.
   - The welcome list says "到一個專案裡動手做事 Alt+Shift+Enter". On an empty machine its picker has one row: the home folder.
   - Cure (a): the same 開新專案 row Alt+G has (a new folder, no chat to carry).
3. **A tile closed with Alt+W is gone from Alt+U too.** confused. `firstday-24-closed-by-accident.png`,
   `firstday-26-alt-u-closed-one.png`.
   - Alt+W closes without a word. Alt+U lists only open conversations.
   - The closed one comes back only with H, which is named only in the Ctrl+K key list. Ctrl+Z does nothing.
   - Cure (b): when some are hidden, the list's bottom line says "已關閉 1 · H 顯示".
4. **The welcome list disappears after the first sentence.** confused. `firstday-01-first-sight.png` → `firstday-02-first-answer-streaming.png`.
   - The list says "都做過就不再出現", but it goes away as soon as the tile has a sentence in it, with five of six items not done.
   - Those are the keys he needs next: a second tile, the list, going to work.
   - Cure (a): an empty tile (Alt+Enter) shows the list again until every item is ticked, as it promises.
5. **A folder that does not exist is offered, then dropped.** confused. `firstday-30-path-not-there.png`,
   `firstday-31-path-not-there-enter.png`.
   - Typing `C:\no\such\folder` gives the row "在這個資料夾做事".
   - Enter closes the sheet, loses what he typed, and puts a small red 找不到這個資料夾 at the far right of the bottom bar.
   - Cure (b): the row says 沒有這個資料夾 while he types, and Enter leaves the sheet open.
6. **Alt+X said 正在列專案… forever.** confused, **empty**. `firstday-15-alt-x-still-listing.png`.
   - With no projects, the sheet's title said 還沒有專案 while its body said 正在列專案…, and it never changed.
   - **Fixed in this commit.** Once the server has answered, the sheet says
     "這台電腦還沒有專案。在聊天裡按 Alt+G，選「開新專案」，就有第一個。" and the title stops saying 還沒有專案 while it is still listing.
7. **A stopped server is said in a small line that does not say how to start it.** confused.
   `firstday-20-server-stopped.png`, `firstday-21-typing-while-stopped.png`.
   - Within seconds a short red line far right says 連不到 Flaude，它可能被關掉了, cutting the key hints. (The first
     version of this page said it appeared only on Enter; the screenshot taken before Enter shows it already there.)
   - Closing the terminal window that `npx` runs in is the usual way this happens.
   - Getting back works well: once the server is up, the page reconnects by itself and the kept sentence sends
     (`firstday-23-sent-after-back.png`).
   - Cure (b): the line adds "在終端機再跑一次 npx github:Jeffrey0117/flaude".
8. **The terminal gives only the address.** confused. No screenshot; the whole output is
   `flaude: http://127.0.0.1:4497 (pid N)`.
   - No browser opens. Nothing says the window must stay open, or that Ctrl+C stops it.
   - Cure (b): one more line printed: "用瀏覽器打開這個網址；這個視窗關掉 Flaude 就停了（Ctrl+C 停）".
9. **Words he has not met.** confused. `firstday-07-at-work.png`, `firstday-12-alt-u-list.png`.
   - 行李 10 and 只帶 1541 字過來, in the hand-off line and the list.
   - 1 回合 and a bare gauge in every header.
   - 0m · 0/0 in the top bar.
   - 自動 in the work tile's header (the permission mode).
   - None of these is explained anywhere he looks.
   - Cure (b): hovering a header word shows one line, e.g. "行李：這場對話帶著的字，越多越慢越貴". Plus (c): a short glossary in README.
10. **The key list (Alt+/) opens with the 今天 power keys.** confused. `firstday-11-alt-slash-keys.png`.
    - Its first column is Alt+J's planning keys. Enter, Esc and Alt+Enter come later.
    - Cure (a): 說話 and the tile keys first, 今天 after.
11. **Red notices stay in the bottom bar.** ugly. `firstday-08-alt-i-others.png`, `firstday-14-after-escs.png`, `firstday-34-wheel-on-bar.png`.
    - 這台電腦沒有裝 codex 或 agy… and 找不到這個資料夾 stay after the sheet is closed.
    - At 1366 wide the first one pushes the key hints off (Alt+M 放…).
    - The missing-models line is information, not an error, yet it is red.
    - Cure (a): notices fade after a few seconds; a not-installed line is not red.
12. **The welcome asks him to try codex and agy, which he does not have.** ugly, mostly **empty**. `firstday-01-first-sight.png`.
    - "問旁邊的 codex、agy 怎麼看（有裝才有）" can never be ticked here, so the list can never be all done.
    - Cure (a): leave the item out when neither is installed.
13. **The chat and its work tile have the same name in Alt+U.** ugly. `firstday-12-alt-u-list.png`.
    - Both rows read "我想做一個寫小說的工具，novel", with the same 我 badge.
    - Cure (a): the work tile is named by its project (novel-tool) in the list, as its header already is.
14. **"↓ 還在寫" floats over an empty tile.** ugly. `firstday-18-endless-turn.png`.
    - While Claude thinks and nothing has been written, the jump-down button shows with nothing below to jump to.
    - Cure (a): show it only when there is text below the view.
15. **No claude: the page says how to install, not that a login follows.** confused, **empty**.
    `firstday-36-no-claude-first-sight-large.png`, `firstday-37-no-claude-first-sentence.png`.
    - The page reads "在終端機執行 npm install -g @anthropic-ai/claude-code，裝好後重新整理這一頁". After that he meets the logged-out page.
    - That page itself is clear (`firstday-39-logged-out.png`). The sentence he typed is kept in both cases.
    - Cure (b): "…裝好後執行一次 claude 登入，再重新整理這一頁".
16. **No place says where to report a problem.** confused.
    - Neither Alt+/ nor README names the issues page (it is only in package.json).
    - Cure (b): the last line of Alt+/ gives the issues address. Plus (c): a README line.
17. **The first project's place is hidden by the shortened path.** fine-to-ugly, **empty**. `firstday-05-newproject-empty.png`.
    - 開新專案 shows `C:\…\projects\novel-tool`. On an empty machine `projects` is a new folder in his home, and the … hides that.
    - Cure (b): when the parent does not exist yet, show it whole.

## What was fine

- **The README command.** It worked on a cold machine, and the page answered right away (`flaude status` answered too:
  "nothing at work, pages: 0 open").
- **First sight.** The eye lands on the wordmark and the six-line list (`firstday-01-first-sight.png`).
  - Typing goes straight into the bottom line; nothing needs a click.
  - The Alt keys are written next to each item.
- **First answer.** It began well under a second after Enter with the stand-in (with real Claude, add its own time).
- **Chat to project.**
  - Alt+G, ↑, Enter: 開新專案 suggested `novel-tool` from the answer.
  - Enter made the folder and put the work tile beside the chat with the hand-off in it.
  - About ten seconds of keys from the first answer (`firstday-07-at-work.png`).
- **Reloading mid-answer (F5).** The answer kept streaming after the reload (`firstday-16-f5-mid-turn.png`, `firstday-17-f5-after.png`).
- **A turn that never ends.** It shows "Claude 正在想 30 秒 · Esc 停", and Esc stops it with 已停下 (`firstday-19-endless-stopped.png`).
- **Esc closes every sheet:** Alt+I, K, X, /, U, J, T.
- **Alt+K with nothing installed** says what it is and how to add one (`firstday-09-alt-k-nothing.png`).
- **The back button** leaves to the previous page, as any site does.
- **Themes (Alt+T)** lists every palette with its colours, light or dark, and how to add his own (`firstday-32-alt-t-themes.png`).

## Not walked

These need a visible browser window or a real Claude, which this walk did not use:
- Ctrl+T;
- resizing the window by hand;
- install as an app;
- notifications;
- the Html and Look eyes;
- file tiles;
- moving and resizing tiles with the mouse;
- the wallpaper picker.

The right click and the mouse wheel over the top bar were tried with the wrong form of mouse event and did nothing
at all, so they count as not walked either.

## Cured

All but one of the stumbles above were cured in the commit after this page:
- 1, 2, 17: 開新專案 is the first row in both pickers and is chosen when there is no project; the parent is shown from `~`.
- 3: the list's foot says `已關閉 N · Ctrl+K H 顯示`.
- 4, 12: an empty new tile shows the welcome until its items are done, without the other models where there are none.
- 5: a typed folder's row says 沒有這個資料夾, and Enter leaves the sheet as it is.
- 6: fixed with the walk.
- 7, 8: the page says the server is gone with the line that starts it, until it is back. The terminal says the window
  keeps Flaude running, and the first run opens the browser (`--no-open` to prevent).
- 9: the words explain themselves on hover and focus. [glossary.md](glossary.md) has them all.
- 10, 16: the key sheet starts with talking and tiles and ends with where to report a problem.
- 11: notices stand over the foot's end and go after a few seconds or at the next key.
- 14: no pill while Claude has written nothing yet.
- 15: the no-claude line gives both commands, install and log in.

Not cured, on purpose for now: 13, the chat and its work tile with the same name in the list.
