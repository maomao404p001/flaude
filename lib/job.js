'use strict';

/**
 * 交辦: a piece of work handed over whole. The person is there twice, when it is handed over and when it is
 * taken; in between Claude goes on by itself. Where it could go two ways and either can be undone, it picks
 * and writes down what it picked (the person can veto that later); before a step that cannot be undone it
 * stops and asks. It ends with 做完：, each of the things it said it would do, with what shows it.
 * What the person spent is counted (the times they acted), and what Claude spent (the time it worked).
 */
const { RISKY } = require('./onward');

// What also reaches beyond the project: other people, the live site.
const BEYOND = /寄給|寄送|發給|通知(客戶|使用者|大家)|客戶|正式(環境|站|機|資料)|production|prod\b|上架|公開/i;

// Flaude says 繼續 inside one piece of work at most this many times; then it waits for the person.
const JOB_MAX = 30;

const RULES = [
  '（Flaude 交辦：這件事交給你一路做完，中間不用等我。）',
  '1. 先寫三行：「目的：一句話」「做完是：」下面列 1~4 條做完時看得到、驗證得了的標準，「不做：」（沒有就寫「無」）。',
  '2. 然後直接動手。一輪做不完就說下一步做什麼，Flaude 會讓你繼續。',
  '3. 遇到兩條路、選錯了也改得回來的，自己選你推薦的，寫一行「我自己決定：選了什麼（理由）」，然後繼續，不要問我。',
  '4. 刪資料、上線部署、推送、寄給別人、花錢這類收不回的事，我在這句裡沒有明說要做的，停下來問我。',
  '5. 全部做完時，最後寫「做完：」，逐條對照「做完是」，每條寫 ✓ 或 ✗，加上證據（測試數字、截圖、改了哪些檔）。',
  '6. 中間每做好「做完是」的一條，就單獨寫一行「進度：✓ 第幾條」（例如「進度：✓ 2」），交辦卡靠它打勾。',
].join('\n');

const GO_ON = '繼續做。全部做完時，最後寫「做完：」，逐條對照「做完是」，每條寫 ✓ 或 ✗ 和證據。';
const CHOOSE = '你自己選你推薦的那個，寫一行「我自己決定：選了什麼（理由）」，然後繼續做。只有收不回的事才停下來問我。';

/** The sentence Claude is given: the person's words, and how a piece of work handed over goes. */
const sentence = (text) => `${text}\n\n${RULES}`;

const vetoSentence = (picked) => `我否決你這個決定：「${picked}」。改用另一個做法，已經照它做的改回來，然後繼續做完。`;

