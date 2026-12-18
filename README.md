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

## Six reasons

1. **Several at once.** One tile, one conversation. While this one runs, you move to the next and ask
   something else. An answer that lands while you are elsewhere stays marked unread until you mark it or reply; the bar counts them (`2 封新回覆 · 1 個在跑`).
2. **Chat costs a tenth.** A chat tile carries none of your rules, skills or MCP tools: about 7k tokens for
   the first message, versus 80k and up in a rule-heavy terminal session. Measured on the author's setup;
   yours will differ.
3. **One key from talk to work.** After a dozen turns of talk, Alt+G carries about four hundred characters of
   conclusion into your project. Not the whole conversation.
4. **Long conversations renew themselves.** When a conversation gets heavy, Flaude has Claude write a baton
   and carries on in a fresh one. Nothing breaks on screen; you see the number at the top drop.
5. **ChatGPT and Gemini, when you want a second view.** If you have the `codex` or `agy` CLI installed, Alt+I
   asks them what they think of what you are about to say, or of Claude's last answer; Alt+C carries what
   they said to Claude. Enter asks Claude only. Each on its own login, the other two read-only.
6. **Good enough to leave open all day.** Replies set like an article, pasted images, rendered math,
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
| Alt+U (or Ctrl+K) | the list: every conversation in trays (unread, at work, read, closed). Type and Enter answers the chosen one without opening it; Enter alone opens it; Tab jumps to the next unread; Alt+N starts one in the background; Alt+B forks; Alt+A marks read |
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
