/**
 * A Flaude that talks to nobody: canned conversation, canned streaming reply, canned side answers.
 * For working on the page (and taking screenshots) without spending a single Claude token.
 *
 *   node dev/demo.js            → http://127.0.0.1:4498, three tiles, two more conversations in the list
 *   node dev/demo.js 4498 300   → same, with a 300-message conversation to check it stays quick
 *   node dev/demo.js 4498 0 missing|login|empty|solo → first-run sentences, a new Flaude, a machine with no other model
 *   node dev/demo.js 4498 0 hand → one work tile whose answer holds 交給 cards: a project known here, one not
 *   node dev/demo.js 4498 0 times → one tile over two days: when things were said, and how long the long ones took
 *   node dev/demo.js 4498 0 accounts → two accounts, the first one spent (public/accounts.js)
 *   node dev/demo.js 4498 0 waits → what waits for the person, of each kind, for 等你 in the list (press 現在巡一次)
 *   node dev/demo.js 4498 0 output → one tile of what tools print: colours, JSON whole and cut off, failures
 */
const crypto = require('crypto');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { create } = require('../app');
const { NOTHING_RUNNING, NO_TAKEOVER } = require('../lib/copy');

const port = Number(process.argv[2]) || 4498;
const bulk = Number(process.argv[3]) || 0;
const flavour = process.argv[4] || '';
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'flaude-demo-'));

const REPLY_1 = `**找到了：是 port 被舊的程序佔住，不是程式壞掉。**新版其實有起來，但它要的 3000 還握在上一版手上，所以每次啟動都直接退出，PM2 才會一直重開。

## 看到了什麼

| 項目 | 現在 | 應該是 |
|---|---|---|
| port 3000 | 舊版 PID 18244 握著 | 新版 |
| 重啟次數 | 47 次 / 10 分鐘 | 0 |
| 記憶體 | 61 MB（舊版） | 約 60 MB |
| 最後一次成功部署 | 12 天前 | 今天 |

## 為什麼會這樣

- 上一次部署在**關舊版之前**就被中斷，舊版變成沒人管的孤兒。
- PM2 的清單裡沒有它，所以 \`pm2 delete\` 清不掉。
  - 清單上看起來一切正常，這就是為什麼之前一直查不到。
- 新版啟動時沒檢查 port，直接丟 \`EADDRINUSE\` 然後退出。

要修的只有一行，讓它在啟動失敗時把原因講清楚：

\`\`\`js
server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error(\`port \${port} 被佔用，先找出是誰：netstat -ano | findstr :\${port}\`);
  }
  process.exit(1);
});
\`\`\`

舊的那個程序我還沒動。它是 12 天前留下來的，目前沒有任何流量進去。要我現在把它停掉、讓新版接手嗎？`;

const REPLY_2 = `**停掉了，新版已經接手，網站回應正常。**我只停了 PID 18244 那一個，其他都沒碰。

1. 停掉孤兒程序，3000 立刻空出來。
2. PM2 下一次重試就成功，重啟次數停在 48。
3. 連續打了 5 次首頁，都是 200，平均 38 ms。

之後同樣的事不會再無聲發生：啟動失敗會直接在 log 第一行說是誰佔了 port。`;

const STREAMED = `**可以，而且值得做：部署腳本在換版前先確認舊版真的關了。**現在的順序是「起新的 → 關舊的」，中間只要斷一次就會留下孤兒。

| 做法 | 多花的時間 | 擋得住孤兒嗎 |
|---|---|---|
| 換版前檢查 port | 約 0.2 秒 | 擋得住 |
| 每天掃一次孤兒 | 0 | 事後才發現 |

舊的 PM2 設定檔也有同樣的洞，那是 billing 專案的，我還沒去動它，等你說好再一起改。另外 cron 那支是 **shop** 的，等你說好再**一起**改。

我會選第一個，改動只在部署腳本裡，大概十行。要我直接改嗎？`;

