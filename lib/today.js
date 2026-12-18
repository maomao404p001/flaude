/**
 * The outcome-driven day. A person lists what today must get done (a result, a project to start, a
 * decision to make), hands each line to an AI, and the list is the day at a glance: who has what, what
 * came back, what is finished. Beside it, the record: every event with its time, and the time at work.
 *
 * Nothing here runs a second system: a line handed out is an ordinary conversation started in the
 * background (the list and the inbox show it too), a look-up goes to the side models as a tile's
 * sentence does, and a line's state is read off those. The rules are public/day.js; this file keeps
 * the day's file and ties the lines to the workspace.
 */
const crypto = require('crypto');
const Day = require('../public/day.js');
const { plain } = require('../public/preview.js');
const { clip } = require('./rows');

const LINE_ID = /^l-[0-9a-z]{1,24}$/;
const TRY_ID = /^t-[0-9a-f]{12}$/;
const KINDS = ['result', 'project', 'decision'];
const LEAD_CHARS = 240;
const LOOK_CHARS = 6000;
// The whole latest answer goes to the sheet with each line, for the chosen row; one far longer is read in its tile.
const WHOLE_CHARS = 8000;
const ANSWER_MAX = 600;
const EVENTS_MAX = 2000;
const RECENT_DAYS = 7;
const baseName = (dir) => String(dir).replace(/[\\/]+$/, '').split(/[\\/]/).pop() || String(dir);

const OWN = [
  '這不是一個步驟，是今天要拿到的結果，由你負責到底：自己拆步驟、自己動手、自己驗證，不要做一半停下來問要不要繼續。',
  '真的需要我決定或提供東西時才停下來，一次只問一個問題，放在最後一段。',
  '每次回覆的第一段就是結論：現在做到哪裡、結果拿到了沒，一眼看得完；細節放後面。',
].join('\n');

/** The first sentence of the conversation a line is handed to. @param {string} extra a few words of the person's own */
function handSentence(line, extra) {
  const more = extra ? `\n補充：${extra}` : '';
  if (line.kind === 'decision') {
    return `（今天要做的一個決定）\n要決定的事：${line.text}${more}\n\n請把選項攤開：每個選項一行，寫它的代價和適合的情況，最後一段給你的建議和理由。決定由我來下。第一段就是結論。`;
  }
  const head = line.kind === 'project' ? '（今天要開始的一個專案）\n要開的專案' : '（今天要拿到的一個結果）\n結果';
  return `${head}：${line.text}${more}\n\n${OWN}`;
}

/** What a side model is asked: it can only read, so it is asked to find out, not to do. */
const splitSentence = (line) => `（把今天的一條拆小）\n今天要拿到的結果：${line.text}\n\n這一條太大，一個人今天做不完。請拆成 2 到 5 個小一點的結果，每個都是做完就看得出來的東西，不是步驟。一行一個，每行用「- 」開頭，每行不超過 ${Day.LINE_MAX} 個字。不要動手做，也不要加別的說明。`;

const lookSentence = (line, extra) => `${line.kind === 'decision' ? '要決定的事' : '要查清楚的事'}：${line.text}${extra ? `\n補充：${extra}` : ''}\n\n你只能讀和查，不能改任何東西。第一段就是結論，後面才是根據。`;

const lead = (text) => clip(plain(String(text || '').trim().split(/\n\s*\n/)[0] || ''), LEAD_CHARS);
const pairs = (spans) => (Array.isArray(spans) ? spans : []).filter((one) => Array.isArray(one) && one.length === 2 && one.every(Number.isFinite));
const text = (value, max) => (typeof value === 'string' ? value.slice(0, max) : '');

/** What a line made in a copy of a project (lib/tries.js) keeps of that copy; nothing when it does not hold together. */
function tidyTried(tried) {
  const whole = tried && TRY_ID.test(tried.id) && ['root', 'dir', 'cwd', 'base'].every((key) => typeof tried[key] === 'string' && tried[key]);
  return whole ? { tried } : {};
}

