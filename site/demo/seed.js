/**
 * What the Flaude on the site starts with and answers with: canned conversations and canned replies, in
 * Traditional Chinese and in English. Nothing here talks to Claude or to any server.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.FlaudeDemoSeed = api;
})(typeof self !== 'undefined' ? self : this, function () {
  const HOME = '/home/you';
  const HOUR = 3600000;
  const SESSION_IDS = ['22222222-2222-4222-8222-222222222222', '33333333-3333-4333-8333-333333333333'];
  const project = (name) => `${HOME}/code/${name}`;

  const ZH = {
    names: { web: '部署一直失敗', sse: 'SSE 還是 WebSocket', sql: '這個 SQL 為什麼跑三秒', readme: '把 README 寫得像人話', login: '登入改成 email 連結' },
    ask: '網站又掛了，幫我看一下部署為什麼一直失敗',
    reply1: `**找到了：是 port 被舊的程序佔住，不是程式壞掉。**新版其實有起來，但它要的 3000 還握在上一版手上，所以每次啟動都直接退出。

## 看到了什麼

| 項目 | 現在 | 應該是 |
|---|---|---|
| port 3000 | 舊版 PID 18244 握著 | 新版 |
| 重啟次數 | 47 次 / 10 分鐘 | 0 |
| 最後一次成功部署 | 12 天前 | 今天 |

## 為什麼會這樣

- 上一次部署在**關舊版之前**就被中斷，舊版變成沒人管的孤兒。
- 新版啟動時沒檢查 port，直接丟 \`EADDRINUSE\` 然後退出。

\`\`\`js
server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') console.error(\`port \${port} 被佔用\`);
  process.exit(1);
});
\`\`\`

舊的那個程序我還沒動，目前沒有任何流量進去。要我現在把它停掉、讓新版接手嗎？`,
    ask2: '> 要我現在把它停掉、讓新版接手嗎？\n\n停，然後確認網站是好的',
    reply2: `**停掉了，新版已經接手，網站回應正常。**我只停了 PID 18244 那一個，其他都沒碰。

1. 停掉孤兒程序，3000 立刻空出來。
2. 下一次重試就成功，重啟次數停在 48。
3. 連續打了 5 次首頁，都是 200，平均 38 ms。

之後同樣的事不會再無聲發生：啟動失敗會直接在 log 第一行說是誰佔了 port。`,
    sseAsk: '推訊息給瀏覽器，SSE 跟 WebSocket 選哪個',
    sseReply: `**用 SSE 就好，不需要 WebSocket。**你只有伺服器往瀏覽器推，瀏覽器要說話用一般的 POST。

- SSE 走的是普通 HTTP，斷線瀏覽器會自己重連。
- WebSocket 要多一套連線管理，換來的雙向你用不到。

除非之後要做多人同時編輯，那時候再換。`,
    sqlAsk: '這個 SQL 為什麼跑三秒',
    sqlReply: `**慢在少一個索引：\`orders.created_at\` 每次都整張表掃。**加上去之後同一句從 3.1 秒變 40 毫秒。

| 做法 | 之前 | 之後 |
|---|---|---|
| 沒有索引 | 3.1 秒 | – |
| 加 \`created_at\` 索引 | – | 40 毫秒 |

要我順便把另外兩個報表也檢查一遍嗎？`,
    readmeAsk: '幫我把 README 寫得像人話',
    readmeReply: '**改好了，開頭三行就講完它是什麼、給誰用、怎麼開始。**原本的安裝步驟移到後面。',
    loginAsk: '把登入改成用 email 連結，不要密碼',
    loginReply: '**做完了，舊的密碼登入還留著當備用。**連結 15 分鐘失效。',
    streamed: `**可以，而且值得做：換版前先確認舊版真的關了。**現在的順序是「起新的 → 關舊的」，中間只要斷一次就會留下孤兒。

| 做法 | 多花的時間 | 擋得住孤兒嗎 |
|---|---|---|
| 換版前檢查 port | 約 0.2 秒 | 擋得住 |
| 每天掃一次孤兒 | 0 | 事後才發現 |

我會選第一個，改動大概十行。這裡是示範站，回答是預先寫好的；裝起來之後回答你的就是你自己的 Claude。`,
    handoff: `要做什麼：把推訊息給瀏覽器的方式定成 SSE，接到現有的通知頁上。

已經決定的：
- 用 SSE，不用 WebSocket：只有伺服器往瀏覽器推，瀏覽器要說話用一般的 POST。
- 斷線讓瀏覽器自己重連，不另外寫連線管理。

步驟：
1. 在伺服器加一個 /events 端點，回 text/event-stream。
2. 通知頁用 EventSource 接，收到就更新清單。
3. 測一次斷線重連。

動手前先問：通知要不要留紀錄，還是只推當下的。`,
    work: '**收到，先看通知頁現在怎麼拿資料，再加 /events。**動手前先確認一件事：通知要不要留紀錄，還是只推當下的？',
    side: {
      codex: '同意 Claude 的判斷，補一點：\n\n- 檢查 port 之外，建議同時比對**程序的啟動時間**，避免誤判成別的服務。\n- 每天掃孤兒可以留著當第二道，但不該是唯一一道。',
      agy: '我會先問：為什麼部署會被中斷？\n\n如果是**逾時**造成的，換版前檢查只是治標。讓部署可以從中斷的地方接著做，才不會再發生。',
    },
    sessions: [['終端機裡開的那場：圖片壓縮', '再小一點', '好，壓到 200 KB 以內了。'], ['週報草稿', '再短一點', '好，砍到一百字以內了。']],
    commits: ['fix: 部署腳本等舊版結束再啟動', 'feat: 通知頁即時更新', 'fix: 報表查詢加索引'],
    day: ['通知頁改成即時更新，上線', '回完三封客戶信', '? 會員登入要不要拿掉密碼'],
    parts: '- 通知頁在測試站會即時更新\n- 通知頁上線到正式站\n- 上線後看一小時有沒有錯誤',
    outcome: '**結果還沒拿到，做到一半：通知頁已經會即時更新，還沒上線。**\n\n- 做完的：/events 端點、頁面接上、斷線會重連。\n- 還沒做：上線前的測試。\n\n要我現在跑測試然後上線嗎？',
    choice: '**我的建議：拿掉密碼，只留 email 連結。**\n\n- 只留連結：少一個會忘的東西；代價是每次登入要開信箱。\n- 兩個都留：最不得罪人；代價是兩套都要顧。\n\n決定由你下。',
    tools: { killed: '已終止 PID 18244', math: '公式' },
    // 把每一頁做完: the answer says what comes next and stops; Flaude says 繼續 by itself (lib/onward.js).
    pages: '**第 1 頁好了**：首頁的標題和按鈕都換成新的字。\n\n下一頁是第 2 頁，價格頁。',
    pagesDone: '**第 2 頁也好了**：價格頁的三個方案對齊了。兩頁都做完。',
  };

  const EN = {
    names: { web: 'Deploys keep failing', sse: 'SSE or WebSocket', sql: 'Why does this query take 3s', readme: 'Make the README read like a person wrote it', login: 'Switch login to email links' },
    ask: 'The site is down again. Find out why the deploy keeps failing',
    reply1: `**Found it: the port is held by an old process. The code is fine.** The new version does start, but port 3000 still belongs to the previous one, so every start exits at once.

## What I saw

| | Now | Should be |
|---|---|---|
| port 3000 | old PID 18244 | new version |
| restarts | 47 in 10 minutes | 0 |
| last good deploy | 12 days ago | today |

## Why

- The last deploy was cut off **before the old version was stopped**, leaving an orphan nobody manages.
- The new version never checks the port. It throws \`EADDRINUSE\` and exits.

\`\`\`js
server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') console.error(\`port \${port} is taken\`);
  process.exit(1);
});
\`\`\`

I have not touched the old process. No traffic reaches it. Stop it now and let the new version take over?`,
    ask2: '> Stop it now and let the new version take over?\n\nStop it, then check the site is up',
    reply2: `**Stopped. The new version has taken over and the site answers normally.** I stopped PID 18244 and nothing else.

1. The orphan is gone and 3000 was free at once.
2. The next retry succeeded; restarts stay at 48.
3. Five requests to the home page: all 200, 38 ms on average.

It will not happen silently again: a failed start now says who holds the port on the first log line.`,
    sseAsk: 'Pushing messages to the browser: SSE or WebSocket?',
    sseReply: `**SSE is enough. You do not need WebSocket.** Only the server pushes; when the browser has something to say, a plain POST does it.

- SSE is ordinary HTTP, and the browser reconnects by itself.
- WebSocket adds connection management for a two-way channel you would not use.

Unless you later build live co-editing. Switch then.`,
    sqlAsk: 'Why does this query take three seconds',
    sqlReply: `**It is missing an index: \`orders.created_at\` scans the whole table every time.** With the index the same query goes from 3.1 s to 40 ms.

| | Before | After |
|---|---|---|
| no index | 3.1 s | – |
| index on \`created_at\` | – | 40 ms |

Want me to check the other two reports too?`,
    readmeAsk: 'Make the README read like a person wrote it',
    readmeReply: '**Done. The first three lines now say what it is, who it is for and how to start.** Install steps moved further down.',
    loginAsk: 'Switch login to email links, no passwords',
    loginReply: '**Done. Password login is still there as a fallback.** Links expire after 15 minutes.',
    streamed: `**Yes, and it is worth doing: make sure the old version is really gone before switching.** Today the order is "start new, stop old", and one interruption in between leaves an orphan.

| Approach | Extra time | Stops orphans? |
|---|---|---|
| check the port before switching | about 0.2 s | yes |
| sweep for orphans daily | 0 | only afterwards |

I would take the first; it is about ten lines. This is the demo, so the answer is canned. Once installed, the one answering is your own Claude.`,
    handoff: `What to do: settle on SSE for pushing messages to the browser and wire it into the existing notifications page.

Decided:
- SSE, not WebSocket: only the server pushes; the browser speaks through plain POST.
- Let the browser reconnect by itself; no connection management of our own.

Steps:
1. Add an /events endpoint on the server that answers text/event-stream.
2. Read it with EventSource on the notifications page and update the list.
3. Test one dropped connection.

Ask first: should notifications be kept, or only pushed live?`,
    work: '**Got it. I will look at how the notifications page gets its data today, then add /events.** One thing to confirm first: should notifications be kept, or only pushed live?',
    side: {
      codex: 'I agree with Claude, and would add:\n\n- Besides the port, compare the **process start time**, so another service is not mistaken for the orphan.\n- Keep the daily sweep as a second line, never the only one.',
      agy: 'I would first ask why the deploy was cut off.\n\nIf it was a **timeout**, checking before the switch treats the symptom. Make the deploy resumable and it will not happen again.',
    },
    sessions: [['From the terminal: image compression', 'Smaller', 'Done, under 200 KB now.'], ['Weekly report draft', 'Shorter', 'Cut to under a hundred words.']],
    commits: ['fix: deploy waits for the old version to exit', 'feat: notifications page updates live', 'fix: index for the reports query'],
    day: ['Notifications page updates live, shipped', 'Three customer emails answered', '? Drop passwords from member login'],
    parts: '- Notifications page updates live on staging\n- Notifications page shipped to production\n- An hour of watching for errors after shipping',
    outcome: '**Not there yet, halfway: the notifications page updates live, but it is not shipped.**\n\n- Done: the /events endpoint, the page wired to it, reconnecting after a drop.\n- Left: the tests before shipping.\n\nShall I run the tests and ship it now?',
    choice: '**My advice: drop passwords and keep the email link only.**\n\n- Link only: one thing fewer to forget; the cost is opening the inbox at every login.\n- Keep both: nobody is put out; the cost is two systems to look after.\n\nThe decision is yours.',
    tools: { killed: 'terminated PID 18244', math: 'formula' },
  };

  const MATH = `**$x = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}$**

$$
x = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}
$$

- $\\Delta > 0$: two real roots
- $\\Delta = 0$: one root, $x = -\\frac{b}{2a}$`;

  const user = (text) => ({ kind: 'user', text });
  const tool = (name, summary, result) => ({ kind: 'tool', name, summary, detail: JSON.stringify({ command: summary }, null, 2), result });
  const say = (text) => ({ kind: 'text', text, first: true });
  const withIds = (items, tag) => items.map((item, i) => ({ era: 0, ...item, id: `${tag}${i}` }));

  function webItems(t) {
    const before = [user(t.ask), tool('Bash', 'pm2 list', 'web  errored  restarts: 47'),
      tool('Bash', 'pm2 logs web --lines 30 --nostream', 'Error: listen EADDRINUSE: address already in use :::3000'),
      tool('Read', 'server.js', 'const server = app.listen(port);'), say(t.reply1)];
    const after = [user(t.ask2), tool('Bash', 'kill 18244', t.tools.killed),
      tool('Bash', 'curl -s -o /dev/null -w "%{http_code} %{time_total}" http://127.0.0.1:3000/', '200 0.038'), say(t.reply2)];
    return withIds(before.concat([{ kind: 'line', relay: true, text: '已接力 · 行李 31 萬 → 9 萬', era: 1 }], after.map((item) => ({ ...item, era: 1 }))), 'd');
  }

  /** One conversation as the demo starts with it: its saved state, and how the workspace remembers it. */
  function conv(id, { name, slot, chat, items, turns, baggage, era = 0, at, unreadAt = 0, cwd = HOME }) {
    const state = { cwd, chat, sessionId: `00000000-0000-4000-8000-00000000000${slot}`, started: true, turns, baggage, lastMsgId: '', era,
      blockedUntilTurn: 0, baton: '', items };
    const last = items.map((item) => item.kind).lastIndexOf('user');
    const answer = items.slice(last + 1).find((item) => item.kind === 'text');
    const meta = { name, title: '', slot, at, unreadAt, sessionIds: [], summary: { cwd, chat, turns, baggage, level: baggage >= 200000 ? 'yellow' : 'ok',
      relay: '', era, relayAt: 250000, sessionId: '', empty: false, said: last === -1 ? '' : items[last].text,
      reply: answer ? answer.text.split('\n')[0].replace(/\*\*|`/g, '') : '', waiting: false } };
    return { id, state, meta };
  }

  /**
   * @param {string} lang 'en', or anything else for Traditional Chinese
   * @param {number} now
   * @param {{embed?:boolean}} [view] embed: the frame on the site's page, two tiles side by side
   * @returns everything the demo's server starts with and answers with
   */
  function make(lang, now, { embed = false } = {}) {
    const t = lang === 'en' ? EN : ZH;
    const convs = [
      conv('c-web', { name: t.names.web, slot: 0, chat: false, cwd: project('webshop'), items: webItems(t), turns: 14, baggage: 92000, era: 1, at: now }),
      conv('c-sse', { name: t.names.sse, slot: 1, chat: true, turns: 1, baggage: 7400, at: now, items: withIds([user(t.sseAsk), say(t.sseReply)], 's') }),
      conv('c-sql', { name: t.names.sql, slot: 2, chat: false, cwd: project('reports'), turns: 12, baggage: 214000, at: now,
        items: withIds([user(t.sqlAsk), tool('Bash', 'EXPLAIN ANALYZE SELECT …', 'Seq Scan on orders  (actual time=3104.2)'), say(t.sqlReply)], 'q') }),
      conv('c-readme', { name: t.names.readme, slot: 3, chat: true, turns: 6, baggage: 31000, at: now - 20 * 60000, unreadAt: now - 3 * 60000,
        items: withIds([user(t.readmeAsk), say(t.readmeReply)], 'r') }),
      conv('c-login', { name: t.names.login, slot: 4, chat: false, cwd: project('members'), turns: 86, baggage: 188000, at: now - 5 * HOUR,
        items: withIds([user(t.loginAsk), say(t.loginReply)], 'l') }),
    ];
    return {
      home: HOME,
      workspace: { tiles: embed ? ['c-web', 'c-sse'] : ['c-web', 'c-sse', 'c-sql'], focus: 'c-sse', full: false, workDir: HOME,
        convs: Object.fromEntries(convs.map((one) => [one.id, one.meta])) },
      states: Object.fromEntries(convs.map((one) => [one.id, one.state])),
      projects: [['webshop', 0.4, 31], ['reports', 5, 12], ['members', 26, 86], ['notes', 72, 4], ['landing-page', 200, 9]]
        .map(([name, hours, count]) => ({ cwd: project(name), name, at: now - hours * HOUR, count }))
        .concat({ cwd: HOME, name: 'you', at: 0, count: 0, home: true }),
      sessions: t.sessions.map(([title, said, reply], i) => ({ id: SESSION_IDS[i], title,
        cwd: project(i ? 'notes' : 'reports'), at: now - (26 + i * 46) * HOUR, turns: 12 + i * 19, baggage: 68000 + i * 303000, level: i ? 'red' : 'ok', said, reply })),
      /** A conversation from the list that is not open yet, as lib/sessions.js would read it from disk. */
      loadSession(id) {
        const at = SESSION_IDS.indexOf(id);
        if (at === -1) return null;
        const [title, said, reply] = t.sessions[at];
        return { id, cwd: project(at ? 'notes' : 'reports'), title, turns: 12 + at * 19, baggage: 68000 + at * 303000,
          items: withIds([user(said), say(`**${reply}**`)], `p${at}`) };
      },
      side: t.side,
      day: t.day,
      asks: [t.ask, t.sqlAsk].concat(t.sessions.map((one) => one[1])),
      commits: t.commits,
      /** What the canned Claude says to a sentence. */
      replyTo(text) {
        const sentence = String(text);
        if (sentence.startsWith('（把今天的一條拆小）')) return { text: t.parts, wait: 600 };
        if (sentence.startsWith('（今天要做的一個決定）')) return { text: t.choice, wait: 700 };
        if (sentence.startsWith('（今天要')) return { text: t.outcome, wait: 900 };
        if (sentence.includes('請寫一段交接')) return { text: t.handoff, wait: 2200 };
        if (sentence.includes('請寫一段現況') || sentence.includes('帶回原本那場做事的對話')) return { text: t.handoff, wait: 900 };
        if (sentence.startsWith('（從聊天')) return { text: t.work, wait: 500 };
        if (sentence.includes(t.tools.math) || sentence.includes('公式')) return { text: MATH, wait: 900 };
        if (t.pages && sentence.includes('每一頁')) return { text: t.pages, wait: 500 };
        if (t.pages && sentence.startsWith('繼續')) return { text: t.pagesDone, wait: 500 };
        return { text: t.streamed, wait: 400 };
      },
    };
  }

  return { make };
});