const SIDE = {
  codex: '同意 Claude 的判斷，補一點：\n\n- 檢查 port 之外，建議同時比對**程序的啟動時間**，避免誤判成別的服務。\n- `netstat` 在 Windows 上偶爾會慢，逾時要設。\n\n每天掃孤兒可以留著當第二道，但不該是唯一一道。',
  agy: '我會先問：為什麼部署會被中斷？\n\n如果是**逾時**造成的，換版前檢查只是治標。把部署逾時拉長，或讓部署可以從中斷的地方接著做，才不會再發生。',
};

// A sentence with 公式 in it gets formulas back, slowly; one with 額度 finds codex out of quota.
const MATH = `**公式解是 $x = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}$。**判別式 $\\Delta = b^2 - 4ac$ 決定有幾個實根。

$$
x = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}
$$

- $\\Delta > 0$：兩個相異實根
- $\\Delta = 0$：重根 $x = -\\frac{b}{2a}$

順帶一提，歐拉恆等式 \\(e^{i\\pi} + 1 = 0\\) 把 $e$、$i$、$\\pi$ 放在一起；這跟 NT$350 或 $5 and $10 的錢字號無關。`;
const QUOTA = 'You\'ve hit your usage limit. Upgrade to Pro (https://chatgpt.com/explore/pro), visit https://chatgpt.com/settings/usage to purchase more credits or try again at 11:59 PM.';
const sideAnswer = ({ name, prompt }) => new Promise((resolve, reject) => {
  const sentence = prompt.slice(prompt.lastIndexOf('## 使用者這一句'));
  if (name === 'codex' && sentence.includes('額度')) { setTimeout(() => reject(new Error(QUOTA)), 600); return; }
  const slow = sentence.includes('公式');
  setTimeout(() => resolve(slow ? MATH : SIDE[name]), slow ? 5000 : name === 'codex' ? 900 : 1500);
});

const user = (text) => ({ kind: 'user', text });
const tool = (name, summary, result) => ({ kind: 'tool', name, summary, detail: JSON.stringify({ command: summary }, null, 2), result });
const say = (text, first = true) => ({ kind: 'text', text, first });

function seedItems() {
  const filler = Array.from({ length: bulk }, (_, i) => (i % 2 === 0
    ? user(`第 ${i / 2 + 1} 個問題：這段為什麼比較慢？`)
    : say(`**因為每次都重讀整個檔案。**第 ${(i + 1) / 2} 次看的結果一樣：\n\n- 讀檔 \`${120 + i} ms\`\n- 解析 \`${30 + (i % 7)} ms\`\n\n改成只讀新增的部分就好。`)));
  const before = [
    user('網站又掛了，幫我看一下部署為什麼一直失敗'),
    tool('Bash', 'pm2 list', 'web  errored  restarts: 47'),
    tool('Bash', 'pm2 logs web --lines 30 --nostream', 'Error: listen EADDRINUSE: address already in use :::3000'),
    tool('Bash', 'netstat -ano | findstr :3000', 'TCP  0.0.0.0:3000  LISTENING  18244'),
    tool('Read', 'server.js', 'const server = app.listen(port);'),
    say(REPLY_1),
  ];
  const after = [
    user('> 要我現在把它停掉、讓新版接手嗎？\n\n停，然後確認網站是好的'),
    tool('Bash', 'taskkill /F /PID 18244', '成功: 已終止 PID 18244 的處理程序。'),
    tool('Bash', 'curl -s -o NUL -w "%{http_code} %{time_total}" http://127.0.0.1:3000/', '200 0.038'),
    say(REPLY_2),
  ];
  const all = filler.map((item) => ({ ...item, era: 0 })).concat(before.map((item) => ({ ...item, era: 0 })),
    [{ kind: 'line', relay: true, text: '已接力 · 行李 31 萬 → 9 萬', era: 1 }], after.map((item) => ({ ...item, era: 1 })));
  return all.map((item, i) => ({ ...item, id: `d${i}` }));
}