function tidyLine(line) {
  const convs = (Array.isArray(line.convs) ? line.convs : []).filter((one) => one && typeof one.id === 'string')
    .map((one) => ({ id: one.id, who: text(one.who, 32) || 'Claude', where: text(one.where, 80) || '聊天' }));
  const looks = (Array.isArray(line.looks) ? line.looks : []).filter((one) => one && typeof one.who === 'string')
    .map((one) => ({ who: text(one.who, 32), forId: text(one.forId, 40), at: Number(one.at) || 0, text: text(one.text, LOOK_CHARS),
      // A look-up that was running when Flaude stopped never came back.
      status: one.status === 'done' ? 'done' : 'none' }));
  return { id: line.id, kind: KINDS.includes(line.kind) ? line.kind : 'result', text: text(line.text, Day.LINE_MAX), at: Number(line.at) || 0,
    ...(Day.isDate(line.from) ? { from: line.from } : {}), convs, looks,
    // What a split brought back and is not taken yet. One that was being asked for when Flaude stopped is asked for again by the person.
    ...(Array.isArray(line.parts) ? { parts: line.parts.filter((part) => typeof part === 'string' && part.trim()).map((part) => text(part, Day.LINE_MAX)).slice(0, Day.PARTS_MAX) } : {}),
    done: Number(line.done) > 0 ? Number(line.done) : 0, decision: text(line.decision, ANSWER_MAX), ...tidyTried(line.tried) };
}

/** A day's file as it is taken in: anything that does not hold together is left out. */
function tidyDay(saved, date) {
  const lines = (Array.isArray(saved.lines) ? saved.lines : []).filter((line) => line && typeof line === 'object' && LINE_ID.test(line.id) && typeof line.text === 'string' && line.text);
  const events = (Array.isArray(saved.events) ? saved.events : []).filter((event) => event && typeof event.type === 'string' && Number.isFinite(event.at));
  const checks = (Array.isArray(saved.checks) ? saved.checks : []).filter((check) => check && Number.isFinite(check.hours) && Number.isFinite(check.at))
    .map((check) => ({ hours: check.hours, at: check.at, answer: text(check.answer, ANSWER_MAX) }));
  return { date, lines: lines.map(tidyLine), events, spans: pairs(saved.spans), checks };
}

/**
 * @param {{store:{loadDay:Function, saveDay:Function, dayDates:Function}, workspace:object, others:object,
 *   emit:(type:string, data:object)=>void, now?:()=>number, newId?:()=>string, timeOf?:(date:string)=>number[][]|null}} deps
 *   timeOf: a day's stretches of time present from the machine's record, or null when it has none
 */
