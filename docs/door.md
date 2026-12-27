# The door: Flaude from another program

Flaude's page is one way in. The door is the other: a small HTTP API on the same address, for a
program on the same machine. A chat bot can put your conversations on your phone, a script can start
work in a project and wait for the answer, a widget can show today's board.

It is version 1, under `/door/v1/`. A later version would live beside it under its own number.

A working client in plain Node, with nothing to install, is [`examples/door-client.js`](../examples/door-client.js).
Copy it, or run it to look around:

```
node examples/door-client.js inbox
node examples/door-client.js start "what is a closure, in two lines"
node examples/door-client.js events
```

## Who may use it

- Requests are taken from this machine only (`127.0.0.1`), as the page's are.
- Every request carries the door's token: `Authorization: Bearer <token>`.
- The token is the one line in `door.token` in Flaude's data folder (`~/.flaude` unless `FLAUDE_DATA_DIR`
  says otherwise). Flaude makes it the first time it starts and keeps it from then on. Delete the file
  and start Flaude again for a new one.
- The token is never taken from an address (`?token=` is refused) and Flaude never writes it to a log.
  Keep it out of yours.

A program that holds the token can do what you can do at the page: read what was said, say things, and
answer what Claude asks. It cannot do more. A conversation keeps its permission mode; a tool that would
have asked you still asks, and the question comes to the program as a `waiting` event to answer or
pass on to you.

Without the token the answer is `401`; from a browser page of another site, `403`. What the door refuses
is a JSON body `{"error": "..."}` in plain words, with `400` for something malformed, `404` for a
conversation, line or project that is not there, `409` for something that cannot be done just now.

## Reading

| | |
|---|---|
| `GET hello` | `{door: 1, flaude: "0.3.0", started: 1765612345678, ready: true}`. `ready` is false while Claude Code is missing or logged out. |
| `GET inbox` | `{unread, busy, rows}`: Flaude's conversations, the ones needing you first. |
| `GET conversation?id=c-…` | One conversation with the whole of its latest answer, and the question it is waiting on, if any. |
| `GET day` | Today's board: the lines, their states, time at work. |
| `GET projects` | `{projects: [{name, cwd}]}`: the folders Claude Code has been used in, most recent first. |

A row, in `inbox` and as the start of `conversation`:

```json
{ "id": "c-1f0e9a7b2c3d", "name": "Deploys keep failing", "kind": "work", "project": "webshop",
  "state": "unread", "lead": "Found it: the old version is not stopped before the new one starts.", "at": 1765612345678 }
```

`kind` is `chat` (no project, no rules or tools of yours loaded, cheap) or `work` (in a project's
folder). `state` is one of `asking` (Claude asks something and waits), `busy` (a turn is running),
`unread` (an answer you have not seen), `idle`. `lead` is the first paragraph of the latest answer.

`conversation` adds `cwd`, `said` (your last sentence), `sentence` (its `id`), `answer` (the whole latest answer, Markdown) and
`ask`:

```json
{ "id": "req_01", "form": "permit", "tool": "Bash", "summary": "Run the tests", "detail": "npm test",
  "always": "", "plan": "", "questions": [] }
```

`form` is `permit` (may this tool be used: `detail` is the command, or the change to a file),
`question` (`questions`: each with its `question`, `header`, `multi` and `options` of `label` and
`description`) or `plan` (`plan` is the plan to approve). `always`, when not empty, says what a
"yes, and do not ask again" would cover.

A line of the day:

```json
{ "id": "l-4c1d0a9e2b", "kind": "result", "text": "Signup page live", "state": "waiting", "done": false,
  "decision": "", "conv": "c-1f0e9a7b2c3d", "lead": "It is live: …" }
```

`kind`: `result`, `project`, `decision`. `state`: `new` (not handed out), `busy`, `waiting` (on you),
`answered`, `open` (a decision not made), `done`. The board also has `counts` (`{done, total}`), `ms`
and `time` (time at work, `"3h12"`), `rate` and `check` (`{hours}` when the four-hour check is due).

A piece of work handed over (交辦: the person said "do it to the end") is `job` in `conversation`, null otherwise:

