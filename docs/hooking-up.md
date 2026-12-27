# Hooking things up (接別的東西)

You have Flaude running. This page lists what it can be connected to, each in a few steps, with the file that
already does it or describes it. It shows the way; it does not build every bridge for you.

## From a phone or another program: the door

**What it is for.** A program on the same machine can read your conversations, say things in them, start
new ones and answer what Claude asks: a chat bot on your phone, a script, a widget.

1. Start Flaude once. It writes a token to `door.token` in its data folder (`~/.flaude` unless
   `FLAUDE_DATA_DIR` says otherwise).
2. Every request sends it: `Authorization: Bearer <token>`, to `http://127.0.0.1:4497/door/v1/…`.
3. Try it: `node examples/door-client.js inbox`, then `node examples/door-client.js start "hello"`.

Everything the door offers is in [door.md](door.md); [examples/door-client.js](../examples/door-client.js)
is a working client in plain Node.

**A Telegram bot in about 60 lines.** The shape is a loop: ask Telegram for new messages (long polling with
`getUpdates`, so no public address is needed), send the text to the door, wait for the turn to finish, send
the answer back.

**The one rule that matters: answer only your own chat id.** Anyone can find a bot and write to it, and this
bot is remote control of your machine. Check the chat id of every message against yours, and drop everything
else without a word.

A sketch of the loop, not a finished program (no retries, no splitting of long answers, no questions answered):

```js
// Sketch only. TOKEN is your bot's token from BotFather (keep it in an env var); MINE is your own chat id.
const { createDoorClient } = require('./door-client');
const door = createDoorClient();
const tg = (method, body) => fetch(`https://api.telegram.org/bot${process.env.TOKEN}/${method}`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
}).then((res) => res.json());

let offset = 0;
let conv = '';
door.events(({ type, data }) => {
  if (type === 'turn' && data.conv === conv) tg('sendMessage', { chat_id: process.env.MINE, text: data.answer.slice(0, 4096) });
});
(async () => {
  for (;;) {
    const { result = [] } = await tg('getUpdates', { offset, timeout: 50 });
    for (const update of result) {
      offset = update.update_id + 1;
      const msg = update.message;
      if (!msg || String(msg.chat.id) !== process.env.MINE || !msg.text) continue; // only you
      const sent = conv ? await door.say({ conv, text: msg.text }) : await door.start({ text: msg.text });
      conv = sent.conv;
    }
  }
})();
```

A real one would add `/list` and `/to` to pick a conversation (`GET inbox`), `/stop` (`POST stop`), buttons
for permission questions (the `waiting` event and `POST answer`), and long answers split at Telegram's 4096.

**What we do not do for you:** there is no bot in the box. You make it with BotFather, keep its token, and run
the loop yourself.

## Sending answers somewhere: installed things

**What it is for.** An answer Claude wrote, edited by you, sent to a service of yours with Alt+S: a notes
app, a team chat's webhook, a posting queue.

1. Put an entry in `installed.json` in the data folder. The least one needs a name and where to send:

   ```json
   { "things": [
     { "name": "Hook", "send": { "url": "https://hooks.example/in", "body": { "text": "{text}" },
       "headers": { "Authorization": "Bearer {secret:HOOK_KEY}" } } }
   ] }
   ```

2. Put the secret by name in `installed-secrets.json` beside it: `{ "HOOK_KEY": "..." }`. It is never shown
   to the page or written to a log.
3. Alt+K lists what is installed. In a tile, Alt+S on an answer (or a block of it) shows exactly what goes
   where; Enter sends.

The fields (choices fetched from the service, a status line, what the answer means) are in the README under
"Installed things" and in [design.md](design.md#installed-things-2026-12-14).

**What we do not do for you:** no ready-made entries for particular services. You write the URL and the body
your service expects. Only your key press sends; nothing Claude writes can.

## A website as a window

**What it is for.** A site you keep open while you work (a dashboard, docs, your own app) on a key, in a
window beside Flaude, in your own browser so you are already logged in.

1. Alt+K, then N: a name and an address. Or in `installed.json`: `{ "name": "Docs", "mark": "D", "open": "https://docs.example/" }`.
2. Alt+K and its number opens it; the same key again brings that window forward.

**What we do not do for you:** the site is not inside Flaude and Claude cannot see it. To have Claude read a
page your project serves on this machine, ask it to look (its Look tool).

## Changing a site you visit: LocalMonkey

**What it is for.** "Take the ads off this forum", "add a copy button to every code block on that docs site": one
sentence, and Claude writes a userscript for the site, runs it there, and looks at the result.

1. Run [LocalMonkey](https://github.com/Jeffrey0117/LocalMonkey), a userscript proxy on this machine (by default
   the sites on `http://127.0.0.1:30600`, its admin on 30601). Its admin token is in its `data/admin-token.txt`.
   Open its admin in a different browser profile from the one you view proxied sites in, so a site there cannot
   reach your admin login.
2. Give Flaude the token as a secret: in `installed-secrets.json`, `"LOCALMONKEY_TOKEN": "<token>"`; in
   `installed.json`, `"localmonkey": { "token": "{secret:LOCALMONKEY_TOKEN}" }`. On other ports, add
   `"proxy": "http://127.0.0.1:<port>"` and `"admin": "http://127.0.0.1:<port>"`.
3. In a work tile, say what you want changed on which page. Claude's Site tool gives the script to LocalMonkey,
   saves it as `tampermonkey-<name>/<name>.user.js` in your projects folder, opens the site with the script in a
   tile beside, and checks it with Look. Change the file yourself and LocalMonkey gets it, and the tile reloads.

