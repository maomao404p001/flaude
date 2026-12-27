/**
 * 健檢: the projects worked on, and three checks the person can order on any of them at once — 資安, 體驗快, 結構.
 * Each order waits in a queue (kept in the data folder) and runs as a piece of work handed over (lib/job.js) in a
 * conversation of its own, out of sight: a few at a time, one per project, none while the subscription's 5-hour
 * window is nearly spent. What came of each is read off those conversations, so nothing else is kept.
 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const Face = require('../public/checkface.js');
const { createSelfCopy } = require('./selfcopy');
const { createAudit, headOf } = require('./audit');
const { baseName } = require('./projects');
const { SCOUTS } = require('./hands');

// On the branch it is on: 全收 pushes that branch (lib/harvest.js), and a branch of its own would not go live.
const COMMIT = '測試全綠才 commit，就 commit 在現在這個分支上，不要開新分支、不要切換分支；不要 push、不要部署、不要動線上的資料庫或設定。';
// Every report ends with a card for Jeff in plain words (public/checkface.js cardOf): 全收 shows it as the project goes up.
const CARD = '回報的最後一段寫給 Jeff 看的白話卡，固定三行、不用術語：\n給 Jeff\n改了什麼：（一句話，他聽得懂的）\n感覺得到：（用的人會發現什麼不同，例如快了幾秒；沒有就寫「沒有感覺，是…」）\n要你做：（他要親手做的事，例如到哪裡貼哪段 SQL、改哪個設定；沒有就寫「不用」）';
// The best model thinks, cheaper ones do (lib/hands.js). The finding is spread out, the changing is not: one writer at a time.
const SPREAD = `分工：你負責想、判斷、難的修改和最後的回報。${SCOUTS}；每一類問題開一個，平行跑，它說的你核對過才算。`
  + '決定好要怎麼改的一般修改交給 maker，一次只開一個，做完你看 diff，不對就自己改；commit 由你做。不要開別種 agent（這台沒有 scout、maker 的話，用一般的 agent，model 各填 haiku、sonnet）。也照 other-models 的規則請 codex、agy 給第二意見。';
/** The model a check starts on: its own share of the subscription; spent, the tile goes on with opus (lib/pickers.js limitHop). */
const FIRST_MODEL = 'fable';
// Where every project's page of the introduction site is: a 官網 check changes it.
const SITE_DIR = path.join(os.homedir(), 'Desktop', 'code', 'jeffrey0117.github.io');
// The technical blog (EverNote): a 寫文章 check puts its articles there, and 全收 pushing it puts them online.
const BLOG_DIR = path.join(os.homedir(), 'Desktop', 'code', 'Evernote');
// The folder besides its project's that a check commits in: the reviewer looks there, 全收 pushes it.
const SHARED = { site: SITE_DIR, post: BLOG_DIR };
// 狂燒: every check thinks hardest and spreads into many agents. Fewer get done on the same share, each goes deeper.
const BURN_EFFORT = 'max';
const BURN = 'ultracode。這次放手燒：開一群 scout 平行把每個方向都查透、互相交叉檢查，寧可多做多驗，不要省。\n\n';
const SENTENCES = {
  security: '資安健檢：檢查這個專案的資安。先讀 .repo 和 CLAUDE.md，弄清楚它是什麼、怎麼跑。找出：寫死的金鑰或密碼、沒驗身分或沒查權限的 API、'
      + 'SQL 或指令注入、XSS、沒限流的登入與寄信、沒檢查的上傳、會洩漏資料的錯誤訊息、有已知漏洞的套件（npm audit）。嚴重和高風險的直接修掉，'
      + `每一個都補測試，而且把修正還原時測試要會紅；中低風險的列出來，不修。${COMMIT}做完逐條寫找到什麼、修了什麼、證據。`,
  speed: '體驗快健檢：讓用的人覺得這個專案更快。先讀 .repo，弄清楚它是哪一種（網站、Electron 桌面工具、API、其他）。先量再改：改之前和改之後'
      + '都要有數字（載入時間、啟動時間、記憶體、打包大小、按鍵到畫面），寫在結果裡。照種類挑做法：Electron 常駐工具套 doorbell-kit（常駐的換成小門鈴，'
      + 'Electron 用到才開）；網站逐頁判斷它是不是其實只是一個檔案，是的話改成一包檔案，有伺服器的照 app.js／server.js 的約定拆開；其他常見的：'
      + `圖片與字型瘦身、拿掉沒用的套件、慢的查詢加索引、首頁不急的東西延後載。挑效益最大的兩三項做，不要全面翻修。${COMMIT}`,
  structure: '結構健檢：讓這個專案更好改。先讀 .repo。找出：超過 800 行的檔、超過 50 行的函式、超過 4 層的巢狀、重複的程式、沒在用的程式和套件、'
      + '寫死的路徑和設定、該用現成 kit 卻自己寫的部分。挑影響最大的幾處重構，行為不能變：要動的地方先確認有測試蓋住，沒有就先補。'
      + `${COMMIT}做完寫動了哪些地方、為什麼、前後行數。`,
  upgrade: '升級健檢：把這個專案依賴的東西升上去。先讀 .repo。列出過期的套件（npm outdated）、有安全更新的套件、框架與執行環境'
    + '（Node、Electron、Next、Vite…）的大版本。有安全更新的先升；一次升一個，每升一個就跑測試和建置，壞了就退回那一個並寫下卡在哪。'
    + `不要換掉框架本身。${COMMIT}做完列出升了哪些（舊版 → 新版）、哪些沒升、為什麼。`,
  readme: 'README 健檢：讓 README 說的是這個專案現在的樣子。先讀 .repo，再對照程式碼：功能、安裝與執行、設定、指令、截圖，'
    + '過時的改掉、缺的補上、已經不存在的刪掉；每一句都要在程式碼裡查得到。有 README.zh-TW.md 就兩份一起改。.repo 跟現況不符也一起改。'
    + `能跑起來的話用 agent-browser 或截圖換上現在的畫面。${COMMIT}做完列出改了哪幾段、為什麼。`,
  site: `官網健檢：這個專案在介紹站 ${SITE_DIR} 的那一頁（沒有就做一頁）。照那個 repo 現有的頁面寫法：`
    + '共用 assets/site.css、每頁一個這個專案專屬的主視覺物件、內容一律從程式碼查證、數字標「數字截至」日期、不寫使用者數或星數；'
    + '公開的 repo 不准出現私人網域、IP、金鑰，私人 repo 寫「原始碼未公開」。首頁總覽也要有它。改在介紹站那個 repo 裡，測試或 build 過了就 commit，'
    + '不要 push（push 就上線）、不要改這個專案的 GitHub 設定。做完寫這頁在哪個檔、寫了什麼、哪些事實是從哪裡查到的。',
  pack: '打包健檢：讓這個專案能乾淨地打包出來。先讀 .repo 和 package.json，看它怎麼出貨：Electron 跑安裝檔的打包、網站跑正式 build、套件跑 npm pack、'
    + '其他照它自己的方式。打包要是壞了就修到好；看打出來的東西多大、塞了什麼不該塞的（原始碼地圖、測試、node_modules 裡用不到的、.env），能瘦就瘦。'
    + `一次只打包一次，打包很吃電腦，不要平行打包。${COMMIT}做完寫怎麼打包、打出來在哪、多大（改前 → 改後）。`,
  copy: '行銷健檢：替這個專案準備拿出去講的素材，放在 docs/marketing/ 裡，只是草稿，不發佈到任何地方。先讀 .repo、README、程式碼，真的把它跑起來看。'
    + '要有：它是什麼、給誰用的一句話（3 到 5 個版本）；一篇介紹文章的草稿（真實用法帶著走，不吹、不承諾信任或隱私）；'
    + '用 agent-browser 或程式本身截的使用畫面（docs/marketing/shots/）；會在哪裡被找到、可以從哪裡開始讓人看到的幾個方向。'
    + '文案句子 Jeff 會自己改，給短、有自信、不求人的草稿就好，不要一次量產。'
    + `${COMMIT}做完列出放了哪些檔、每份是什麼。`,
  fix: '修理：找出這個專案真的在出的錯，修掉。先讀 .repo。用 x1_status 給這個專案的資料夾路徑，看線上有沒有在回應、最近的錯誤（5xx）和 stderr；'
    + '再跑一次全部測試。只修程式碼裡找得到原因的錯：例外、5xx、紅掉的測試、stderr 裡一再出現的錯。每修一個就補一個重現它的回歸測試（把修正還原要會紅）。'
    + '「沒在回應」不一定是壞了：服務可能跑在另一台電腦，看不出原因就寫下來，不要亂改。401、403 這種正常的拒絕不是錯。'
    + `什麼都沒找到就直接回報「沒事」，不要為了改而改。${COMMIT}做完逐條寫看到什麼錯、原因、怎麼修、證據。`,
  post: `寫文章：把這個專案最近值得講的改動寫成技術文章，放上技術部落格 ${BLOG_DIR}。先讀 .repo，再看 git log 和 diff（最近一兩個月的 commit），`
    + '挑 2 到 4 個真的有觀念可講的改動（一個 bug 怎麼抓到的、一個設計為什麼這樣做、一個效能數字怎麼來的），每個寫一篇，不要湊數，沒東西可講就寫 0 篇並說明。'
    + '照 walkthrough skill 的做法與 house style 做：每篇一頁自包的互動 HTML（先玩一次、逐段拆、怎麼確認真的對），用部落格的 scripts/add-walkthrough.cjs 落地，'
    + 'slug 用這個專案名開頭以免撞名，寫之前先看 public/w/ 裡有沒有寫過同一件事。內容全部從程式碼與 commit 查證，不杜撰；公開的部落格不准出現金鑰、私人網域、IP、還沒修的攻擊細節。'
    + '別的專案的寫文章可能同時在同一個部落格寫別篇：確認建得起來用 npx astro build --outDir 加上系統暫存資料夾裡你自己的一個資料夾，不要跑 npm run build（共用的 dist 會互踩）；'
    + 'build 過了才 commit，只 git add 你這幾篇的檔案（碰到 index.lock 就等幾秒再試），commit 訊息一律用「post(<這個專案的資料夾名>): 標題」開頭，審查員靠它認出哪些是你的；'
    + '不要 push（walkthrough skill 說寫完就推，這裡不照做：全收會在審查員看過之後推，推了就上線）、不要改這個專案本身的程式。做完逐篇列出標題、網址 https://jeffrey0117.github.io/EverNote/w/<slug>/、講了什麼觀念。',
  guide: '使用說明：替這個專案做一份給人看的使用說明包，放在 docs/guide/。README 和 .repo 是給開發者和 AI 看的，這份是給第一次用的人看的：'
    + '不寫程式碼、不用術語，像跟朋友講怎麼用。先讀 .repo、README、程式碼，真的把它跑起來用一遍（網站和 Electron 用 agent-browser，指令工具就實際跑）。'
    + '做一頁自包的 docs/guide/index.html（照著讀就會用：這是什麼、能幫你做什麼、怎麼打開、第一次用跟著做的幾步、每個功能怎麼用、快捷鍵、常見問題與卡住怎麼辦），'
    + '每一步配真的截圖（docs/guide/shots/），再附一份同樣內容的 docs/guide/README.md。內容一律照現在程式真的會做的寫，查不到的不寫；'
    + '不寫使用者數、不承諾信任或隱私；公開的 repo 不准出現私人網域、IP、金鑰。已經有就對照現在的程式更新。'
    + `${COMMIT}做完列出放了哪些檔、說明涵蓋哪些功能、哪些功能沒寫進去和原因。`,
  tests: '測試健檢：替這個專案補上真正有用的測試。先讀 .repo 和現有的測試，跑一次全部測試當基準（有覆蓋率工具就順便量）。'
    + '找出最重要、最常壞、還沒被測到的行為（登入、付錢、存檔、上傳、資料轉換、會被很多地方用到的函式），挑影響最大的補，不追數字。'
    + '每個新測試都要真的抓得到錯：把被測的程式暫時改壞，測試要會紅，改回來會綠。沒有測試框架的就用專案語言內建的（node:test、pytest）。'
    + '補測試時找到的 bug 修掉，修正和它的測試一起 commit。'
    + `${COMMIT}做完寫補了哪些測試、測的是什麼、測試數量與覆蓋率前 → 後、抓到哪些 bug。`,
};
// What a check's last answer began with, as its result beside the project.
const SAID_MAX = 400;
// How much of a README is looked through for its first paragraph.
const ABOUT_READ = 20000;
// Checks that touch something shared by every project, or load the machine heavily: one of each at a time over all of them.
const SOLO = ['site', 'pack'];
const CHECKS = Face.CHECKS.map((one) => ({ ...one, sentence: `${SENTENCES[one.kind]}${SPREAD}${CARD}` }));
const KINDS = CHECKS.map((one) => one.kind);
/** Checks at work at once, across projects; one project has one at a time, as they work in the same folder. */
// As many at once as burn the subscription well without the machine choking: each is a claude with its agents.
const MAX_RUNNING = 6;
// A check at work with nothing going on this long has stopped by itself.
const STALL_MS = 10 * 60 * 1000;
/** The 5-hour window this full (percent): nothing new starts until it resets. */
const QUOTA_STOP = 90;
/** The week's window this full (percent): checks stop, what is left is the person's own. */
const WEEK_STOP = 95;
/** Projects last worked on this long ago are left off the list, unless a check was ever ordered on them. */
const RECENT_MS = 30 * 24 * 3600 * 1000;
const TICK_MS = 30000;
// How long a check started under 狂燒 keeps its folder hot: long enough for it, its fixes and its resumes.
const HOT_MS = 12 * 3600 * 1000;
// A check stopped at 等你 without asking anything: after this long, told to go on by itself, at most NUDGE_MAX times a run.
const NUDGE_AFTER_MS = 60 * 1000;
const NUDGE_MAX = 2;
// Said to a check at work that stood still with nothing cut to say again.
const GO_ON = '繼續做完這個健檢。全部做完時，最後寫「做完：」逐條對照做完是（✓ 或 ✗ 加證據），再寫給 Jeff 的三行白話卡。';
const GO_ON_AUDIT = '額度恢復了，繼續審查。審完照原來的格式，最後一段寫「審查：過」或「審查：不過」和要修的問題。';
const NUDGE = '你停下來了，但沒有問我任何問題，所以不用等我。還沒做完就繼續動手；做完了就照格式寫「做完：」逐條對照做完是（✓ 或 ✗ 加證據），最後寫給 Jeff 的三行白話卡。只有收不回的事（push、部署、動線上資料、花錢）才停下來問我，問的時候最後一行寫成問句。';