/** A talk begun yesterday: a time beside each sentence, the end of the rounds longer than a minute, a date where the day turns. */
function timedItems() {
  const today = new Date().setHours(0, 0, 0, 0);
  const on = (minutes, item) => ({ era: 0, ...item, id: `i${(today + minutes * 60000).toString(36)}-${Math.abs(minutes)}` });
  const ended = (minutes, took) => ({ ended: { at: today + minutes * 60000, took: took * 60000 } });
  return [
    on(-92, user('網站又掛了，幫我看一下部署為什麼一直失敗')),
    on(-91, tool('Bash', 'pm2 list', 'web  errored  restarts: 47')),
    on(-90, tool('Read', 'server.js', 'const server = app.listen(port);')),
    { ...on(-80, say('**找到了：是 port 被舊的程序佔住，不是程式壞掉。**舊的那個程序我還沒動。')), ...ended(-79, 12.5) },
    on(-20, user('停掉它')),
    on(-19.9, say('**停掉了，新版已經接手。**')),
    on(1, user('順便把部署腳本改成換版前先確認舊版真的關了，改完跑一次測試，也看一下 billing 那邊有沒有同樣的洞')),
    on(2, tool('Bash', 'npm test', '12 passed')),
    { ...on(80, { kind: 'line', text: '已停下' }), ...ended(81, 80) },
    { ...on(82, user('從手機說的一句')), phone: true },
    on(82.1, say('**收到。**')),
  ];
}

/** What tools print, each way it can be drawn (public/toolout.js). */
function outputItems() {
  const ESC = '\x1b';
  const orders = JSON.stringify({ ok: true, total: 128, next: null, orders: Array.from({ length: 14 }, (_, i) => ({ id: 9007199254740990 + i, name: i % 2 ? '高山烏龍 150g' : '<b>東方美人</b>', paid: i % 3 === 0, tags: ['tea', 'gift'], price: 480.5 + i })) });
  return withIds([
    user('看一下訂單 API 和測試'),
    tool('Bash', 'npx playwright install webkit', 'chromium-1208\nwinldd-1007\n59:    return \`<fieldset class="q ask" id="q-${n}" data-q="${n}"><legend class="n"><span class="offscreen">第 </span>${n}</legend></fieldset>\`;\nWebKit 27.2 (playwright webkit v2405) downloaded to C:\\Users\\jeffb\\AppData\\Local\\ms-playwright\\webkit-2405\nShell cwd was reset to C:\\Users\\jeffb\\Desktop\\code\\allbox\nsee /c/Users/jeffb/Desktop/code/allbox/src/client/exam-sheet.js'),
    tool('Bash', 'git log --oneline -6', 'd39e197 feat: a tile out of its model\'s own limit goes on with opus\n6f35667 feat: /model with a name switches the tile\'s model\n1dcd265 feat: the chosen line of the day is read whole\n8ce750f feat: a job for another project is written as a card\n22f560c feat: what was taken goes online from its tile\n2bc84e5 feat: a result is taken from its own tile'),
    tool('Bash', 'npm run lint', `${ESC}[32m✓${ESC}[39m 41 files ${ESC}[2m(1.2s)${ESC}[22m\n${ESC}[33mwarning${ESC}[39m unused variable ${ESC}[36msrc/cart.js${ESC}[39m:12\n${ESC}[7m${ESC}[32m PASS ${ESC}[0m done in [45ms]`),
    tool('Bash', 'cat build.log', '[32m✓[39m build [INFO] cache [5m] ready\n[1;35mvite[0m v7.1 [90mdist/index.js[39m'),
    tool('Bash', 'curl -s localhost:3000/api/health', 'HTTP 200 {"ok":true,"version":"2.4.1","db":{"up":true,"ms":3.2},"queues":["mail","push"],"error":null} in 12 ms'),
    tool('Bash', 'curl -s localhost:3000/api/orders', `${orders.slice(0, 1100)}…`),
    { ...tool('Bash', 'curl -s localhost:3000/api/orders?all=1', `${orders.slice(0, 2000)}…`) },
    { ...tool('Bash', 'node pay.js', `Exit code 1\n{"error":{"code":"E_CARD","message":"card <declined>","retry":false}}\n${ESC}[31mError: payment failed${ESC}[39m\n    at pay (pay.js:14:9)`), isError: true },
    say('**訂單 API 正常，付款那支失敗。**\n\n```js\nconst a = { "b": 1 };\n```'),
  ], 'o');
}