A script can hand text back (`parent.postMessage({ flaude: "take", text }, "*")`): it shows in the site tile, and
you choose to take it into the conversation or save it to `docs/`. Your own sites go in `sites.json`
(`{ "sites": [{ "host": "...", "folder": "...", "dev": "http://localhost:3000/" }] }`): for those Claude is told to
change the project's source instead.

**What we do not do for you:** Flaude does not install or start LocalMonkey, and changes nothing in it but the
scripts it wrote. Sites behind a login mostly do not work through the proxy, and no cookies or passwords are
carried: for those, install the script in Tampermonkey from LocalMonkey (its delivery mode, your own step there).

## From another machine

**What it is for.** Flaude on a desk machine, used from a laptop.

Flaude listens on this machine only (`127.0.0.1`). From the other machine, open an ssh tunnel and use the
page as if it were local:

```
ssh -N -L 4497:127.0.0.1:4497 user@host
```

then open <http://127.0.0.1:4497> on the laptop. The door works through the same tunnel.

**What we do not do for you:** no listening on the network, no accounts, no sharing a link. The machine needs
an ssh server you can log in to.

## From your phone, anywhere (用手機)

**What it is for.** Reading your conversations and answering Claude from your phone while you are away from
the desk. The same steps, in Traditional Chinese and plain words, with the list of what has not yet been tried
on a real phone: [phone.md](phone.md).

**What turning it on means, in plain words: a paired phone can make Claude run things on this computer.**
Whoever holds that phone, unlocked, can. It is off until you turn it on, and it stays off unless you do.

What a paired phone can do: read the list and the conversations, say something in a conversation that is
already there, open a work tile in one of your projects, answer the question on screen once (allow or deny,
never "always"), stop a turn (Esc), and read files. What it cannot: run a `!` command, save a file, make a
folder, change a tile's permission mode, see installed sites or secrets, change settings, update Flaude, or
take over a session from a terminal. Flaude's own secret files are never shown, on the desk or the phone.

1. Give Flaude a private https address with a tunnel on this machine, pointed at a second port of your
   choosing (4510 here). The simplest is **Tailscale** (only your own devices can reach the address at all):
   install it on the computer and the phone, then

   ```
   tailscale serve --bg 4510
   ```

   It prints an address like `https://desk.your-tailnet.ts.net`. Or **cloudflared** with a named tunnel on a
   domain of yours (`cloudflared tunnel run --url http://127.0.0.1:4510 <name>`); a quick tunnel's address
   changes every time, and each new address means pairing again.
2. Write `remote.json` in Flaude's data folder (`~/.flaude`) with that address and port, then start Flaude again:

   ```
   { "origin": "https://desk.your-tailnet.ts.net", "port": 4510 }
   ```

   Flaude says `手機：https://…` when it starts. Without the file there is no second port and nothing new
   listening; delete the file to turn it off again.

   **Checked (2026-12-21, Windows):** `tailscale serve` passes the address's own name on to Flaude. A tunnel
   that put `127.0.0.1:4510` in its place would be refused, since Flaude answers only requests made to the name in `remote.json`. To check,
   with Flaude running, on any machine of your tailnet:

   ```
   curl -s https://desk.your-tailnet.ts.net/api/state
   ```

   `這支手機還沒配對` means the name gets through and all is well. `這個位址跟設定的不一樣：A / B` means the
   tunnel sent A where B was expected. The phone shows the same words.
3. Press **Alt+Shift+M** on the desk, then Enter: a QR code. Scan it with the phone's camera within two
   minutes; the code works once. Give the phone a name and press 配對.

While any phone is paired, a small phone outline stays on the bar. Alt+Shift+M lists the phones, with when
each was last used and from where; X signs one out, Shift+X all of them, and whatever a signed-out phone has
open ends at once. Sentences said from the phone carry a faint 從手機 over them in the tile.

On the phone Flaude is a page of its own, made for one hand: the list first, one conversation at a time, a
tab bar at the bottom. To have it on the home screen like an app: on an iPhone, Share, then Add to Home
Screen; on Android, the browser's menu, then Install app.

**Notices.** In 更多 on the phone, 打開通知 lets the phone show a notice when a conversation is waiting for
your answer or has finished. On an iPhone this works only from the home screen icon, not from a Safari tab.
The notice goes through the phone's own push service (Apple's or Google's) as an empty knock: no words of the
conversation go there. Woken, the phone asks this Flaude, through your tunnel, what happened, and shows that.
Tap it to open that conversation. 關掉通知 stops it; signing the phone out on the desk stops it too.

The desk's own port (4497) refuses anything that came through a tunnel or a proxy (any `CF-Connecting-IP`,
`CF-Ray`, `X-Forwarded-For`, `Forwarded` or `Tailscale-User-Login` header), so a tunnel pointed at the wrong
port opens nothing. `ssh -L` still works: it adds no header.

## Claude's own additions

**What it is for.** MCP servers, skills, `CLAUDE.md` rules, hooks and memory: what makes your Claude yours.

Flaude drives the Claude Code that is already installed and logged in, so whatever you set up for Claude Code
is there in a work tile: add an MCP server or a skill the way Claude Code's own documentation says. Alt+V shows
what the focused tile's Claude carries. A chat tile starts light, without your rules and tools; that is the
point of a chat.

**What we do not do for you:** Flaude adds nothing here and has no settings of its own for it. If Claude Code
does not see something, Flaude will not either.
