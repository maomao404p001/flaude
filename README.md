<h1><picture><source media="(prefers-color-scheme: light)" srcset="assets/wordmark-light.svg"><img src="assets/wordmark-dark.svg" alt="Flaude" width="520"></picture></h1>

**Claude Code, out of the black window.** The same Claude, several conversations at once, and far less of your quota burned.

[繁體中文](README.zh-TW.md) · [Website and live demo](https://jeffrey0117.github.io/flaude/en/)

<picture>
  <source media="(prefers-color-scheme: light)" srcset="assets/hero-light.png">
  <img src="assets/hero-dark.png" alt="Flaude: three conversations tiled in a browser, with the theme menu open in the middle">
</picture>

```
npx github:Jeffrey0117/flaude
```

Then open <http://127.0.0.1:4497>. No API key: it drives the Claude Code that is already logged in on your machine.

> Flaude is an unofficial project. It is not affiliated with, endorsed by or sponsored by Anthropic.
> "Claude" and "Claude Code" are Anthropic's. Flaude does not provide Claude: you install Claude Code and
> log in with your own account, and Flaude puts the same `claude` command in a browser page.

## Thirty seconds of it

![The wordmark on an empty workspace, the welcome, a streamed answer, the theme menu passing over palettes, the inbox with a reply sent without opening the conversation, and taking a chat to work](assets/demo.gif)

Recorded from the demo that ships in this repository (`npm run demo`): canned conversations, no Claude involved.
The same demo runs live on [the website](https://jeffrey0117.github.io/flaude/en/).

## Eight reasons

The first time you open it, a "Welcome to Flaude" sheet says what it does for you; the **?** at the top right opens it again.

1. **Enter is the only key you need.** Keep talking while it answers. A sentence about the work in hand
   ("that one", "also", "change it to", a file it is editing) waits above the input line and goes when its turn comes,
   so the thread always reads question, answer. One about something else goes to a copy of the project, with what
   was said so far, and runs at the same time. Sorted the wrong way? One press moves it.
2. **It does not stop to wait for "go on".** Claude often ends a turn with "now on to X" and stops there. When an
   answer ends like that, Flaude says 繼續 for you after three seconds; the countdown sits above the input line, and
   × or Esc stops it. After ten in a row it waits for you. When it asks "shall I?", the answer has a 好，照做 button;
   several questions at once, and 都做 answers them all in one sentence. (It reads Chinese endings for now.)
   In a work tile that button says 好，交給它做完 and hands the work over whole (交辦): it goes on in a new tile beside, with the whole talk, and this one stays for
   you to talk in. Claude writes what it is for and
   what done means, works to the end by itself, picks where either way can be undone and writes it down for you to
   veto, and stops only before what cannot be undone. It ends with each point checked and shown; you press 收下.
   A bar above the line says what you spent and what it did: `你出手 2 次 · 它做了 1 小時 52 分`. A talk carried to a
   project with Alt+G is handed over the same way.
3. **Several at once.** One tile, one conversation. While this one runs, you move to the next and ask
   something else. An answer that lands while you are elsewhere stays marked unread until you mark it or reply; the bar says how many wait for you (`等你 3`), or, with none, how many answers are new (`2 封新回覆`).
4. **Chat costs a tenth.** A chat tile carries none of your rules, skills or MCP tools: about 7k tokens for
   the first message, versus 80k and up in a rule-heavy terminal session. Measured on the author's setup;
   yours will differ.
5. **One key from talk to work.** After a dozen turns of talk, Alt+G carries about four hundred characters of
   conclusion into your project. Not the whole conversation.
6. **Long conversations renew themselves.** When a conversation gets heavy, Flaude has Claude write a baton
   and carries on in a fresh one. Nothing breaks on screen; you see the number at the top drop.
7. **ChatGPT and Gemini, when you want a second view.** If you have the `codex` or `agy` CLI installed, Alt+I
   asks them what they think of what you are about to say, or of Claude's last answer; Alt+C carries what
   they said to Claude. Enter asks Claude only. Each on its own login, the other two read-only.
8. **Good enough to leave open all day.** Replies set like an article, pasted images, rendered math,
   12 palettes in light and dark, and the keyboard for everything.

| | |
|---|---|
| ![The list of every conversation](assets/list.png) | ![The first-run welcome](assets/welcome.png) |
| Alt+U: every conversation, answer one without opening it | The first minute: five things to try, ticked off as you do them |

## Chat vs work

```
┌─ chat ─────────────────┐            ┌─ work ──────────────────┐
│ no rules, no tools     │   Alt+G    │ your rules, hooks, MCP  │
│ reads files, searches  │ ─────────▶ │ edits files, runs cmds  │
│ ~7k a sentence         │  ~400 ch.  │ 80k+ a sentence         │
└────────────────────────┘            └─────────────────────────┘
```

Think in a chat tile. When you know what you want, Alt+G has the chat write its own handoff, you pick a
project, and a work tile opens there with the handoff as its first sentence. The chat stays where it was.

When work turns up a job that belongs to another project, Claude writes it as a card. One press opens a tile
there with the card's words as its first sentence, and the button then says how that is going.

## Run the day by outcomes

Alt+J opens today. Write what must get done, one line each: a result, a project to start, a decision to make. Hand each line to an AI with one key (Claude in a project or as a chat, or a read-only look-up by another model) and they work side by side with no tile opened. The sheet is the day at a glance: who has what, the first paragraph of the latest answer, what waits on you. You say when a line is done.

Time at work is counted from your input in the page and from turns in progress, and the day reads by hour blocks: hours against results. Past four hours it asks once whether the direction still holds. The record is one file a day in the data folder.

![The day sheet: five lines with their states, who has each, and the hour blocks at the foot](assets/today.png)

Also from a work tile, Alt+G goes the other way: the work conversation writes where it stands, a lean chat
opens beside it to talk the direction over cheaply, and Alt+G in that chat sends the conclusion back into
the same work conversation.

## Keys

Alt is the main key (a web page never receives Super). `?` shows this sheet in the app.

| Key | Does |
|---|---|
| Alt+Enter | a new chat tile |
| Alt+Shift+Enter | pick a project and open a work tile in its folder |
| Alt+G | take this chat's conclusion to work in a project; from a work tile, take where it stands to a chat beside it (and back) |
| Alt+Shift+G | 開新的: take this chat's conclusion to a new project folder, named as you type (the full path shown under it) |
| Tab (empty line) | take in the grey sentence: what Claude guesses you say next |
| Alt+Shift+J | what this conversation has not done yet, to tick: each ticked thing is done in a copy of the project and comes back to Alt+J, to take (Alt+A) or drop (Alt+R) |
| Alt+J | today: the outcomes to get done, handed out to the AIs, with time at work |
| Alt+H | time: how long you were there today, how long the AIs worked, turns and commits; D opens every day's record |
| Alt+R | update: when the bar says a new version is ready, switch to it now (what you typed stays) |
| Alt+Z | report a problem: say in one line what is off; your Claude writes it up, you read and edit it, then send it yourself on GitHub |
| Alt+U (or Ctrl+K) | the list: every conversation in trays (unread, at work, read, closed). First stands 等你: everything that waits for you, each with one press on its row (好, 收下 or 打開); then 交辦在跑, work handed over that runs by itself, called by what it is for; taken, its tile closes and it waits under 今天收下的 for the rest of the day. Sessions open in a terminal have a page of their own (Alt+T goes round the pages): Enter takes one over, Ctrl+K T all the quiet ones at once. The Flaude page is grouped by project (Ctrl+K G for the old trays); Ctrl+K C puts away what of the chosen row's project is done with (not what runs, asks, or holds work). The 專案健檢 page lists the projects worked on this month with four checks each — 1 資安 (security), 2 體驗快 (faster for the people using it, measured before and after), 3 結構 (refactoring with no change of behaviour), 4 升級 (dependencies one at a time, tests after each): type 全幹 and Enter for every check on every project (1 security, 2 speed, 3 structure, 4 upgrade, 5 README, 6 its page on the introduction site, 7 packaging, 8 marketing drafts, 9 tests that catch real breakage, 0 修理: what goes wrong for real there, from X1's errors and the tests, fixed with a test each; 全幹 and 全收 are buttons there too, and 巡邏 (on unless turned off) orders 修理 on every project listed once a day by itself; w 寫文章 turns what is worth telling in a project's recent commits into interactive articles on the technical blog (EverNote), which 全收 pushes online (the 文章牆 button shows every one as a card), g 使用說明 makes each project a guide for people rather than for developers or AI (docs/guide/, a page with real screenshots), and its button puts one on every project ahead of the queue; 狂燒 starts every check from then on with ultracode and the most effort, deeper and fewer on the same share; every report ends with a card in plain words — what changed, what anyone notices, what is yours to do by hand — that the 全收 screen shows as the project goes up, what is yours to do kept in red until you mark it done), or the numbers for some; each check is a bar that fills step by step, the page's total above, six at a time. The search finds every project, however long ago; Alt+P pins one to the list. They start on Fable (Opus once its share is spent), spread the finding over agents and codex/agy while one writes, and queue as work handed over, two at a time and one per project, none while the 5-hour window is past 90%; each, done, is looked over by a reviewer: another claude that saw none of the work reads its commits, runs the tests and changes nothing; passed, it waits on that page to be taken, committed, not pushed; not passed, what was found goes back to the check to fix and is looked over again (twice not passed, its bar turns red and it waits for you). Type 全收 and Enter (it stays on from then: each project goes up by itself as soon as its checks are done and passed, played out on a screen of its own where every commit sent comes up as a line and each project links to its changes on GitHub; Esc puts the screen away, M mutes it): every report done is taken and the projects are pushed, three at once, each with its own bar (a project with a check still at work, or not yet passed by the reviewer, is left for later). A check on Flaude itself works in a copy of it (a git worktree under the data folder, on a branch of its own) catches up with the branch Flaude runs from there, tests again, and comes home as a fast-forward only (never over uncommitted work), and may not edit the folder Flaude runs from, so the Flaude running never reads a file changed halfway; Flaude itself is never pushed by 全收. Type and Enter answers the chosen one without opening it; Enter alone opens it; Tab jumps to the next that waits for you or is unread; Alt+N starts one in the background; Alt+B forks; Alt+A marks read |
| Alt+← ↑ ↓ → | move to the tile in that direction |
| Alt+Shift+← ↑ ↓ → | swap with the tile in that direction |
| Alt+- / Alt+= | this tile narrower / wider (in the row layout, its column) |
| Alt+Shift+- / Alt+Shift+= | this tile shorter / taller |
| Alt+0 | this workspace's tiles back to even sizes |
| Alt + left-drag | move a tile; dropped on another, the two change places |
| Alt + right-drag | resize a tile from the edges nearest the pointer (the gaps between tiles drag too; double-click a gap to even it) |
| Alt+W | close the tile (the conversation stays in the list) |
| Alt+M | this tile full size, and back |
| Alt+1 … 9 | go to a workspace |
| Alt+Shift+1 … 9 | take this tile to that workspace |
| Alt+] / Alt+[ | next / previous workspace that holds something |
| Alt+L | this workspace's layout: tiling / left to right |
| Alt+Shift+R | name this workspace, typed in place on the bar |
| Alt+K | what is installed in Flaude: Enter or its number opens it beside Flaude |
| Alt+S | send the selection, else a block of the latest answer (several: choose with ↑↓; edited blocks as edited), else the whole answer, to an installed thing that takes text |
| Alt+Shift+S | 存檔: save the latest answer as a markdown file in the data folder's `docs/`; its name under the card opens it |
| Alt+X | 檔案: every project with its last Claude work, git state, size and heavy parts, free disk; Enter works there, Shift+Enter chats about it, Ctrl+Enter opens its README, Alt+C copies the path; read-only |
| Alt+V | what the focused tile's Claude carries: instructions, rules, memory, skills, MCP, hooks (also `/memory`) |
| Enter (in a work tile) | 動作: a sentence that is plainly a change made before and kept as a small program with blanks, with every blank said, is done by Flaude itself: no turn, no tokens, a card in the thread, Ctrl+Z on an empty line takes it back. Anything else goes to Claude as always; you never choose ([docs/actions.md](docs/actions.md), 中文) |
| Alt+End | to the latest, following it (End on an empty line too); scrolling up stops following |
| Ctrl+S | in a file tile: save it (a file opens in a tile from Alt+V, a file link or a diff's file name) |
| Ctrl+Shift+V | in a markdown file tile: rendered or source |
| Alt+D | columns to a screen when left to right: 1, 2, 3 |
| Alt+I | ask codex and agy for their view: of what is typed in the line, or of Claude's last answer |
| Alt+C | carry what they said to Claude with the next sentence (Enter with nothing typed sends just that) |
| Alt+O | fold / unfold the codex and agy columns |
| Alt+T | the theme menu: pass over a theme and the whole page shows it, Enter keeps it, Esc puts back what was there |
| Alt+P | next wallpaper of this theme (Shift: back to the one the theme draws) |
| Alt+Y | typeface and size |
| Enter / Shift+Enter | send (also while Claude is answering: it queues) / new line |
| Ctrl+Enter (in a work tile) | do this sentence in a copy of the project now, also while Claude is at work in the tile; as many as you think of. What is done is listed above the line: Ctrl+Enter on an empty line takes it, Ctrl+Shift+Enter puts it online (pushed, deployed the project's own way, checked) |
| ↑ in an empty line | bring back the last sentence |
| Ctrl+V | paste an image |
| select text, Alt+Q | ask about a passage: the selection becomes the quote, type your question under it (or click `問 AI` by the selection) |
| Esc | drop the quote; with none, stop Claude |

The interface is in Traditional Chinese for now. Claude answers in the language you write in.

## Make it yours

As in Omarchy, the look is folders and small files you can add to, in Flaude's data folder (`~/.flaude`):

- **A theme is a folder** with a `colors.toml`. Flaude comes with twelve; add your own, or copy one from
  the theme menu (Alt+T) and edit it. An Omarchy theme folder works as it is.
- **Wallpapers belong to a theme.** Each theme draws its own from its colours; paste or drop a picture
  onto an empty workspace to add one, Alt+P to step through them.
- **The bar is a list of items** in `bar.json`: reorder them, leave one out, or add one of your own with
  a few lines of script.

The format, with complete examples, is one page: [docs/themes.md](docs/themes.md).

![An empty workspace is a desktop: the wallpaper the theme draws, the time, the day](assets/desktop.png)

## What you can hook up

One page, [docs/hooking-up.md](docs/hooking-up.md), with the steps for each:

- **Your phone or another program**, through the door (a Telegram bot is about 60 lines; only your own chat id gets answers).
- **A service that takes text**: an answer you edited, sent with Alt+S to a webhook of yours.
- **A website as a window** beside Flaude, on Alt+K.
- **Another machine**: an ssh tunnel to the page.
- **Claude's own additions** (MCP servers, skills, CLAUDE.md) come from Claude Code itself; Alt+V shows them.

## Installed things

Outside things can be installed in Flaude, as Omarchy installs web apps: each gets a name, a key and a
quiet mark at the right of the bar. Alt+K lists them; Enter (or Alt+K and its number) opens one. A site
opens as a window of its own beside Flaude, in your own browser, so you are already logged in; pressing
the key again brings the same window forward. N in that sheet adds a site by its name and address, X
removes one. Flaude comes with the list empty.

A thing can also receive text: write it in `installed.json` in the data folder. Then an answer Claude
wrote, edited by you, can be sent there with Alt+S, after you have seen exactly what goes where. Only
your key press sends; nothing Claude writes can. A header may name a secret, which is read from
`installed-secrets.json` beside it and never shown to the page or written to any log:

```json
{
  "things": [
    { "name": "Notes", "mark": "N", "open": "https://notes.example/" },
    {
      "name": "Poster", "mark": "P",
      "send": { "url": "https://poster.example/api/posts", "headers": { "Authorization": "Bearer {secret:POSTER_KEY}" },
                "body": { "text": "{text}", "account": "{option:account}", "when": "{option:when}" }, "answer": "slot" },
      "options": [
        { "key": "account", "label": "Account", "from": { "url": "https://poster.example/api/accounts",
          "headers": { "Authorization": "Bearer {secret:POSTER_KEY}" }, "list": "accounts", "label": "name", "value": "id" } },
        { "key": "when", "label": "When", "choices": [ { "label": "Next free slot", "value": "next" }, { "label": "Now", "value": "now" } ] }
      ],
      "status": { "url": "https://poster.example/api/queue", "headers": { "Authorization": "Bearer {secret:POSTER_KEY}" },
                  "path": "queued", "say": "{value} queued" }
    }
  ]
}
```

and `installed-secrets.json`: `{ "POSTER_KEY": "..." }`. Every field is described in
[docs/design.md](docs/design.md#installed-things-2026-12-14).

## From another program

Flaude has a door for other programs on the same machine: a small HTTP API with a token from the data
folder. A chat bot can bring your conversations to your phone, a script can start work in a project and
wait for the answer, a widget can show today's board. It reads the inbox, a conversation and the day,
says a sentence (with pictures or text files), starts and stops conversations, answers what Claude asks,
and sends events as things happen. A program at the door can do what you can do at the page and no more:
permissions are still asked.

The description is one page, [docs/door.md](docs/door.md), with a working client in plain Node:
[examples/door-client.js](examples/door-client.js).

## How it works

1. A small Node server on `127.0.0.1` starts one `claude` process per conversation
   (`claude -p` with stream-json in and out) and relays its rows to the page over server-sent events.
2. A work tile is that process in your project folder, exactly as in the terminal. A chat tile starts it
   without your settings, skills and MCP servers, in an empty folder, with read-only tools.
3. The page is plain JavaScript with no build step. Zero npm dependencies; KaTeX and two fonts are vendored.

## Requirements

- Node.js 20 or newer
- Claude Code (`npm install -g @anthropic-ai/claude-code`), logged in (`claude auth login`)
- Optional, for the extra columns: OpenAI's `codex` CLI and Google's Antigravity CLI `agy`, each logged in.
  Without them there is simply one column.
- Windows, macOS or Linux. Developed on Windows; path and process handling for macOS and Linux are covered by
  tests. Please open an issue if something breaks.

## Running it

```
npx github:Jeffrey0117/flaude          # in this terminal; Ctrl+C stops it
npx github:Jeffrey0117/flaude start    # in the background; output goes to ~/.flaude/flaude.log
npx github:Jeffrey0117/flaude stop     # stops the one started in the background
npx github:Jeffrey0117/flaude .        # a tile to work in this folder (starts Flaude in the background if needed)
npx github:Jeffrey0117/flaude open     # Flaude in its own window (starts it in the background if needed)
```

Or clone it: `git clone https://github.com/Jeffrey0117/flaude && cd flaude && npm start`. There is nothing to install.

**As a desktop app.** In Chrome or Edge, the address bar offers to install Flaude (the "Install" button at
its right end). It then opens in a window of its own, with a taskbar icon and no address bar. There the page
gets every key first: a tab never sees Ctrl+W, Ctrl+N, Ctrl+T, Ctrl+Tab or Ctrl+9, which the browser takes for
its tabs. `flaude open` opens the installed app. If it is not installed, it opens Chrome or Edge as an app
window (`--app=`).

**Desktop notices.** Alt+Shift+N turns them on. The first time, the browser asks whether Flaude may show
notices; nothing asks on its own. While Flaude's window is not the one in use, a tile that finishes, or one
that is waiting on your answer, shows a notice, and clicking it brings that tile up. Press Alt+Shift+N again
to turn them off. On Windows, the browser's notices must also be allowed in Settings → System →
Notifications.

| Setting | Default | Meaning |
|---|---|---|
| `FLAUDE_PORT` | 4497 | the port |
| `FLAUDE_DATA_DIR` | `~/.flaude` | where the workspace, conversations, batons and the log are kept; any other folder makes a test copy that cannot see sessions outside Flaude |
| `FLAUDE_REAL_SESSIONS` | off | `1` lets a test copy list and take over sessions outside Flaude again |
| `FLAUDE_TRANSCRIPTS_DIR` | none | for a test copy: the Claude Code transcripts its time record reads (the main copy reads Claude Code's own) |
| `FLAUDE_RELAY_AT` | 250000 | baggage (tokens) at which a conversation is relayed; `0` turns it off |
| `FLAUDE_LOOKUP_HOOKS` | none | optional lookup hooks for chat tiles, see below |

**Lookup hooks (optional).** A chat tile starts without your Claude Code hooks. If you have scripts written as
`UserPromptSubmit` hooks that print useful context (a project's status, relevant notes), list them in
`FLAUDE_LOOKUP_HOOKS` (separated like `PATH`) or in `~/.flaude/lookup-hooks.json` (a JSON array of paths).
Flaude runs them before each chat sentence and puts what they print in front of it. With none, the sentence
goes as typed.

## FAQ

**Do I need an API key?** No. Flaude never uses one. It runs your logged-in `claude` command, on the same
quota you use in the terminal.

**Is this official?** No. It is an unofficial open-source front-end and is not affiliated with Anthropic.

**Does it send my code anywhere?** Flaude itself listens on `127.0.0.1` only and makes no network requests of its own. It
starts your own Claude Code, so what leaves your machine is what Claude Code itself sends. If `codex` or `agy`
is installed, they are given the last exchange (and what is typed in the line) through their own CLIs, only
when you ask them with Alt+I.

**Can I expose the port to other machines?** Do not. The Claude it starts can run commands on your machine,
in `auto` permission mode, and there is no login in front of it.

**Where is my data?** In `~/.flaude` (which tiles are open, each conversation's items, batons as plain
text). Claude Code keeps its own transcripts where it always does; conversations started in the terminal show
up in Flaude's list too. One that is still running there is shown with its live state (at work / waiting) and
can be read but not answered from Flaude: one conversation never runs in two places. Fork it (Alt+B) to carry on here.

**Found a problem, or want something?** Both are welcome. Press Alt+Z (or 回報這個 beside a red notice), say it in
one line, and your own Claude writes it up with the facts Flaude knows (version, system, the last error). You see all
of it first; Flaude opens GitHub's new-issue page and you press submit there. Flaude never sends it by itself.

**Why is my number not 7k?** The first chat message carries Claude Code's own system prompt and little else.
What a work conversation carries depends on your rules, skills and MCP servers.

## Contributing

Issues and pull requests are welcome.

```
npm test         # node --test, at most six files at once, then slow/selfupdate.js alone; fails if a test leaves a temp folder (dev/runtests.js)
npm run demo     # a Flaude with a canned Claude on http://127.0.0.1:4498: for working on the page without spending quota
npm run site     # builds the website into _site and serves it on http://127.0.0.1:4496/flaude/
```

- `app.js` exports `create(opts)` and never listens or reads the environment; `server.js` does that.
- `lib/workspace.js` every conversation and which tiles are open · `lib/conversation.js` one conversation and
  its queue · `lib/relay.js` the relay · `lib/handoff.js` taking a chat to work · `lib/rows.js` reading
  claude's stream-json · `lib/sessions.js`, `lib/projects.js` existing conversations and projects.
- Pure logic shared by the page and the tests lives in `public/*.js` as UMD files (`md.js`, `layout.js`,
  `keys.js`, `spaces.js`, ...). Model output is always escaped before it is formatted.
- Tests come first, files stay small, nothing is mutated in place. Design notes: `docs/design.md`.
- The website is `site/`: its text is in `site/text/zh.json` and `site/text/en.json`, and its live demo is the
  real `public/` front-end with `lib/` running in the page behind a canned Claude.

## Licence

[MIT](LICENSE). Vendored: KaTeX (MIT), JetBrains Mono and IBM Plex Mono (SIL OFL 1.1); their licences are in
`public/vendor/`.