// A page at a time: the answer says what comes next and stops, and Flaude says 繼續 by itself (lib/onward.js).
const PAGE = '第 7 頁好了，更新日誌也寫上。\n\n下一頁是第 8 頁 `school/zhuyin-chart`。\n\n要我順便關掉那 7 個殘留的 `workerd.exe` 嗎？';
const PAGE_DONE = '第 8 頁也好了。全部做完。';

// 交辦 (lib/job.js): an offer to do it, then a piece of work handed over that goes on by itself to 做完.
const OFFER = '我可以把 116 年的演練頁和入口頁一起做完：四個 part 的題目頁、入口頁、測試。\n\n要我做嗎？';
const JOB = [
  '目的：116 年的演練頁和入口頁都能用\n\n做完是：\n1. 四個 part 都有題目頁\n2. 入口頁點得進去\n3. 測試全綠\n\n不做：無\n\n先做 part 1 和 part 2。',
  'part 1、2 好了。\n\n我自己決定：沿用現有的題庫格式，不另開新表（入口頁已經在讀它）\n\n接著做 part 3、4 和入口頁。',
  '全部好了。\n\n做完：\n1. ✓ 四個 part 都有題目頁（截圖 4 張）\n2. ✓ 入口頁點得進去（截圖）\n3. ✓ 測試 212 / 212',
];

/** One round of the work: a tool run, then what it says, as a whole message. */
function jobRound(onRow, id, n, reply) {
  onRow({ type: 'system', subtype: 'init', session_id: 'demo' });
  setTimeout(() => {
    onRow({ type: 'assistant', message: { id, content: [{ type: 'tool_use', id: `tu_${id}`, name: 'Bash', input: { command: 'npm test' } }, { type: 'text', text: reply }], usage: { input_tokens: 96000 + n * 4000 } } });
    onRow({ type: 'result', is_error: false, result: reply });
  }, 1500);
}

/** A claude that answers every message with the same text, a few characters at a time. */
function fakeClaude({ onRow }) {
  let n = 0;
  let step = -1;
  const send = (text) => {
    n += 1;
    const id = `demo_${n}`;
    if (String(text).includes('（Flaude 交辦')) step = 0;
    else if (step >= 0 && step < JOB.length - 1 && /^(繼續做|你自己選)/.test(String(text))) step += 1;
    else step = -1;
    if (step >= 0) { jobRound(onRow, id, n, JOB[step]); return; }
    const slow = String(text).includes('公式');
    const packing = String(text).includes('請寫一段交接');
    const paged = String(text).includes('要我做嗎') ? OFFER : String(text).includes('每一頁') ? PAGE : String(text).startsWith('繼續') ? PAGE_DONE : '';
    const reply = paged || (slow ? MATH : packing ? HANDOFF : String(text).startsWith('（從聊天') ? WORK_REPLY : STREAMED);
    const wait = slow ? 3000 : packing ? 2500 : 400;
    const chunks = reply.match(/[\s\S]{1,6}/g);
    onRow({ type: 'system', subtype: 'init', session_id: 'demo' });
    chunks.forEach((text, i) => setTimeout(() => onRow({ type: 'stream_event', api_message_id: id,
      event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } } }), wait + i * 25));
    setTimeout(() => {
      onRow({ type: 'assistant', message: { id, content: [{ type: 'text', text: reply }], usage: { input_tokens: 96000 + n * 4000 } } });
      onRow({ type: 'result', is_error: false, result: reply });
    }, wait + 50 + chunks.length * 25);
  };
  return { pid: 0, send, interrupt: () => {}, close: () => {} };
}

// What a chat writes when its conclusion is taken to a project, and how the work conversation begins.
const HANDOFF = `要做什麼：把推訊息給瀏覽器的方式定成 SSE，接到現有的通知頁上。

已經決定的：
- 用 SSE，不用 WebSocket：只有伺服器往瀏覽器推，瀏覽器要說話用一般的 POST。
- 斷線讓瀏覽器自己重連，不另外寫連線管理。

步驟：
1. 在伺服器加一個 /events 端點，回 text/event-stream。
2. 通知頁用 EventSource 接，收到就更新清單。
3. 測一次斷線重連。

動手前先問：通知要不要留紀錄，還是只推當下的。`;

