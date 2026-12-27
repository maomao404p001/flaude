# Words Flaude uses

The words on the page that are Flaude's own. Each one also explains itself in one line when the mouse is on it
or it has the keyboard's focus.

- **聊天 (chat).** A light conversation. It can read files and look things up, but it changes nothing.
  It is cheap, and it is for thinking something through.
- **做事 (work).** A conversation inside a project folder, with your rules and tools, that can change files and run
  commands.
- **帶去做事 (Alt+G).** Takes a chat's conclusion into a project. Only a short hand-off goes across, not the whole talk,
  so the new tile starts light. In a work tile, Alt+G does the opposite: it opens a chat beside it to talk the
  direction over.
- **交給 (a card in an answer).** A job Claude found that belongs to another project, written so that it stands on its
  own. 在 webshop 開工 opens a tile there with exactly those words as its first sentence; afterwards the same button
  says how that goes (在做, 等你回答, 做完了, 停住了) and leads to it.
- **開新專案.** A new empty folder, named by you, with work started in it. It is made under the folder most of your
  projects are in, or under `~/projects` on a machine that has none yet.
- **回合 (turn).** You say one thing and Claude finishes once: that is one turn.
- **行李 (baggage).** The text Claude rereads every time you say something in this conversation. More of it means
  slower answers and more of your quota. When there is too much, the conversation hands itself over to a fresh one by
  itself (接力).
- **只帶 N 字.** How much a hand-off carried across: the brief, in characters, rather than the whole conversation.
- **自動 and the other permission words.** What Claude may do without asking. 自動: safe things it just does, risky ones
  it asks about. 每次問: it asks before every edit and command. 改檔不問: it edits without asking and asks before
  commands. 只規劃: it only reads and writes a plan for you to approve. Shift+Tab moves to the next one.
- **The bar's `0m · 0/0`.** How long you have been at it today, then results done out of those written down (Alt+J).
  It reads 今天 until there is something to count.
- **The two lines at the bar's right (訂閱額度).** The subscription's limits: the 5-hour window on top, the week below.
  Each fills as it is used; the small tick is how far the clock is through that window. A line ahead of its tick is
  spending faster than the window comes back. Hover for the figures and reset times; click for a small sheet, with the
  other models that are out of quota until when. Claude Code says them with each turn and keeps the last ones it
  fetched in its own `~/.claude.json`, which Flaude reads without spending anything.
- **The number before those lines (帳號).** Which of your accounts is in use, shown once there is more than one. The
  sheet behind the lines lists them: add one (Claude Code's own login opens in a window), use one now, take one away.
  When the one in use has spent its limit, the next that has not takes over: the sentence goes again, or a round cut
  off halfway goes on with 繼續, in the same conversation. When the limit is back, so is the account you chose. Each
  account keeps only its login to itself; conversations, skills and settings are shared (lib/accounts.js). When another
  account is logged in over one, the one before keeps a line in the list, to be signed in again. 健檢 are the
  exception: they run on the account you chose and wait for it, and never go on to the next.
- **巡航 (the switch over the list).** Tiles that stopped more than ten minutes ago are looked at once: one whose work is
  over closes, one that waits for your decision stays, under 等你 in the list. What closed today is under 巡航收掉的: 開回來 opens
  one again, 就做這個 says yes to what it still offered. 現在巡一次 looks at every stopped tile now. Not 巡邏, which orders 健檢.
- **等你 (the first tray of the list, and the bar's number).** Everything that waits for you, in one place: a question,
  a permission, work that is done and to be taken. Each has one press: 好 says yes, 收下 takes the work, 打開 is for what
  has to be read first (a choice, or something that cannot be undone, such as a push). 健檢 wait on their own page.
- **工作區 (workspace).** One screen of tiles. Alt+1 … 9 moves between them.
- **動作 (actions).** A change Claude made once by hand, kept as a small program with blanks (a colour, a
  name, a size) after Flaude replayed it and got the same change. It can be run again on any project with other
  values, by Claude, or by Flaude itself when a sentence typed into a work tile is plainly that action (no turn; a
  card in the thread, Ctrl+Z takes it back), without being thought out again. The page: [actions.md](actions.md) (中文).
- **裝 / 裝好的 (installed things, Alt+K).** Websites and programs you added to Flaude. A site opens as its own window
  beside Flaude. A program that takes text receives what you send it with Alt+S.
- **lean.** A conversation started with less of your setup loaded (fewer tools and rules), so each turn costs less.
  Chats are lean.