```json
{ "state": "review", "goal": "Reports can be exported", "criteria": ["an export button"], "not": "",
  "done": [{ "text": "✓ an export button", "ok": true }], "decisions": [{ "text": "file named by date", "vetoed": false }],
  "acts": 2, "auto": 5, "worked": "42 分", "since": 1765612345678 }
```

`state` is `run` (it goes on by itself), `wait` (it stopped on something only you decide; answer it with `say`) or
`review` (it wrote what it did; `job` with `take` or `end`). `done` is null until it is done. `acts` is how often
you stepped in, `auto` how often Flaude said "go on" for you, `worked` how long it worked, `since` when it was
handed over (it tells one piece of work from the next in the same conversation).

## Doing

All `POST`, with `Content-Type: application/json`.

| | body | |
|---|---|---|
| `start` | `{text, project?, title?, images?, files?}` | A new conversation with its first sentence, in the background. With `project` (a name from `projects`, or a folder's path) it is work there; without, a chat. → `{conv, id}` |
| `say` | `{conv, text, images?, files?}` | The next sentence of a conversation. While a turn runs it waits its turn. → `202 {conv, id}` |
| `stop` | `{conv}` | Stop the turn that is running. → `{stopped}` |
| `read` | `{conv}` | Mark its answer as read. |
| `answer` | `{conv, ask, choice, text?, answers?}` | Answer what Claude asked (below). |
| `job` | `{conv, act, index?}` | A piece of work handed over (below): `act` is `take` (收下), `end` (stop it as it is) or `veto` (one of its own decisions, by its place in `decisions`: `index`). |
| `day/add` | `{text}` | A line on today's board; begin with `?` for a decision, `+` for a project. → `{id}` |
| `day/hand` | `{line, project?, who?}` | Hand a line out: to Claude in a project or as a chat, or (`who`: a side model's name) as a read-only look-up. → `{conv}` |
| `day/done` | `{line, done?}` | Finished (or `done: false`, not after all). |
| `day/decide` | `{line, text}` | Write a decision down; that finishes it. |
| `day/check` | `{answer}` or `{dismiss: true}` | Settle the four-hour check. |

`images` are up to 8 of `{type: "image/png", data: "<base64>"}` (png, jpeg, gif, webp). `files` are up
to 5 text files, `{name, text}`; each goes into the sentence under its name.

Answering: `ask` is the `id` of the question. `choice` is `allow`, `always` (allow, and do not ask again
for what `always` described) or `deny`; with `deny`, `text` is told to Claude as the reason, and with no
`text` the turn stops. For a `question`, `choice` is `allow` and `answers` holds, for each question in
order, the labels chosen (or your own words): `[["Blue"], ["S", "M"]]`.

## Events

`GET events` is a stream of server-sent events (`text/event-stream`), with the same token. Each is a
name and one JSON object. A comment line arrives every 25 seconds to keep the connection open.

| event | data | when |
|---|---|---|
| `hello` | `{door, flaude, started}` | First, on connecting. A `started` other than the one you saw last time means Flaude was started again. |
| `answer` | `{conv, text}` | A piece of an answer, as it is written. Append the pieces of one conversation in order. |
| `turn` | `{conv, name, kind, sentence, answer}` | A turn finished; `answer` is the whole of its answer, `sentence` the `id` that `say` or `start` gave for the sentence it answered. |
| `waiting` | `{conv, name, kind, ask}` | Claude asks something and waits (`ask` as above). |
| `job` | `{conv, name, kind, job, words}` | A piece of work handed over began (`job.state` `run`), stopped to wait on you (`wait`), or is done (`review`). Once each time it gets there. `words` is how its last answer ends: the question it waits on, or its 做完 list. |
| `quiet` | `{}` | The last of Flaude's conversations at work has stopped. |
| `check` | `{hours, done, total}` | Time at work today passed four hours (then eight, …). Once each. |

The stream carries what happens from now on, not what happened before: on connecting (and after a drop)
read `inbox` for the present state.

## What it is not

- Not a way in from the network. It listens where Flaude listens, on this machine.
- Not the page's own API (`/api/…`), which changes with the page and has no token.
- Not a different Claude. Sentences go to the same conversations, with your Claude Code login.