const WORK_REPLY = `**收到，先看通知頁現在怎麼拿資料，再加 /events。**動手前先確認一件事：通知要不要留紀錄，還是只推當下的？`;

const CHAT_REPLY = `**用 SSE 就好，不需要 WebSocket。**你只有伺服器往瀏覽器推，瀏覽器要說話用一般的 POST。

- SSE 走的是普通 HTTP，斷線瀏覽器會自己重連。
- WebSocket 要多一套連線管理，換來的雙向你用不到。

除非之後要做多人同時編輯，那時候再換。`;

const SQL_REPLY = `**慢在少一個索引：\`orders.created_at\` 每次都整張表掃。**加上去之後同一句從 3.1 秒變 40 毫秒。

| 做法 | 之前 | 之後 |
|---|---|---|
| 沒有索引 | 3.1 秒 | – |
| 加 \`created_at\` 索引 | – | 40 毫秒 |

要我順便把另外兩個報表也檢查一遍嗎？`;

// A long reply in Traditional Chinese with everything a reply can hold: for judging the type (flavour `type`).
const TYPE_REPLY = `**快取放在反向代理那一層最划算：同一個網址回的內容一樣，就不該每次都叫 Node 重新組一遍。**現在首頁每次請求都跑一次資料庫查詢，其實一小時才變一次。

先講結論之外的三件事，讀起來要像一篇文章，不是一份報表。中文和 English 混排的時候，字的大小、粗細和行距要像同一個人寫的；標點（，、。：；「」）不能把一行撐得鬆鬆的。

## 三種做法

| 做法 | 第一次 | 之後 | 資料變了怎麼辦 |
|---|---|---|---|
| 不快取 | 420 ms | 420 ms | 立刻看到 |
| 代理層快取 60 秒 | 420 ms | **3 ms** | 最多等 60 秒 |
| build 成靜態檔 | 0 ms | 0 ms | 要重新 build |

## 怎麼做

1. 在 \`router.js\` 幫 GET 加上 \`Cache-Control: public, max-age=60\`。
2. 反向代理看到這個標頭就把回應留 60 秒，期間不再往後面送。
3. 後台存檔時打一次 \`/api/purge\`，不用等 60 秒。

\`\`\`js
// router.js
function cached(handler, seconds = 60) {
  return async (req, res) => {
    res.setHeader('Cache-Control', \`public, max-age=\${seconds}\`);
    return handler(req, res); // 0O 1lI |{}[]() => != === ──┼──
  };
}
\`\`\`

- **省下來的**：53 個站一天約 18 萬次請求，九成五不用再進 Node。
- **要小心的**：登入後的頁面不能快取，網址裡帶 \`?token=\` 的也不行。
  - 判斷方式：有 \`Cookie\` 或 \`Authorization\` 就直接略過。

> 一句話：內容不常變、每個人看到的都一樣，就讓代理層回，不要叫醒 Node。

要我先在 reels-site 上試，量一天再決定要不要全部套用嗎？`;

const HAND_REPLY = `**圖檔的事這邊不碰了，我寫好一段交給 reports。**

\`\`\`\`交給：reports
圖檔存在外面的圖床（C:\\code\\webshop\\src\\lib\\images.ts）。抽查一篇文章的 12 張圖，10 張變成「違反規約遭刪除」，這一行故意寫得很長，看它會不會自己換行而不是長出一條橫向的捲軸。

先只讀不改，告訴我：
1. 每天進多少張、佔多少空間。
2. 舊圖有幾成被換掉：
\`\`\`bash
npm run sample -- --take 20
\`\`\`
不要換帳號或躲偵測。
\`\`\`\`

另一件不確定放哪裡：

\`\`\`\`交給：notes
寫一封信給圖床，請他們給時間搬走舊圖。不要寄出。
\`\`\`\`

回到 webshop，我建議先發文。`;