// A line with its markdown marks taken off: "**目的**：x" reads as "目的：x". Underscores stay: user_id is a name.
const plain = (line) => String(line).replace(/^[\s>#*-]+/, '').replace(/[*`]/g, '').trim();
// A row of a list: numbered, bulleted, or begun with its own ✓ or ✗.
const LIST = /^\s*(?:(?:[-*+]|\d+[.、)]|[①-⑳])\s*(.+)|([✓✔✗✘✅❌☑].*))$/;
const CROSSED = /✗|❌|✘/;
const TICKED = /✓|✔|✅|☑/;
const FAILED = /沒過|失敗|未完成/;
// Its own mark decides; its words only when it has none ("✓ 0 失敗" is not a failure).
const isMet = (text) => !CROSSED.test(text) && (TICKED.test(text) || !FAILED.test(text));

/** The list under a heading line ("做完是：", "做完："), or the words on the heading line itself. */
function listAfter(lines, heading) {
  const at = lines.findIndex((line) => heading.test(plain(line)));
  if (at === -1) return null;
  const inline = plain(lines[at]).replace(heading, '').trim();
  const out = [];
  for (const line of lines.slice(at + 1)) {
    const item = LIST.exec(line);
    if (item) { out.push(plain(item[1] || item[2])); continue; }
    if (!line.trim() && out.length === 0) continue;
    if (out.length > 0 || line.trim()) break;
  }
  return out.length ? out : inline ? [inline] : [];
}

// A decision is what it picked; the reason after it may be worded anew each time it writes the same pick down.
const pickOf = (text) => String(text).split(/[（(]/)[0].replace(/[\s。，,.：:]+/g, '') || String(text);
/** The decisions, each pick once, in the words it was first written in (a veto names those words). */
const onceEach = (texts) => texts.filter((text, at) => texts.findIndex((other) => pickOf(other) === pickOf(text)) === at);

const lastOf = (texts, pick) => texts.map(pick).filter((found) => found !== null && found !== '').pop();

/**
 * What the answers of this piece of work have said about it so far.
 * @param {string[]} texts the answers, oldest first
 */
function readJob(texts) {
  const linesOfEach = texts.map((text) => String(text || '').split(/\r?\n/));
  const field = (name) => (lines) => { const hit = lines.map(plain).find((line) => name.test(line)); return hit ? hit.replace(name, '').trim() : null; };
  const goal = lastOf(linesOfEach, field(/^目的\s*[：:]/)) || '';
  const not = lastOf(linesOfEach, field(/^不做\s*[：:]/)) || '';
  const criteria = lastOf(linesOfEach, (lines) => listAfter(lines, /^做完是\s*[：:]/)) || [];
  const doneList = lastOf(linesOfEach, (lines) => listAfter(lines, /^做完\s*[：:]/));
  const decisions = linesOfEach.flat().map(plain).filter((line) => /^我自己決定\s*[：:]/.test(line))
    .map((line) => line.replace(/^我自己決定\s*[：:]\s*/, ''));
  // A 做完： with nothing under it is not an end: there is nothing to check it against.
  const done = doneList && doneList.length ? doneList.map((text) => ({ text, ok: isMet(text) })) : null;
  // 進度：✓ 2 — the criteria met so far, by their number, as the work goes (the 交辦卡 ticks them).
  const progress = [...new Set(linesOfEach.flat().map(plain).map((line) => (line.match(/^進度\s*[：:]\s*(?:✓|✔|✅|☑)\s*第?\s*(\d+)/) || [])[1]).filter(Boolean).map(Number))].sort((a, b) => a - b);
  return { goal, not: /^無$/.test(not) ? '' : not, criteria, decisions: onceEach(decisions), done, progress };
}

/**
 * What one round of the work came to.
 * done: it wrote 做完： · wait: it asks about something that cannot be undone · choose: it asks anyway · go: on.
 */
function verdictOf(round, last) {
  if (readJob([round]).done) return 'done';
  const lines = String(last || '').split(/\r?\n/).map(plain).filter(Boolean);
  const end = lines[lines.length - 1] || '';
  const tail = lines.slice(-3).join('\n');
  const asks = /[？?]\s*$/.test(end) || /嗎|是否|確認|同意|等你|你決定|告訴我|回覆我/.test(end);
  // Something that cannot be undone, asked about in any words, is the person's: it is never gone on past.
  if (RISKY.test(tail) || BEYOND.test(tail)) return asks || /確認|是否|同意/.test(tail) ? 'wait' : 'go';
  return asks ? 'choose' : 'go';
}

/**
 * What was read, over what was known. A long conversation lets its oldest items fall off (lib/conversation.js),
 * and with them the answer that wrote 目的 and 做完是: what is no longer there to read is still what was said.
 */
function kept(job, read) {
  return {
    ...read,
    goal: read.goal || job.goal || '',
    not: read.not || job.not || '',
    criteria: read.criteria.length ? read.criteria : job.criteria || [],
    decisions: onceEach([...(job.decisions || []), ...read.decisions]),
    progress: [...new Set([...(job.progress || []), ...(read.progress || [])])].sort((a, b) => a - b),
  };
}

/**
 * While a round is still going: what it has written about the work so far (its aim, what done is, what it picked),
 * so the card does not wait for the round's end to show it. Its state and its 做完 are the round's end's.
 */
function heard(job, texts) {
  const read = kept(job, readJob(texts));
  return { ...job, goal: read.goal, not: read.not, criteria: read.criteria, decisions: read.decisions };
}

/** A piece of work handed over with the sentence `itemId`. */
const begin = (itemId, now) => ({ state: 'run', from: itemId, since: now, acts: 1, auto: 0, workMs: 0, roundAt: 0, talked: 0,
  goal: '', criteria: [], not: '', decisions: [], vetoed: [], done: null });

/** The person said something in it: one more time they acted, and the work goes on. */
const personSaid = (job) => ({ ...job, acts: job.acts + 1, state: 'run', talked: 0 });

// Rounds in a row of words only, no tool run: past this it is not working, and Flaude stops saying 繼續.
const TALK_MAX = 2;

/**
 * A round of the work is over. @returns {{job:object, say:string, note:string}} what Flaude says by itself next, if anything
 * @param {{texts:string[], round:string, last:string, broke:boolean, acted:boolean, now:number}} seen  acted: it ran a tool this round
 */
function afterRound(job, { texts, round, last, broke, acted = true, now }) {
  const worked = job.roundAt ? Math.max(0, now - job.roundAt) : 0;
  const read = kept(job, readJob(texts));
  const talked = acted ? 0 : (job.talked || 0) + 1;
  const next = { ...job, ...read, done: read.done, workMs: job.workMs + worked, roundAt: 0, talked };
  if (broke) return { job: { ...next, state: 'wait' }, say: '', note: '' };
  const verdict = verdictOf(round, last);
  if (verdict === 'done') return { job: { ...next, state: 'review' }, say: '', note: '' };
  if (verdict === 'wait') return { job: { ...next, state: 'wait' }, say: '', note: '' };
  if (talked >= TALK_MAX) return { job: { ...next, state: 'wait' }, say: '', note: `它連續 ${TALK_MAX} 輪只有說話、沒有動手，先停下來等你` };
  if (next.auto >= JOB_MAX) return { job: { ...next, state: 'wait' }, say: '', note: `交辦已經自己接著做了 ${JOB_MAX} 次，先停在這裡等你` };
  return { job: { ...next, auto: next.auto + 1 }, say: verdict === 'choose' ? CHOOSE : GO_ON, note: '' };
}

/** "1 小時 52 分", "12 分", "不到 1 分鐘". */
function spent(ms) {
  const minutes = Math.floor(ms / 60000);
  if (minutes < 1) return '不到 1 分鐘';
  if (minutes < 60) return `${minutes} 分`;
  const rest = minutes % 60;
  return `${Math.floor(minutes / 60)} 小時${rest ? ` ${rest} 分` : ''}`;
}

/** What a piece of work taken came to, kept on its conversation for the board's 今天收下的 (public/preview.js). */
function receipt(job, at) {
  const done = Array.isArray(job.done) ? job.done : [];
  return { goal: job.goal || '', ok: done.filter((row) => row.ok).length, n: done.length, workMs: job.workMs || 0, acts: job.acts || 0, at };
}

/** What the person spent, and what Claude did for it. */
const leverage = (job) => `你出手 ${job.acts} 次，它做了 ${spent(job.workMs)}`;

module.exports = { JOB_MAX, TALK_MAX, RULES, GO_ON, CHOOSE, sentence, vetoSentence, readJob, verdictOf, begin, personSaid, afterRound, heard, receipt, spent, leverage };
