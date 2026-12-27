/**
 * What the door tells another program, made from what the page is told. The page's events are many and
 * shaped for drawing; a program wants a few plain ones: the answer as it comes, a turn finished, a
 * conversation waiting on the person, a piece of work handed over that began, waits or is done, everything
 * quiet, the four-hour check, and (as the first thing on connecting) which Flaude this is.
 */
const { clip } = require('./rows');
const Job = require('./job');

const DETAIL_MAX = 3000;
const PLAN_MAX = 6000;
const WORDS_MAX = 1500;
/** The end of an answer, where the question it stops on or its 做完 list stands. */
const ending = (text) => (text.length > WORDS_MAX ? `…${text.slice(-(WORDS_MAX - 1))}` : text);

/**
 * A piece of work handed over (lib/job.js), as a program shows it: what it is for, how far it got, what Claude
 * picked by itself (by its place in `decisions`, the index a veto names). null when there is none.
 */
function jobOf(job) {
  if (!job) return null;
  const vetoed = job.vetoed || [];
  // What it checked belongs to the round that ended the work: after a veto it is working again, and has not.
  return { state: job.state, goal: job.goal || '', criteria: job.criteria || [], not: job.not || '', done: job.state === 'review' ? job.done : null,
    decisions: (job.decisions || []).map((text) => ({ text, vetoed: vetoed.includes(text) })),
    acts: job.acts || 0, auto: job.auto || 0, worked: Job.spent(job.workMs || 0), since: job.since || 0 };
}

/** The question still open in a conversation's items, as a program can show and answer it; null when none. */
function askOf(items) {
  const open = (items || []).filter((item) => item.kind === 'ask' && item.state === 'open').pop();
  if (!open) return null;
  const diff = open.diff ? `${open.diff.file}\n${open.diff.del ? `- ${open.diff.del}\n` : ''}+ ${open.diff.add}` : '';
  return { id: open.askId, form: open.form, tool: open.tool, summary: open.summary || '', detail: clip(open.detail || diff, DETAIL_MAX), always: open.always || '',
    plan: clip(open.plan || '', PLAN_MAX), questions: open.questions || [] };
}

/**
 * The whole answer to the last sentence that was sent: every block of text of that turn (a sentence still
 * waiting its turn is not the last one sent).
 */
function answerOf(items) {
  const list = items || [];
  const from = list.map((item) => item.kind === 'user' && !item.queued).lastIndexOf(true);
  // Sentences still waiting lie in the thread where they were typed; what is written after them is still this turn's.
  return list.slice(from + 1).filter((item) => item.kind === 'text' && item.text).map((item) => item.text).join('\n\n');
}

/** The id of the last sentence that was sent (not one still waiting its turn); '' when there is none. */
function sentenceOf(items) {
  const sent = (items || []).filter((item) => item.kind === 'user' && !item.queued).pop();
  return sent ? sent.id : '';
}

/**
 * @param {object} deps
 * @param {(type:string, data:object)=>void} deps.tell sends one event to every program listening
 * @param {(id:string)=>object|null} deps.row a conversation with its latest answer (workspace.row)
 * @param {(id:string)=>object|null} deps.ask its open question (askOf of its items)
 * @returns {{onEvent:(type:string, data:object)=>void}}
 */
function doorEvents({ tell, row, ask }) {
  let seen = {};
  let due = 0;
  // conversation → whether this turn has said anything yet
  let spoke = {};
  // A conversation between two sentences (one done, the next waiting its turn) is still at work.
  const atWork = () => Object.values(seen).filter((one) => one.mode !== 'idle' || one.queued > 0).length;

  function onConv(summary) {
    const was = seen[summary.id] || { mode: 'idle', asking: 0 };
    const before = atWork();
    const jobState = summary.job ? summary.job.state : '';
    seen = { ...seen, [summary.id]: { mode: summary.mode, asking: summary.asking || 0, queued: summary.queued || 0, job: jobState } };
    const one = row(summary.id);
    if (!one) return;
    const about = { conv: one.id, name: one.name, kind: one.chat ? 'chat' : 'work' };
    // A piece of work handed over that began, stopped to wait on the person, or is done: once each time it gets there.
    // `words`: how its last answer ends, the question it waits on or the 做完 it wrote.
    if (jobState && jobState !== (was.job || '') && (jobState !== 'run' || !was.job)) {
      tell('job', { ...about, job: jobOf(summary.job), words: jobState === 'run' ? '' : ending(one.answer || '') });
    }
    if ((summary.asking || 0) > was.asking) { tell('waiting', { ...about, ask: ask(summary.id) }); return; }
    if (was.mode !== 'idle' && summary.mode === 'idle') {
      const { [summary.id]: over, ...rest } = spoke;
      spoke = rest;
      tell('turn', { ...about, sentence: one.sentence || '', answer: one.answer || '' });
    }
    // The last of Flaude's conversations at work has stopped (one that waits on the person has not).
    if (before > 0 && atWork() === 0) tell('quiet', {});
  }

  /** A block of answer text begins (its first letters come with it; the rest as deltas). After a tool, it is a new paragraph. */
  function onBlock(conv, text) {
    tell('answer', { conv, text: spoke[conv] ? `\n\n${text}` : text });
    spoke = { ...spoke, [conv]: true };
  }

  function onDay(bar) {
    const now = bar.due || 0;
    if (now > 0 && now !== due) tell('check', { hours: now, done: bar.done, total: bar.total });
    due = now;
  }

  function onEvent(type, data) {
    if (!data) return;
    if (type === 'delta' && data.conv && data.text) tell('answer', { conv: data.conv, text: data.text });
    // Text that comes by again with its end noted (lib/roundend.js) has been told already.
    else if (type === 'item' && data.conv && data.item && data.item.kind === 'text' && data.item.text && !data.item.ended) onBlock(data.conv, data.item.text);
    else if (type === 'conv' && data.id) onConv(data);
    else if (type === 'day') onDay(data);
  }

  return { onEvent };
}

module.exports = { doorEvents, askOf, answerOf, sentenceOf, jobOf };
