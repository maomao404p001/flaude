/**
 * 審查員: a check that says it is done is looked over by another claude before it counts as done. The reviewer has not
 * seen how the work went, only what came of it: the commits since the check began, the tests, and the check's report.
 * It changes nothing. Passed, the report is the person's to take (and 全收's to push); not passed, what it found goes back
 * to the check to be fixed, and the fix is looked over again. Twice not passed, it stays for the person, marked red.
 * Where each check's review stands is kept in the data folder, by the check conversation's id.
 */
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { baseName } = require('./projects');
const { SCOUTS } = require('./hands');

const GIT_MS = 30000;
// Rounds of review, the first included: past this the check waits for the person, marked not passed.
const ROUNDS = 2;
// How much of the check's report the reviewer is given.
const REPORT_MAX = 4000;
const NOTE_MAX = 300;
// The reviewer's last word on it, at the end of its answer.
const VERDICT = /審查[:：]\s*(不過|沒過|過)/g;

function git(cwd, args) {
  return new Promise((resolve) => {
    execFile('git', args, { cwd, timeout: GIT_MS, windowsHide: true, encoding: 'utf8', env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } },
      (err, out) => resolve({ ok: !err, out: String(out || '').trim() }));
  });
}

/** The commit a folder is at, '' when it is no repository (a check then is not looked over: there is nothing to look at). */
async function headOf(dir) {
  const got = await git(dir, ['rev-parse', 'HEAD']);
  return got.ok ? got.out : '';
}

/** What the reviewer said last: 'ok', 'fail', or '' when it gave no verdict; with what it found, after the verdict. */
function verdictOf(text) {
  const said = String(text || '');
  const all = [...said.matchAll(VERDICT)];
  const last = all[all.length - 1];
  if (!last) return { verdict: '', found: '' };
  const found = said.slice(last.index + last[0].length).trim();
  return { verdict: last[1] === '過' ? 'ok' : 'fail', found };
}

// Kinds whose folder others commit in too: its HEAD moving is no sign of more work of theirs.
const SHARED_KINDS = ['site', 'post'];

function sentenceOf({ label, report, dir, base, mark = '' }) {
  // Several 寫文章 commit in the one blog at once: its own commits are the ones its mark names.
  const range = mark ? `${base}..HEAD --grep="${mark}" --fixed-strings` : `${base}..HEAD`;
  const look = mark ? '`git log -p ' + range + '`' : `\`git log ${base}..HEAD\` 和 \`git diff ${base}..HEAD\``;
  const own = mark ? `只審訊息以「${mark}」開頭的 commit（別的專案的文章同時寫在這裡，不歸你審；一個都沒有就直接寫「審查：過」）。確認建得起來用 npx astro build --outDir 系統暫存資料夾裡你自己的資料夾，不要 npm run build。` : '';
  return `審查：你是獨立的審查員。另一個 Claude 剛做完這個專案的「${label}健檢」，說它做完了；你沒看過它怎麼做，只看結果。\n\n`
    + `它的回報：\n${String(report || '（沒有回報）').slice(0, REPORT_MAX)}\n\n`
    + `在 ${dir} 裡：${own}1. 用 ${look} 看它改了什麼。2. 跑這個專案的全部測試（有 build 就 build）。`
    + '3. 判斷：改動是不是真的做到回報說的；有沒有把原本會動的東西弄壞；新測試是不是真的抓得到錯（把被測的程式改壞會紅）；'
    + '有沒有寫死的金鑰、密碼、私人網址；有沒有偷偷 push、部署、動線上的資料；回報最後「給 Jeff」那三行白話卡在不在、說的是不是真的、他要親手做的事有沒有漏寫（例如要手動套用的 SQL）。'
    + `判斷由你做，${SCOUTS}。`
    + '只看、只跑測試：不要改任何檔、不要 commit、不要 push（要試改壞，用 git stash 試完還原）。'
    + '最後一段只寫一行「審查：過」或「審查：不過」；不過的話，在那一行下面逐條列出要修的問題，每條寫在哪個檔、為什麼。小問題不擋，只擋會出事的。';
}

const fixOf = (found) => `審查員看過你的改動，沒過。它找到這些問題：\n\n${found || '（它沒寫細節，再自己對照回報檢查一次）'}\n\n`
  + '逐條修好，測試全綠再 commit（一樣在現在這個分支，不要 push），然後重新回報做了什麼；最後一樣寫給 Jeff 的三行白話卡（改了什麼、感覺得到、要你做），寫的是這整個健檢做了的事。';

/**
 * @param {{workspace:object, dataDir:string, model?:string, labelOf:(kind:string)=>string, now?:()=>number, head?:(dir:string)=>Promise<string>}} deps
 */