/** Whether an answer asks the person something: a question at its end, or words that ask for their say. */
function asksPerson(text) {
  const lines = String(text || '').split(/\r?\n/).map((line) => line.replace(/[*_`#>]+/g, '').trim()).filter(Boolean);
  const end = lines[lines.length - 1] || '';
  const tail = lines.slice(-3).join('\n');
  return /[？?]\s*[)）]?\s*$/.test(end) || /要不要|要我|你決定|告訴我|回覆我|等你決定|請你/.test(tail);
}
// 巡邏: 修理 ordered by itself on every project listed, once this often; looked for this often, and only while nothing waits.
const PATROL_MS = 24 * 3600 * 1000;
const PATROL_LOOK_MS = 10 * 60 * 1000;
const REPO_LOOK_MS = 10 * 60 * 1000;

// Where a conversation is had and nothing is built: the temp folder itself, the desktop app's scratch folders.
const THROWAWAY = /[\\/]AppData[\\/]Local[\\/]Temp[\\/]?$|[\\/]scratch-workspaces[\\/]/i;
// CloudPipe's copies of a project, deployed from git: the work is done in the project's own folder.
const DEPLOY_COPY = /[\\/](workhub|cloudpipe[\\/]projects)[\\/]/i;
// One folder however it is written: 「C:\\code\\duk」, 「c:/code/x/../duk/」.
const dirKey = (dir) => path.resolve(String(dir || '')).replace(/[\\/]+$/, '').toLowerCase();
const sameDir = (a, b) => dirKey(a) === dirKey(b);
const labelOf = (kind) => (CHECKS.find((one) => one.kind === kind) || {}).label || kind;

const { readOrder } = Face;

/** Where one check of one conversation stands: running, waiting on the person, to be taken, taken, or let go. */
function stateOf(row) {
  if (row.job) return row.job.state === 'run' ? 'run' : row.job.state;
  if (row.receipt) return 'taken';
  return 'ended';
}

/** A check at work spends the subscription: running and not stopped to ask. */
// A reviewer at work spends it too (lib/audit.js).
const spending = (row) => Boolean(row.check || row.audit) && Boolean(row.job) && row.job.state === 'run';
// 寫文章 goes in a lane of its own: it changes nothing in its project and builds little, so it runs beside the rest, POST_MAX at once.
const POST_MAX = 4;
const laneOf = (kind) => (kind === 'post' ? 'post' : 'main');
const inLane = (lane) => (row) => spending(row) && laneOf(row.check && row.check.kind) === lane;
const fullOf = (rows) => ({ main: rows.filter(inLane('main')).length >= MAX_RUNNING, post: rows.filter(inLane('post')).length >= POST_MAX });

/**
 * Each project (a git repository, once each, not a deployed copy), with the last of each check ordered on it.
 * listed: shown before anything is looked for — pinned, worked on this month, or ever checked; the rest are found by name.
 * @param {Array<{cwd:string, name:string, at:number, home?:boolean}>} projects most recent first
 * @param {object[]} rows the list's conversations; those with `check` are checks
 * @param {Array<{cwd:string, kind:string}>} queue
 * @param {{pinned?:string[], isRepo?:(cwd:string)=>boolean}} [opts]
 */
function projectsOf(projects, rows, queue, now, { pinned = [], isRepo = () => true, auditOf = () => null } = {}) {
  const checked = rows.filter((row) => row.check && row.cwd);
  const seen = new Set();
  const usable = projects.filter((one) => !one.home && !THROWAWAY.test(one.cwd) && !DEPLOY_COPY.test(one.cwd) && isRepo(one.cwd))
    .filter((one) => { const key = dirKey(one.cwd); if (seen.has(key)) return false; seen.add(key); return true; });
  const described = usable.map((one) => {
    const mine = checked.filter((row) => sameDir(row.cwd, one.cwd));
    const checks = Object.fromEntries(KINDS.map((kind) => {
      const last = mine.filter((row) => row.check.kind === kind).sort((a, b) => (b.check.at || 0) - (a.check.at || 0))[0];
      const receipt = last && last.receipt;
      const done = last && last.job && Array.isArray(last.job.done) ? last.job.done : null;
      return [kind, last ? { state: stateOf(last), id: last.id, at: last.check.at || 0, since: last.job ? last.job.since || 0 : 0, steps: last.job ? last.job.steps || 0 : 0, step: last.job && last.job.state === 'run' ? last.job.step || '' : '',
        said: ['review', 'taken', 'ended'].includes(stateOf(last)) ? String(last.reply || '').slice(0, SAID_MAX) : '',
        ok: receipt ? receipt.ok : done ? done.filter((row) => row.ok).length : 0, n: receipt ? receipt.n : done ? done.length : 0,
        // Looked over by the reviewer: run, ok, fail… (lib/audit.js); none for one begun before there was a reviewer.
        ...(last.check.base && stateOf(last) === 'review' && auditOf(last.id) ? { audit: auditOf(last.id) } : {}) } : null];
    }));
    const queued = queue.filter((order) => sameDir(order.cwd, one.cwd)).map((order) => order.kind);
    const pin = pinned.some((dir) => sameDir(dir, one.cwd));
    const listed = pin || (now - (one.at || 0)) < RECENT_MS || mine.length > 0 || queued.length > 0;
    return { cwd: one.cwd, name: one.name, at: one.at || 0, checks, queued, pinned: pin, listed };
  });
  // Pinned first, each part in the order it came (the most recently worked on first).
  return described.filter((one) => one.pinned).concat(described.filter((one) => !one.pinned));
}

/** A check row as its project's: one on Flaude itself sits in a copy, and says whose it is (lib/selfcopy.js). */
const asProject = (row) => (row && row.check && row.check.project ? { ...row, cwd: row.check.project, copy: row.cwd } : row);

/** Why nothing more starts now: '' when something may. */
function holdOf(rows, limits) {
  // The account checks run on is spent or signed out (lib/accounts.js): they do not go on to the next one.
  if (limits && limits.rest) return `${limits.rest}，健檢不換帳號，等它好了再接著跑`;
  const five = ((limits && limits.windows) || []).find((one) => one.name === 'five_hour');
  if (five && (five.out || five.used >= QUOTA_STOP)) return `5 小時額度用了 ${five.used}%，等它重置再接著跑`;
  // The week's share kept for the person: checks spending it all would leave days with no Claude at all.
  const week = ((limits && limits.windows) || []).find((one) => one.name === 'seven_day');
  if (week && (week.out || week.used >= WEEK_STOP)) return `本週額度用了 ${week.used}%，留給你自己用，等它重置再接著跑`;
  if (rows.filter(inLane('main')).length >= MAX_RUNNING) return `同時最多跑 ${MAX_RUNNING} 個`;
  return '';
}

/** Nothing can run at all: a check begun already is not told to go on until this is over. */
const spentOut = (limits) => Boolean(limits && (limits.rest || (limits.windows || []).some((one) => one.out)));

/**
 * A check holds its folder while it is at work or stopped to ask: the person's answer sets it working there again, and
 * a second check beside it would mix their changes. Done (待收) it lets go — its work is committed, and a night of
 * checks would otherwise stop at the first one done on each project until the morning.
 */
// Done but still being looked over (or fixed after it) it holds on too: the reviewer counts the folder's commits as its.
const holding = (row) => Boolean(row.check) && Boolean(row.job) && (row.job.state === 'run' || row.job.state === 'wait'
  || (row.job.state === 'review' && row.audited === false && row.auditState !== 'fail'));

/** The first order that may start: no check holds its project. -1 when none. */
/** The first paragraph of prose in a README: past the title, badges, pictures and links. */
function firstParagraph(markdown) {
  const blocks = String(markdown).slice(0, ABOUT_READ).replace(/\r/g, '').replace(/<[^<>]*>/g, '').split(/\n\s*\n/).map((block) => block.trim());
  const prose = blocks.find((block) => block && !/^(#|!\[|\[!\[|```|\||>|-{3,}|\*{3,})/.test(block) && /[\u4e00-\u9fff]|[a-z]{3,}/i.test(block.replace(/\[[^\]]*\]\([^)]*\)/g, '')));
  return prose ? prose.replace(/\s*\n\s*/g, ' ').slice(0, SAID_MAX) : '';
}