function createToday({ store, workspace, others, emit, now = Date.now, newId = () => `l-${crypto.randomBytes(5).toString('hex')}`, timeOf = () => null }) {
  let day = null;
  // conversation → when its turn began; conversation → whether it was last seen asking
  let began = {};
  let asking = {};

  const read = (date) => { const saved = store.loadDay(date); return saved ? tidyDay(saved, date) : null; };
  const earlier = (date) => store.dayDates().filter((one) => one < date).sort().pop() || '';

  /** Today's day: read from its file, or begun with what the last day left unfinished. */
  function current() {
    const date = Day.dateOf(now());
    if (day && day.date === date) return day;
    day = read(date);
    if (!day) {
      const from = earlier(date);
      const lines = Day.carryOver(from ? read(from) : null);
      day = { date, lines, events: lines.length ? [{ at: now(), type: 'carried', n: lines.length }] : [], spans: [], checks: [] };
      if (lines.length) store.saveDay(date, day);
    }
    return day;
  }

  // One notion of time: where the machine's time record (lib/worklog.js) has a day, the day's hours are its
  // stretches, whole (a turn that runs past midnight is the day it began). What this page saw is the fallback.
  const recorded = (one) => timeOf(one.date);
  const msOf = (one) => (recorded(one) ? Day.presentMs(recorded(one)) : Day.presentMs(Day.within(one.spans, one.date)));
  const barOf = (one) => ({ ms: msOf(one), ...Day.counts(one.lines), due: Day.checkDue(msOf(one), one.checks) });

  function keep(next) {
    day = { ...next, events: next.events.slice(-EVENTS_MAX) };
    store.saveDay(day.date, day);
    emit('day', barOf(day));
  }

  const note = (one, type, more = {}) => ({ ...one, events: one.events.concat({ at: now(), type, ...more }) });
  const patchLine = (one, id, patch) => ({ ...one, lines: one.lines.map((line) => (line.id === id ? { ...line, ...patch } : line)) });
  const find = (id) => current().lines.find((line) => line.id === id) || null;
  const MISSING = { error: '找不到這一條', missing: true };

  function add(typed) {
    const parsed = Day.parseLine(typed);
    if (!parsed) return { error: '寫一行今天要拿到的結果' };
    if (Day.tooLong(typed)) return { error: `一行最多 ${Day.LINE_MAX} 個字，寫短一點；細節交出去的時候再補` };
    const id = newId();
    const one = current();
    keep(note({ ...one, lines: one.lines.concat({ id, ...parsed, at: now(), convs: [], looks: [], done: 0, decision: '' }) }, 'written', { line: id }));
    return { ok: true, id };
  }

  // A line whose work stands in a copy of its own: the copy is settled first, or it would be left behind.
  const unsettled = (line) => Boolean(line.tried && !line.tried.ended);
  const SETTLE = { error: '這一條的改動還在副本裡：Alt+A 收下，或 Alt+R 退' };

  /** A thing that is already being done, in a copy of the project (lib/trywork.js). @returns {string} the line's id */
  function adopt({ text: words, conv, where, tried }) {
    const id = newId();
    const one = current();
    const line = { id, kind: 'result', text: words.slice(0, Day.LINE_MAX), at: now(), convs: [{ id: conv, who: 'Claude', where }], looks: [], done: 0, decision: '', tried };
    keep(note(note({ ...one, lines: one.lines.concat(line) }, 'written', { line: id }), 'handed', { line: id, who: 'Claude', where }));
    return id;
  }

  const patchTried = (id, patch) => { const line = find(id); if (line && line.tried) keep(patchLine(current(), id, { tried: { ...line.tried, ...patch } })); };

  /** Taken: the line is done, by the person's key. Dropped: the line goes. */
  function endTried(id, patch) {
    const line = find(id);
    if (!line || !line.tried) return;
    if (patch.ended === 'kept') keep(note(patchLine(current(), id, { tried: { ...line.tried, ...patch }, done: now() }), 'done', { line: id }));
    else keep(note({ ...current(), lines: current().lines.filter((one) => one.id !== id) }, 'dropped', { line: id, text: line.text }));
  }

  function remove(id) {
    const line = find(id);
    if (!line) return MISSING;
    if (unsettled(line)) return SETTLE;
    keep(note({ ...current(), lines: current().lines.filter((one) => one.id !== id) }, 'removed', { line: id, text: line.text }));
    return { ok: true };
  }

  function move(id, dir) {
    if (!find(id)) return MISSING;
    keep({ ...current(), lines: Day.moveLine(current().lines, id, dir) });
    return { ok: true };
  }

  /** Finished, or not after all. The person's word: nothing here marks a line done by itself. */
  function done(id, flag) {
    const line = find(id);
    if (!line) return MISSING;
    if (unsettled(line)) return SETTLE;
    if (flag && line.kind === 'decision' && !line.decision) return { error: '決定要寫下來才算完成：選到它，打一句，按 Enter' };
    keep(note(patchLine(current(), id, { done: flag ? now() : 0 }), flag ? 'done' : 'undone', { line: id }));
    return { ok: true };
  }

  function decide(id, words) {
    const line = find(id);
    if (!line) return MISSING;
    if (line.kind !== 'decision') return { error: '這一條不是要做的決定' };
    const decision = String(words).trim().slice(0, ANSWER_MAX);
    if (!decision) return { error: '把決定寫成一句' };
    keep(note(patchLine(current(), id, { decision, done: now() }), 'decided', { line: id, text: decision }));
    return { ok: true };
  }

  /**
   * A line too big for a day: Claude is asked (a chat, nothing is done) for smaller results. They come back as
   * the line's `parts`, to be taken or not one at a time; the one that splits it does not own the result.
   */
  function split(id) {
    const line = find(id);
    if (!line) return MISSING;
    if (line.done) return { error: '這一條已經完成了' };
    if (line.split) return { error: '已經在拆了，等它回來' };
    const conv = workspace.startKept({ cwd: '', title: `拆小：${line.text}` }, { text: splitSentence(line) });
    keep(note(patchLine(current(), id, { split: conv, parts: [] }), 'splitting', { line: id }));
    return { ok: true, conv };
  }

  /** The first of what a split brought back: taken as a line of its own under the one it came from, or not wanted. */
  function part(id, take) {
    const line = find(id);
    if (!line) return MISSING;
    const [first, ...rest] = line.parts || [];
    const parsed = first ? Day.parseLine(first) : null;
    if (!parsed) return { error: '這一條沒有拆出來的東西' };
    const one = patchLine(current(), id, { parts: rest });
    if (!take) { keep(one); return { ok: true }; }
    const made = newId();
    const at = one.lines.findIndex((each) => each.id === id);
    const fresh = { id: made, ...parsed, at: now(), convs: [], looks: [], done: 0, decision: '' };
    keep(note({ ...one, lines: one.lines.slice(0, at + 1).concat(fresh, one.lines.slice(at + 1)) }, 'written', { line: made }));
    return { ok: true, id: made };
  }

  /**
   * Hands a line out. Claude gets a conversation of its own, in a project's folder or as a chat; a side
   * model gets the line as a look-up. A line can be handed out more than once.
   * @param {{cwd?:string, who?:string, extra?:string}} how
   */
  async function hand(id, { cwd = '', who = '', extra = '' } = {}) {
    const line = find(id);
    if (!line) return MISSING;
    // Its work stands in the copy: anyone else would begin it again in the project.
    if (unsettled(line)) return SETTLE;
    if (who && who !== 'claude') {
      if (!others.names().includes(who)) return { error: `這台電腦沒有 ${who}` };
      const forId = `${id}-${now()}`;
      keep(note(patchLine(current(), id, { looks: line.looks.filter((look) => look.who !== who).concat({ who, forId, at: now(), text: '', status: 'waiting' }) }), 'handed', { line: id, who }));
      others.ask({ conv: `day:${id}`, forId, sentence: lookSentence(line, extra), recent: [], baton: '', cwd: cwd || undefined, only: who });
      return { ok: true };
    }
    const conv = workspace.startKept({ cwd, title: line.text }, { text: handSentence(line, extra) });
    const where = cwd ? baseName(cwd) : '聊天';
    const fresh = find(id) || line;
    keep(note(patchLine(current(), id, { convs: fresh.convs.concat({ id: conv, who: 'Claude', where }) }), 'handed', { line: id, who: 'Claude', where }));
    return { ok: true, conv };
  }

  /** The page saw the person (a key, the pointer, the window coming to the front). */
  function seen() {
    const one = current();
    const spans = Day.touch(one.spans, now());
    if (spans !== one.spans) keep({ ...one, spans });
    return { ok: true };
  }

  /** Settles the check that is due: with a line about the direction, or put aside. */
  function check({ answer = '', dismiss = false } = {}) {
    const one = current();
    const hours = Day.checkDue(msOf(one), one.checks);
    if (!hours) return { error: '現在沒有要看的' };
    const said = dismiss ? '' : String(answer).trim().slice(0, ANSWER_MAX);
    keep(note({ ...one, checks: one.checks.concat({ hours, at: now(), answer: said }) }, 'check', { hours, text: said }));
    return { ok: true };
  }

  const lineOfConv = (conv) => current().lines.find((line) => line.convs.some((one) => one.id === conv)) || null;

  /** A turn ended: its length is time at work, on the day it began (and on today, for the part after midnight). */
  function turnEnded(start) {
    const one = current();
    // The two hours are the turn's, wherever midnight falls in it.
    const end = Math.min(now(), start + Day.TURN_CAP_MS);
    const from = Day.dateOf(start);
    if (from !== one.date) {
      const old = read(from);
      if (old) store.saveDay(from, { ...old, spans: Day.addSpan(old.spans, start, end) });
    }
    const begins = Math.max(start, Day.startOf(one.date));
    return end > begins ? { ...one, spans: Day.addSpan(one.spans, begins, end) } : one;
  }

  function onConv(summary) {
    const busy = Boolean(summary.mode && summary.mode !== 'idle');
    const line = lineOfConv(summary.id);
    const wasAsking = Boolean(asking[summary.id]);
    asking = { ...asking, [summary.id]: summary.asking > 0 };
    if (line && summary.asking > 0 && !wasAsking) keep(note(current(), 'waiting', { line: line.id }));
    if (busy && !began[summary.id]) { began = { ...began, [summary.id]: now() }; return; }
    if (busy || !began[summary.id]) return;
    const { [summary.id]: start, ...rest } = began;
    began = rest;
    const timed = turnEnded(start);
    const asked = timed.lines.find((each) => each.split === summary.id);
    if (asked) {
      // Only what can stand as a line of its own: one that cannot would block the ones after it.
      const parts = Day.partsOf((workspace.row(summary.id) || {}).answer).filter((part) => Day.parseLine(part));
      keep(note(patchLine(timed, asked.id, { split: '', parts }), parts.length ? 'split' : 'unsplit', { line: asked.id, n: parts.length }));
      return;
    }
    keep(line ? note(timed, 'answered', { line: line.id }) : timed);
  }

  function onOther(column) {
    const id = String(column.conv || '').slice(4);
    const line = find(id);
    const look = line ? line.looks.find((one) => one.who === column.name && one.forId === column.forId) : null;
    if (!look) return;
    const ended = column.status === 'done' || column.status === 'none' || column.status === 'resting';
    const next = { ...look, status: column.status === 'done' ? 'done' : ended ? 'none' : column.status, text: column.status === 'done' ? clip(column.text, LOOK_CHARS) : column.note || '' };
    const patched = patchLine(current(), id, { looks: line.looks.map((one) => (one === look ? next : one)) });
    keep(ended ? note(patched, 'answered', { line: id, who: column.name }) : patched);
  }

  /** What the workspace and the side models announce, heard here too. */
  function onEvent(type, data) {
    if (type === 'conv' && data && data.id) onConv(data);
    else if (type === 'other' && data && String(data.conv || '').startsWith('day:')) onOther(data);
  }

  function board(one, isToday) {
    const rows = isToday ? one.lines.flatMap((line) => line.convs.map((conv) => workspace.row(conv.id)).filter(Boolean)) : [];
    const lines = one.lines.map((line) => ({
      ...line,
      state: Day.stateOf(line, rows),
      splitting: Boolean(line.split), parts: line.parts || [], split: undefined,
      ...(line.from ? { fromWords: Day.fromWords(line.from, one.date) } : {}),
      looks: line.looks.map((look) => ({ who: look.who, status: look.status, lead: lead(look.text), at: look.at })),
      rows: line.convs.map((conv) => ({ ...conv, row: rows.find((row) => row.id === conv.id) })).filter((conv) => conv.row)
        .map(({ id, who, where, row }) => ({ id, who, where, mode: row.mode, asking: row.asking, queued: row.queued, unread: row.unreadAt > 0, unreadAt: row.unreadAt, open: row.open, lead: lead(row.answer), whole: clip(String(row.answer || '').trim(), WHOLE_CHARS) })),
      reply: Day.replyTo(line, rows),
    }));
    const ms = msOf(one);
    const hours = isToday ? Day.checkDue(ms, one.checks) : 0;
    const since = one.checks.length ? one.checks[one.checks.length - 1].at : 0;
    return { date: one.date, title: Day.titleOf(one.date), today: isToday, lines, counts: Day.counts(one.lines), ms, events: one.events, checks: one.checks,
      blocks: Day.blocks(recorded(one) ? { ...one, spans: recorded(one) } : one, now()), check: hours ? { hours, ...Day.checkSummary(one.lines, rows, one.events, since) } : null,
      prev: earlier(one.date) || null, next: null, models: others.names() };
  }

  /** @param {string} [date] a day to look back on; without it, today */
  function view(date) {
    const one = current();
    if (!date || date === one.date) {
      const recent = store.dayDates().filter((d) => d < one.date).sort().slice(-RECENT_DAYS).map(read).filter(Boolean)
        .map((old) => ({ date: old.date, done: Day.counts(old.lines).done, ms: msOf(old) }));
      const made = board(one, true);
      return { ...made, recent, rateLine: Day.rateLine({ done: made.counts.done, ms: made.ms }, recent) };
    }
    const old = read(date);
    if (!old) return { error: '那一天沒有紀錄', missing: true };
    const made = board(old, false);
    const after = store.dayDates().filter((d) => d > date && d <= one.date).sort()[0] || one.date;
    return { ...made, next: after, recent: [], rateLine: Day.rateLine({ done: made.counts.done, ms: made.ms }, [], '這一天') };
  }

  /** The lines whose copy is not taken or dropped yet. */
  const tried = () => current().lines.filter(unsettled);

  return { adopt, patchTried, endTried, tried, line: find, triedBy: (conv) => tried().find((line) => line.convs[0] && line.convs[0].id === conv) || null, view, add, remove, move, done, decide, hand, split, part, seen, check, onEvent, bar: () => barOf(current()) };
}

module.exports = { createToday, handSentence, lookSentence, tidyDay, LINE_ID };