function createAudit({ workspace, dataDir, model = '', labelOf, now = Date.now, head = headOf }) {
  const file = path.join(dataDir, 'audit.json');
  let store = {};
  try { const got = JSON.parse(fs.readFileSync(file, 'utf8')); store = got && typeof got === 'object' ? got : {}; } catch { store = {}; }
  const save = () => { try { fs.mkdirSync(dataDir, { recursive: true }); fs.writeFileSync(file, JSON.stringify(store)); } catch { /* kept for this run */ } };
  const set = (id, change) => { store = { ...store, [id]: { ...(store[id] || {}), ...change, at: now() } }; save(); };

  /** Where a check's review stands: '' (not begun), run, fixing, ok, none (nothing committed to look at), fail. */
  const stateOf = (id) => (store[id] ? store[id].state : '');
  /**
   * Whether a check done may be taken and pushed: looked over and passed, or nothing to look over. A check begun before
   * the reviewer was (no commit to count from) passes as it did then.
   */
  const passed = (row) => !row.check || !row.check.base || ['ok', 'none'].includes(stateOf(row.id));
  const noteOf = (id) => (store[id] ? store[id].note || '' : '');

  async function begin(row, round) {
    const dir = row.check.dir || row.cwd;
    const at = await head(dir);
    if (!at || at === row.check.base) { set(row.id, { state: 'none', round, head: at, note: '沒有新的 commit，不用審' }); return false; }
    const report = (workspace.row(row.id) || {}).answer || row.reply || '';
    const label = labelOf(row.check.kind);
    const reviewer = workspace.startKept({ cwd: dir, title: `審查：${label}健檢 ${baseName(row.cwd)}`, meta: { audit: { of: row.id } }, model },
      { text: sentenceOf({ label, report, dir, base: row.check.base, mark: row.check.kind === 'post' ? `post(${baseName(row.check.project || row.cwd)})` : '' }), job: true });
    set(row.id, { state: 'run', round, reviewer, head: at });
    return true;
  }

  async function judge(row, mine, reviewer, out) {
    const { verdict, found } = verdictOf((workspace.row(mine.reviewer) || {}).answer || reviewer.reply || '');
    // Nothing can be sent back to the check while the account is spent: a pass is read now, the rest when it is back.
    if (out && verdict !== 'ok') return;
    await Promise.resolve(workspace.jobAct(mine.reviewer, 'take')).catch(() => undefined);
    if (verdict === 'ok') { set(row.id, { state: 'ok', note: '審查過了' }); return; }
    const note = (found || '審查員沒給結論').split(/\r?\n/).map((line) => line.trim()).filter(Boolean)[0] || '';
    if ((mine.round || 1) >= ROUNDS || !verdict) { set(row.id, { state: 'fail', note: note.slice(0, NOTE_MAX) }); return; }
    const sent = await Promise.resolve(workspace.send(row.id, { text: fixOf(found) })).catch((err) => ({ error: err.message }));
    set(row.id, sent && sent.error ? { state: 'fail', note: `審查沒過，打不回去：${sent.error}`.slice(0, NOTE_MAX) } : { state: 'fixing', note: note.slice(0, NOTE_MAX) });
  }

  /**
   * One look over everything: a check just done gets a reviewer, a reviewer done is read, a check fixed is looked over again.
   * @param {object[]} rows the list's conversations, as they are (not as their projects')
   * @param {number} room how many new claudes may start now (the subscription and how many run at once)
   * @param {{out?:boolean}} [how] out: the account is spent, nothing said to a check is answered
   */
  async function step(rows, room, { out = false } = {}) {
    let left = room;
    const start = async (row, round) => { if (left > 0 && await begin(row, round)) left -= 1; };
    const done = new Set(rows.filter((one) => one.check && one.check.base && one.job && one.job.state === 'review').map((one) => one.id));
    // A reviewer whose check is no longer done (taken, or set working again): put away; done again, it is looked over anew.
    for (const [id, mine] of Object.entries(store)) {
      if (mine.state !== 'run' || done.has(id)) continue;
      await Promise.resolve(workspace.jobAct(mine.reviewer, 'take')).catch(() => undefined);
      set(id, { state: '', round: 0 });
    }
    for (const row of rows.filter((one) => done.has(one.id))) {
      const mine = store[row.id] || {};
      if (mine.state === 'run') {
        const reviewer = rows.find((one) => one.id === mine.reviewer);
        // Gone (closed by hand, or lost): looked over again from the start of this round.
        if (!reviewer) { await start(row, mine.round || 1); continue; }
        // Stopped by the spent account, not by a verdict: it goes on when that is back (lib/checks.js).
        if (reviewer.spent) continue;
        const over = !reviewer.job || reviewer.job.state === 'review' || reviewer.job.state === 'wait';
        if (over && reviewer.mode === 'idle') await judge(row, mine, reviewer, out);
      } else if (!mine.state || mine.state === 'fixing') {
        await start(row, mine.state === 'fixing' ? (mine.round || 1) + 1 : 1);
      } else if (mine.head && !SHARED_KINDS.includes(row.check.kind) && (await head(row.check.dir || row.cwd)) !== mine.head) {
        // Passed, or left to the person, and then worked on more (by the person's word): what is new is looked over.
        await start(row, 1);
      }
    }
  }

  return { step, passed, stateOf, noteOf };
}

module.exports = { createAudit, verdictOf, sentenceOf, headOf, ROUNDS };