function readAbout(cwd) {
  for (const name of ['README.zh-TW.md', 'README.md', 'readme.md']) {
    try { const text = firstParagraph(fs.readFileSync(path.join(cwd, name), 'utf8')); if (text) return text; } catch { /* the next one */ }
  }
  try { return String(JSON.parse(fs.readFileSync(path.join(cwd, '.repo'), 'utf8')).what || '').slice(0, SAID_MAX); } catch { return ''; }
}

// The folders a check changes: its project's, and for 官網 the introduction site's too.
// 寫文章 changes nothing in its project, and its articles are files of their own in the blog: it holds no folder.
const placesOf = (kind, cwd) => (kind === 'site' ? [cwd, SITE_DIR] : kind === 'post' ? [] : [cwd]);

function nextOf(queue, rows, may = () => true) {
  return queue.findIndex((order) => may(order) && !rows.some((row) => holding(row) && (
    placesOf(row.check.kind, row.cwd).some((dir) => placesOf(order.kind, order.cwd).some((other) => sameDir(dir, other)))
    // Not done with yet (at work, or stopped to ask and to be answered): the shared thing is still its.
    || (SOLO.includes(order.kind) && row.check.kind === order.kind && (row.job.state === 'run' || row.job.state === 'wait')))));
}

/**
 * @param {{workspace:object, projects:{list:()=>Promise<object[]>}, dataDir:string, limits:()=>object|null, checkFolder:(cwd:string)=>Promise<object>, now?:()=>number}} deps
 */