const HOUR = 3600000;
// Projects for the picker: real folders (a work tile needs one), under the demo's own data.
// Each a git repository, as the 專案健檢 page lists only those (lib/checks.js).
const project = (name) => { const dir = path.join(dataDir, 'code', name); fs.mkdirSync(path.join(dir, '.git'), { recursive: true }); return dir; };
const PROJECTS = [['webshop', 0.4, 31], ['old/notes', 300, 2], ['reports', 5, 12], ['members', 26, 86], ['notes', 72, 4], ['landing-page', 200, 9]]
  .map(([name, hours, count]) => ({ cwd: project(name), name: path.basename(name), at: Date.now() - hours * HOUR, count }));
const quiet = ['missing', 'login', 'empty'].includes(flavour);
const home = os.homedir();
const withIds = (items, tag) => items.map((item, i) => ({ era: 0, ...item, id: `${tag}${i}` }));
/** One conversation as the demo starts with it: its saved state, and how the workspace remembers it. */
function seedConv(id, { name, slot, chat, items, turns, baggage, era = 0, at = Date.now(), unreadAt = 0, cwd = home, job = null, receipt = null }) {
  // A chat has been talked in, so its conclusion can be taken to a project.
  const state = { cwd, chat, sessionId: chat ? crypto.randomUUID() : null, started: chat, turns, baggage, lastMsgId: '', era, blockedUntilTurn: 0, baton: '', job, receipt, items };
  fs.mkdirSync(path.join(dataDir, 'convs'), { recursive: true });
  fs.writeFileSync(path.join(dataDir, 'convs', `${id}.json`), JSON.stringify(state));
  const last = items.map((item) => item.kind).lastIndexOf('user');
  const answer = items.slice(last + 1).find((item) => item.kind === 'text');
  return [id, { name, title: '', slot, at, unreadAt, sessionIds: [], summary: { cwd, chat, turns, baggage, level: baggage >= 200000 ? 'yellow' : 'ok',
    relay: '', era, relayAt: 250000, sessionId: '', empty: false, said: last === -1 ? '' : items[last].text,
    reply: answer ? answer.text.split('\n')[0].replace(/\*\*|`/g, '') : '', waiting: false, job, receipt } }];
}

if (!quiet) {
  const convs = Object.fromEntries([
    seedConv('c-web', { name: '部署一直失敗', slot: 0, chat: false, cwd: project('webshop'), items: seedItems(), turns: 14, baggage: 92000, era: 1 }),
    seedConv('c-sse', { name: 'SSE 還是 WebSocket', slot: 1, at: Date.now() - HOUR, chat: true, turns: 1, baggage: 7400,
      items: withIds([user('推訊息給瀏覽器，SSE 跟 WebSocket 選哪個'), say(CHAT_REPLY)], 's') }),
    seedConv('c-sql', { name: '這個 SQL 為什麼跑三秒', slot: 2, chat: false, cwd: project('reports'), turns: 12, baggage: 214000,
      job: { state: 'review', from: 'q0', since: Date.now() - 40 * 60000, acts: 1, auto: 6, workMs: 38 * 60000, roundAt: 0, talked: 0, goal: '月報 SQL 三秒內跑完', criteria: ['月報 1 秒內', '數字跟舊的一樣'], not: '', decisions: ['加複合索引（理由：查詢都先篩日期）'], vetoed: [], done: [{ text: '✓ 月報 0.4 秒', ok: true }, { text: '✓ 數字一樣', ok: true }] },
      items: withIds([user('這個 SQL 為什麼跑三秒'), tool('Bash', 'EXPLAIN ANALYZE SELECT …', 'Seq Scan on orders  (actual time=3104.2)'), say(SQL_REPLY)], 'q') }),
    seedConv('c-readme', { name: '把 README 寫得像人話', slot: 3, chat: true, turns: 6, baggage: 31000, at: Date.now() - 20 * 60000, unreadAt: Date.now() - 3 * 60000,
      items: withIds([user('幫我把 README 寫得像人話'), say('**改好了，開頭三行就講完它是什麼、給誰用、怎麼開始。**原本的安裝步驟移到後面。')], 'r') }),
    seedConv('c-login', { name: '登入改成 email 連結', slot: 4, chat: false, cwd: project('members'), turns: 86, baggage: 188000, at: Date.now() - 5 * HOUR,
      receipt: { goal: '登入改成 email 連結，不用密碼', ok: 3, n: 3, workMs: 52 * 60000, acts: 2, at: Date.now() - HOUR },
      items: withIds([user('把登入改成用 email 連結，不要密碼'), say('**做完了，舊的密碼登入還留著當備用。**寄信走原本的寄信服務，連結 15 分鐘失效。')], 'l') }),
  ]);
  const waits = flavour !== 'waits' ? {} : Object.fromEntries([
    seedConv('c-plan', { name: '課程頁改版', slot: 5, chat: true, turns: 2, baggage: 9000, at: Date.now() - HOUR,
      items: withIds([user('課程頁太長了'), say('我打算分三步：先收合目錄，再拆頁，最後改連結。\n\n照這樣做嗎？')], 'p') }),
    seedConv('c-push', { name: '新文章', slot: 6, chat: true, turns: 2, baggage: 9000, at: Date.now() - HOUR,
      items: withIds([user('寫一篇新文章'), say('文章寫好了，圖也放了。\n\n要我現在推上線嗎？')], 'h') }),
  ]);
  const typeOnly = Object.fromEntries([seedConv('c-type', { name: '首頁要不要加快取', slot: 0, chat: true, turns: 3, baggage: 21000,
    items: withIds([user('首頁每次都查資料庫，要不要加快取？加在哪一層'), say(TYPE_REPLY)], 't') })]);
  const outputOnly = Object.fromEntries([seedConv('c-output', { name: '工具印出來的東西', slot: 0, chat: false, cwd: project('webshop'), turns: 1, baggage: 21000, items: outputItems() })]);
  const timesOnly = Object.fromEntries([seedConv('c-times', { name: '部署一直失敗', slot: 0, chat: false, cwd: project('webshop'), turns: 4, baggage: 21000, items: timedItems() })]);
  const handOnly = Object.fromEntries([seedConv('c-hand', { name: '圖片怎麼不見了', slot: 2, chat: false, cwd: project('webshop'), turns: 1, baggage: 21000,
    items: [{ ...user('文章裡的圖怎麼不見了'), id: 'i1-1', era: 0 }, { ...say(HAND_REPLY), id: 'i1-2', era: 0 }] })]);
  fs.writeFileSync(path.join(dataDir, 'workspace.json'), JSON.stringify(flavour === 'type'
    ? { tiles: ['c-type'], focus: 'c-type', full: false, workDir: home, convs: typeOnly }
    : flavour === 'hand' ? { tiles: ['c-hand'], focus: 'c-hand', full: false, workDir: home, convs: handOnly }
    : flavour === 'times' ? { tiles: ['c-times'], focus: 'c-times', full: false, workDir: home, convs: timesOnly }
    : flavour === 'output' ? { tiles: ['c-output'], focus: 'c-output', full: false, workDir: home, convs: outputOnly }
    : { tiles: ['c-web', 'c-sse', 'c-sql'].concat(Object.keys(waits)), focus: 'c-web', full: false, workDir: home, convs: { ...convs, ...waits } }));
}

if (flavour === 'accounts') {
  fs.writeFileSync(path.join(dataDir, 'accounts.json'), JSON.stringify({ auto: true, prefer: 'main', list: [
    { id: 'main', loggedIn: true, email: 'first@example.com', plan: 'max', spentUntil: Date.now() + 118 * HOUR },
    { id: 'a-00000002', loggedIn: true, email: 'second@example.com', plan: 'pro' }] }));
}

const names = flavour === 'solo' ? [] : ['codex', 'agy'];
const app = create({
  dataDir,
  relayAt: 250000,
  spawnClaude: fakeClaude,
  // 巡航's small model: what offers to look at more is over, anything else asks first.
  cruiseAsk: async (prompt) => { await new Promise((resolve) => setTimeout(resolve, 900));
    return JSON.stringify(/順便/.test(prompt) ? { verdict: 'done', result: '加了索引，月報從 3.1 秒變 0.04 秒', ask: '要不要順便檢查另外兩個報表？' } : /SSE/.test(prompt) ? { verdict: 'done', result: '用 SSE 就好，不需要 WebSocket', ask: '' } : { verdict: 'waiting', result: '', ask: '要先動手嗎？' }); },
  checkClaude: async () => (flavour === 'missing' || flavour === 'login' ? flavour : 'ok'),
  detectModels: async () => ({ names, ask: sideAnswer }),
  sessions: { list: async () => SESSIONS, load: async () => null },
  // Canned: the Claude really running in this machine's terminals is not the demo's, and would be counted at work in the bar.
  running: NOTHING_RUNNING,
  // Canned as well: what the 背景 panel shows (lib/background.js).
  background: { list: async () => DEMO_BACKGROUND, act: async () => ({ ok: true }) },
  takeover: NO_TAKEOVER,
  projects: { list: async () => (flavour === 'empty' ? [] : PROJECTS) },
});

const DEMO_BACKGROUND = {
  programs: [
    { kind: 'program', key: 'p4498', pid: 4498, started: 1, self: true, name: 'Flaude', cmd: 'node server.js', cwd: path.join(os.homedir(), 'code', 'flaude'), ports: [4498], cpu: 0.4, mem: 80e6, up: 7200, paused: false, count: 1 },
    { kind: 'program', key: 'p5173', pid: 5173, started: 2, self: false, name: 'vite · webshop', cmd: 'node node_modules/.bin/vite', cwd: path.join(os.homedir(), 'code', 'webshop'), ports: [5173], cpu: 1.2, mem: 210e6, up: 3 * 3600, paused: false, count: 3 },
    { kind: 'program', key: 'p8000', pid: 8000, started: 3, self: false, name: 'worker.py · reports', cmd: 'python3 worker.py', cwd: path.join(os.homedir(), 'code', 'reports'), ports: [], cpu: 34, mem: 1.4e9, up: 40 * 60, paused: false, count: 1 },
    { kind: 'program', key: 'p9000', pid: 9000, started: 4, self: false, name: 'http.server · notes', cmd: 'python3 -m http.server 9000', cwd: path.join(os.homedir(), 'code', 'notes'), ports: [9000], cpu: 0, mem: 20e6, up: 2 * 86400, paused: true, count: 1 },
  ],
  services: [
    { kind: 'service', key: 'sbackup.service', unit: 'backup.service', name: 'backup', what: '每晚備份 ~/code', mine: true, active: true, state: 'running', failed: false, pid: 700, up: 5 * 86400, paused: false, cpu: 0, mem: 12e6 },
    { kind: 'service', key: 'ssync.service', unit: 'sync.service', name: 'sync', what: '同步筆記', mine: true, active: false, state: 'dead', failed: false, pid: 0, up: 0, paused: false, cpu: 0, mem: 0 },
    { kind: 'service', key: 'swhisper.service', unit: 'whisper.service', name: 'whisper', what: '語音輸入', mine: false, active: true, state: 'running', failed: false, pid: 710, up: 5 * 86400, paused: false, cpu: 0.3, mem: 90e6 },
  ],
};

const SESSIONS = [
  { id: '22222222-2222-4222-8222-222222222222', title: '終端機裡開的那場：圖片壓縮', cwd: path.join(os.homedir(), 'code', 'reports'), at: Date.now() - 26 * HOUR, turns: 12, baggage: 68000, level: 'ok', said: '這個 SQL 為什麼跑三秒', reply: '慢在少一個索引。' },
  { id: '33333333-3333-4333-8333-333333333333', title: '週報草稿', cwd: path.join(os.homedir(), 'code', 'notes'), at: Date.now() - 3 * 24 * HOUR, turns: 31, baggage: 371000, level: 'red', said: '再短一點', reply: '好，砍到一百字以內了。' },
];

http.createServer(app.handler).listen(port, '127.0.0.1', () => {
  process.stdout.write(`flaude demo: http://127.0.0.1:${port}\n`);
});