function createChecks({ workspace, projects, dataDir, limits, checkFolder, now = Date.now, isRepo: givenIsRepo = null, selfDir = path.resolve(__dirname, '..'), selfCopy = null, head = headOf, patrolDefault = true }) {
  // A check that says it is done is looked over by another claude before it counts (lib/audit.js).
  const audit = createAudit({ workspace, dataDir, model: FIRST_MODEL, labelOf, now, head });
  // A check on Flaude itself works in a copy (lib/selfcopy.js).
  const copies = selfCopy || createSelfCopy({ root: selfDir, dataDir, now });
  const file = path.join(dataDir, 'checks.json');
  let queue = [];
  let pinned = [];
  // On unless the person turned it off.
  let patrol = patrolDefault;
  let burn = false;
  // Folders a check was started in while 狂燒 was on: its claude starts with the most effort (app.js startWith).
  let hot = {};
  let patrolled = 0;
  // When 巡邏 last ordered 修理 on each project (by its folder): once a day, whatever became of that order.
  let patrolAt = {};
  try {
    const got = JSON.parse(fs.readFileSync(file, 'utf8'));
    queue = Array.isArray(got.queue) ? got.queue.filter((one) => one && KINDS.includes(one.kind) && typeof one.cwd === 'string') : [];
    pinned = Array.isArray(got.pinned) ? got.pinned.filter((one) => typeof one === 'string') : [];
    patrol = typeof got.patrol === 'boolean' ? got.patrol : patrolDefault;
    burn = got.burn === true;
    hot = got.hot && typeof got.hot === 'object' ? got.hot : {};
    patrolAt = got.patrolAt && typeof got.patrolAt === 'object' ? got.patrolAt : {};
  } catch { queue = []; }
  // Whether a folder is a git repository, looked at once a run: the list asks every few seconds.
  // Looked at again after a while: a folder made a repository since shows up without a restart.
  const repos = new Map();
  const isRepo = givenIsRepo || ((cwd) => {
    const key = dirKey(cwd);
    const known = repos.get(key);
    if (known && now() - known.at < REPO_LOOK_MS) return known.is;
    const is = fs.existsSync(path.join(cwd, '.git'));
    repos.set(key, { is, at: now() });
    return is;
  });
  // What a project is, in a paragraph: the first of its README (the Chinese one first), else its .repo; read once a while.
  const abouts = new Map();
  function aboutOf(cwd) {
    const key = dirKey(cwd);
    const known = abouts.get(key);
    if (known && now() - known.at < REPO_LOOK_MS) return known.text;
    const text = readAbout(cwd);
    abouts.set(key, { text, at: now() });
    return text;
  }
  let ticking = false;

  function save() {
    try { fs.mkdirSync(dataDir, { recursive: true }); fs.writeFileSync(file, JSON.stringify({ queue, pinned, patrol, patrolAt, burn, hot })); } catch { /* kept for this run only */ }
  }

  // A check on Flaude works in a copy of it, and is its project's all the same.
  // audited: whether a check done may be taken and pushed (lib/harvest.js reads it).
  const rowsNow = async () => (await workspace.list()).rows.map(asProject).map((row) => (row.check ? { ...row, audited: audit.passed(row), auditState: audit.stateOf(row.id) } : row));

  async function list() {
    const rows = await rowsNow();
    // The projects Flaude knows are the most recent ones: a pinned, queued or checked one older than those is added back.
    const known = await projects.list();
    const kept = pinned.concat(queue.map((one) => one.cwd), rows.filter((row) => row.check && row.cwd).map((row) => row.cwd));
    const missing = kept.filter((cwd, i) => !known.some((one) => sameDir(one.cwd, cwd)) && kept.findIndex((other) => sameDir(other, cwd)) === i)
      .map((cwd) => ({ cwd, name: baseName(cwd), at: 0 }));
    const listing = projectsOf(known.concat(missing), rows, queue, now(), { pinned, isRepo, auditOf: (id) => (audit.stateOf(id) ? { state: audit.stateOf(id), note: audit.noteOf(id) } : { state: 'run', note: '' }) }).map((one) => (one.listed ? { ...one, about: aboutOf(one.cwd) } : one));
    return { projects: listing, queued: queue.length, patrol, burn,
      running: rows.filter(spending).length, hold: queue.length ? holdOf(rows, limits()) : '', checks: CHECKS.map(({ kind, key, label }) => ({ kind, key, label })) };
  }

  /** Orders the checks on the projects; one already waiting or at work is not ordered twice. */
  async function order({ cwds, kinds, front = false }) {
    if (!Array.isArray(cwds) || !cwds.length || !Array.isArray(kinds) || !kinds.length) return { error: '要選專案和健檢（打號碼，或打全幹）' };
    if (kinds.some((kind) => !KINDS.includes(kind)) || cwds.some((cwd) => typeof cwd !== 'string' || !cwd)) return { error: '健檢或專案不對' };
    const rows = await rowsNow();
    const busy = (cwd, kind) => queue.some((one) => sameDir(one.cwd, cwd) && one.kind === kind)
      || rows.some((row) => row.check && row.check.kind === kind && sameDir(row.cwd, cwd) && row.job && (row.job.state === 'run' || row.job.state === 'wait'));
    const added = [];
    const already = (cwd, kind) => busy(cwd, kind) || added.some((one) => sameDir(one.cwd, cwd) && one.kind === kind);
    for (const asked of cwds) {
      const folder = await checkFolder(asked);
      if (folder && folder.error) return { error: `${asked}：${folder.error}` };
      // The folder as it is on disk, so two spellings of one project are one project.
      const cwd = (folder && folder.value) || asked;
      for (const kind of kinds) if (!already(cwd, kind)) added.push({ cwd, kind, at: now() });
    }
    // What the person orders goes before what 巡邏 ordered by itself.
    // Asked for first: ahead of all that waits.
    queue = front ? added.concat(queue) : queue.filter((one) => !one.patrol).concat(added, queue.filter((one) => one.patrol));
    save();
    await tick();
    return { ok: true, added: added.length, queued: queue.length };
  }

  /** Starts what may start now. */
  // A check whose round a restart cut off, or that has stood still at work for STALL_MS (its claude ended before it
  // began), says its sentence again, once a run of Flaude: else it stands at work for ever and holds its project.
  // When each was last set going again: once a stall, again only after it stood still as long once more.
  let resumed = new Map();
  const stalled = (row) => !row.queued && !row.tasks && now() - Math.max(row.at || 0, row.job.since || 0) > STALL_MS;
  // 等你 with nothing asked: Flaude says go on, so a night of checks does not stand waiting for an answer to no question.
  const nudged = new Map();
  function nudgeStill(rows) {
    rows.filter((row) => row.check && !row.spent && row.job && row.job.state === 'wait' && row.mode === 'idle' && now() - (row.at || 0) > NUDGE_AFTER_MS)
      .forEach((row) => {
        const was = nudged.get(row.id) || { at: 0, times: 0 };
        if (was.at === row.at || was.times >= NUDGE_MAX) return;
        const answer = ((workspace.row && workspace.row(row.id)) || {}).answer || row.reply || '';
        if (asksPerson(answer)) return;
        nudged.set(row.id, { at: row.at, times: was.times + 1 });
        Promise.resolve().then(() => workspace.send(row.id, { text: NUDGE })).catch(() => undefined);
      });
  }

  // Stopped as the account was spent, a check or its reviewer: that is back, so it goes on, however often it was nudged.
  // Once a minute at most: said, it takes a moment before the row shows it.
  let wokenAt = new Map();
  function resumeSpent(rows) {
    const room = Math.max(0, MAX_RUNNING - rows.filter(spending).length);
    const back = rows.filter((row) => (row.check || row.audit) && row.spent && row.job && row.mode === 'idle' && !row.queued && now() - (wokenAt.get(row.id) || 0) > NUDGE_AFTER_MS).slice(0, room);
    back.forEach((row) => { wokenAt = new Map([...wokenAt, [row.id, now()]]); Promise.resolve().then(() => workspace.send(row.id, { text: row.audit ? GO_ON_AUDIT : GO_ON })).catch(() => undefined); });
    return back.length;
  }

  function resumeCut(rows) {
    rows.filter((row) => !row.spent && (row.check || row.audit) && row.job && row.job.state === 'run' && row.mode === 'idle' && (row.lost || stalled(row))
      && now() - (resumed.get(row.id) || 0) > STALL_MS)
      .forEach((row) => {
        resumed = new Map([...resumed, [row.id, now()]]);
        // Nothing cut to say again (its last round answered, and then nothing went on, as when the limit was hit): told to go on.
        Promise.resolve().then(() => workspace.resumeCut(row.id))
          .then((done) => (done && done.error && !done.missing ? workspace.send(row.id, { text: GO_ON }) : null)).catch(() => {});
      });
  }

  async function tick() {
    if (ticking) return;
    ticking = true;
    try {
      for (;;) {
        const rows = await rowsNow();
        const out = spentOut(limits());
        const back = out ? 0 : resumeSpent(rows);
        if (!out) { resumeCut(rows); nudgeStill(rows); }
        if (await patrolNow()) continue;
        // As many reviewers as may run beside what runs: they spend the subscription as a check does.
        const quota = holdOf([], limits());
        await audit.step(rows, quota ? 0 : MAX_RUNNING - rows.filter(inLane('main')).length - back, { out });
        // Those set going again count as running from the next look on: nothing new starts beside them before that.
        if (back) return;
        if (!queue.length) return;
        const after = await rowsNow();
        if (holdOf([], limits())) return;
        const full = fullOf(after);
        const at = nextOf(queue, after, (order) => !full[laneOf(order.kind)]);
        if (at === -1) return;
        const next = queue[at];
        queue = queue.filter((_, i) => i !== at);
        save();
        const { label, sentence } = CHECKS.find((one) => one.kind === next.kind);
        const copy = sameDir(next.cwd, selfDir) ? await copies.make(next.kind, after.filter((row) => row.copy).map((row) => row.copy)) : null;
        // No copy to be had: not done on the Flaude running, ever.
        if (copy && copy.error) continue;
        const where = copy ? { cwd: copy.dir, check: { project: next.cwd, branch: copy.branch } } : { cwd: next.cwd, check: {} };
        // Where its commits land, and the commit it starts from: what the reviewer looks at when it is done.
        const dir = SHARED[next.kind] || where.cwd;
        if (burn) hot = { ...hot, [dirKey(where.cwd)]: now() };
        if (burn) save();
        const base = await head(dir);
        workspace.startKept({ cwd: where.cwd, title: `${label}健檢：${baseName(next.cwd)}`, meta: { check: { kind: next.kind, at: now(), ...where.check, ...(base ? { base, dir } : {}) } }, model: FIRST_MODEL },
          { text: `${burn ? BURN : ''}${copy ? `${sentence}${copies.noteOf(copy)}` : sentence}`, job: true });
      }
    } finally {
      ticking = false;
    }
  }

  /** Alt+P on a project: it stays on the list whatever is done in it, or not. */
  async function pin({ cwd, on }) {
    if (typeof cwd !== 'string' || !cwd) return { error: '沒有專案' };
    pinned = pinned.filter((dir) => !sameDir(dir, cwd)).concat(on ? [cwd] : []);
    save();
    return { ok: true, pinned: Boolean(on) };
  }

  /**
   * 巡邏 (the issue bot): while it is on and nothing waits, 修理 is ordered on each project listed whose last one began
   * PATROL_MS ago or never. It finds what is going wrong there (X1's errors, the tests), fixes it, the reviewer looks,
   * 全收 pushes: nobody has to ask.
   */
  async function patrolNow() {
    if (!patrol || queue.length || now() - patrolled < PATROL_LOOK_MS) return 0;
    patrolled = now();
    const { projects: listing } = await list();
    // Worked on lately, or pinned: not every project ever checked. Not one whose 修理 is still at work or not yet taken.
    const due = listing.filter((one) => (one.pinned || now() - (one.at || 0) < RECENT_MS)
      && now() - (patrolAt[dirKey(one.cwd)] || 0) >= PATROL_MS
      && !(one.checks.fix && ['run', 'wait', 'review'].includes(one.checks.fix.state)));
    if (!due.length) return 0;
    patrolAt = { ...patrolAt, ...Object.fromEntries(due.map((one) => [dirKey(one.cwd), now()])) };
    queue = queue.concat(due.map((one) => ({ cwd: one.cwd, kind: 'fix', at: now(), patrol: true })));
    save();
    return due.length;
  }

  /** The 巡邏 switch. */
  async function setPatrol({ on }) {
    patrol = Boolean(on);
    patrolled = 0;
    save();
    return { ok: true, patrol };
  }

  async function cancel({ cwd }) {
    const before = queue.length;
    queue = queue.filter((one) => !sameDir(one.cwd, cwd));
    save();
    return { ok: true, removed: before - queue.length };
  }

  const timer = setInterval(() => { tick().catch(() => undefined); }, TICK_MS);
  if (timer.unref) timer.unref();
  /** 狂燒 on or off: from the next check started. */
  async function setBurn({ on }) {
    burn = Boolean(on);
    save();
    return { ok: true, burn };
  }

  /** The effort a claude starting in this folder is given: the most, for a check started there while 狂燒 was on. */
  const effortFor = (cwd) => (burn && now() - (hot[dirKey(cwd)] || 0) < HOT_MS ? BURN_EFFORT : '');

  return { list, order, pin, cancel, tick, rowsNow, setPatrol, patrolNow, setBurn, effortFor, selfSettings: (cwd) => copies.settingsFor(cwd), stop: () => clearInterval(timer) };
}

module.exports = { POST_MAX, BLOG_DIR, SHARED, BURN, BURN_EFFORT, asksPerson, NUDGE, asProject, CHECKS, KINDS, FIRST_MODEL, SOLO, SITE_DIR, firstParagraph, MAX_RUNNING, STALL_MS, QUOTA_STOP, readOrder, stateOf, projectsOf, holdOf, nextOf, labelOf, createChecks };
