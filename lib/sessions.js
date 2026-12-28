/**
 * Conversations that already exist on this machine: Claude Code keeps each one as a .jsonl transcript
 * under <config>/projects/<project>/<session-id>.jsonl. This lists the recent ones and turns one
 * into the items the page shows, so it can be continued with `--resume`.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const readline = require('readline');
const { carried, levelOf } = require('./baggage');
const { toolSummary, clip, fileOf } = require('./rows');
const { isUuid } = require('./claude');
const { stripContext } = require('./chat');
const { plain } = require('../public/preview.js');

const LIST_LIMIT = 24;
const MAX_ITEMS = 400;
const TITLE_MAX = 80;
const RESULT_MAX = 2000;
// Sentences Flaude sends by itself during a relay start with this; they are not something the person typed.
const AUTO_MARK = '（這一句是';

function projectsDir(env = process.env) {
  return path.join(env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'projects');
}

// How a turn begins when the harness wrote it: another session's message, a summary after compaction, what a hook said.
const DELIVERED = ['Another Claude session sent a message', 'This session is being continued from a previous conversation',
  '[Request interrupted', 'Caveat: The messages below', AUTO_MARK];
// Only Claude Code's own hook events: a person may well begin a sentence with "React hook error".
const HOOK_SAID = /^(?:PreToolUse|PostToolUse|UserPromptSubmit|SessionStart|SessionEnd|SubagentStop|Stop|PreCompact|Notification)(?::[\w-]*)? hook /;
// Who a turn came from, as newer versions of Claude Code write it down; one with no such note is judged by its text.
const NOT_A_PERSON = ['peer', 'task_notification'];

/** Whether a piece of text is something a person could have typed: not a tag, not a harness preamble. */
function isTyped(text) {
  return Boolean(text) && !text.startsWith('<') && !DELIVERED.some((mark) => text.startsWith(mark)) && !HOOK_SAID.test(text);
}

/** Whether a transcript row is a turn of the person's at all (not a tool result's carrier, a note, a subagent's, a summary, another session's). */
function fromPerson(row) {
  if (!row || row.type !== 'user' || !row.message) return false;
  if (row.isMeta || row.isSidechain || row.isCompactSummary || row.isVisibleInTranscriptOnly) return false;
  return row.promptSource !== 'system' && !NOT_A_PERSON.includes(row.turnOrigin);
}

/** The text a person typed in one transcript row, or '' (tool results, hook output, slash-command records and turns a machine delivered are not typed). */
function typedText(row) {
  if (!fromPerson(row)) return '';
  const content = row.message.content;
  const parts = typeof content === 'string' ? [content]
    : Array.isArray(content) && !content.some((p) => p && p.type === 'tool_result')
      ? content.filter((p) => p && p.type === 'text').map((p) => String(p.text || '')) : [];
  return parts.map((t) => stripContext(t.trim())).filter(isTyped).join('\n\n');
}

const isMain = (row) => row && !row.isSidechain && row.message && (row.type === 'user' || row.type === 'assistant');

/** Claude Code's own note of the last prompt, when it is something typed: what stands in when the file holds no typed turn. */
function notedPrompt(rows) {
  const noted = rows.filter((row) => row && row.type === 'last-prompt' && typeof row.lastPrompt === 'string').pop();
  const text = noted ? stripContext(noted.lastPrompt.trim()) : '';
  return isTyped(text) ? text : '';
}

/** The name the person gave the session in Claude Code (/rename), the latest one: '' when none was given. */
function givenName(rows) {
  const named = rows.filter((row) => row && row.type === 'custom-title' && typeof row.customTitle === 'string' && row.customTitle.trim()).pop();
  return named ? clip(named.customTitle.trim(), TITLE_MAX) : '';
}

/** One pass over a transcript's rows → what the list shows about it. */
function summarize(rows) {
  const sum = tally(rows);
  const title = sum.title || clip(notedPrompt(rows).split('\n')[0], TITLE_MAX);
  return { title, given: givenName(rows), cwd: sum.cwd, turns: sum.turns, baggage: sum.baggage, level: levelOf(sum.baggage) };
}

function tally(rows) {
  const start = { title: '', cwd: '', turns: 0, baggage: 0, lastMsgId: '' };
  const sum = rows.filter(isMain).reduce((acc, row) => {
    const cwd = typeof row.cwd === 'string' && row.cwd ? row.cwd : acc.cwd;
    if (row.type === 'user') {
      const text = acc.title ? '' : typedText(row);
      return { ...acc, cwd, title: acc.title || clip(text.split('\n')[0], TITLE_MAX) };
    }
    const msg = row.message;
    if (!msg.usage || !msg.id) return { ...acc, cwd };
    return { ...acc, cwd, turns: acc.turns + (msg.id === acc.lastMsgId ? 0 : 1), lastMsgId: msg.id,
      baggage: carried(msg.usage) || acc.baggage };
  }, start);
  return sum;
}

/** What was last typed and how its answer begins: the line a chat list shows under a name. */
function lastExchange(rows) {
  const last = rows.filter(isMain).reduce((acc, row) => {
    if (row.type === 'assistant') return acc.reply ? acc : { ...acc, reply: plain(firstText(row.message.content)) };
    const text = typedText(row);
    // Something typed starts a new exchange: the answer shown is the one that follows it.
    return text ? { said: plain(text), reply: '' } : acc;
  }, { said: '', reply: '' });
  return last.said ? last : { ...last, said: plain(notedPrompt(rows)) };
}

function firstText(content) {
  const part = Array.isArray(content) ? content.find((p) => p && p.type === 'text' && String(p.text || '').trim()) : null;
  return part ? String(part.text) : '';
}

function resultText(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.map((p) => (p && p.type === 'text' ? String(p.text || '') : '')).join('\n');
}

function assistantItems(row, afterUser) {
  const content = Array.isArray(row.message.content) ? row.message.content : [];
  return content.flatMap((part, i) => {
    if (part.type === 'text' && part.text) return [{ kind: 'text', text: String(part.text), first: afterUser && i === 0 }];
    if (part.type === 'tool_use') {
      const file = fileOf(part.name, part.input);
      return [{ kind: 'tool', toolId: part.id, name: String(part.name || 'tool'), summary: toolSummary(part.input), ...(file ? { file } : {}),
        detail: clip(JSON.stringify(part.input || {}, null, 2), RESULT_MAX) }];
    }
    return [];
  });
}

/** When a row was written, as the record says it; nothing when it does not. */
function timeOf(row) {
  const ms = Date.parse(row.timestamp);
  return Number.isFinite(ms) ? { saidAt: ms } : {};
}

/** Transcript rows → the items of a conversation (what was typed, what Claude said, which tools ran). */
/** A sentence typed while Claude was at work (from a terminal, or from the phone into one): Claude Code keeps it as an attachment, not as a user row. */
const queuedText = (row) => (row && row.type === 'attachment' && !row.isSidechain && row.attachment && row.attachment.type === 'queued_command'
  && row.attachment.commandMode === 'prompt' && typeof row.attachment.prompt === 'string'
  ? row.attachment.prompt.replace(/<\/?pasted_content[^>]*>/g, '').trim() : '');

function transcriptItems(rows) {
  const results = Object.fromEntries(rows.filter(isMain).filter((row) => row.type === 'user' && Array.isArray(row.message.content))
    .flatMap((row) => row.message.content.filter((p) => p && p.type === 'tool_result')
      .map((p) => [p.tool_use_id, { result: clip(resultText(p.content), RESULT_MAX), isError: Boolean(p.is_error) }])));
  const built = rows.filter((row) => isMain(row) || queuedText(row)).reduce((acc, row) => {
    if (row.type === 'attachment') return { items: acc.items.concat({ kind: 'user', text: queuedText(row), ...timeOf(row) }), afterUser: true };
    if (row.type === 'user') {
      const text = typedText(row);
      return text ? { items: acc.items.concat({ kind: 'user', text, ...timeOf(row) }), afterUser: true } : acc;
    }
    const items = assistantItems(row, acc.afterUser).map((item) => (item.kind === 'tool' ? { ...item, ...results[item.toolId] } : item));
    const spoke = items.some((item) => item.kind === 'text');
    return { items: acc.items.concat(items), afterUser: acc.afterUser && !spoke };
  }, { items: [], afterUser: false });
  return built.items.slice(-MAX_ITEMS).map((item, i) => ({ ...item, id: `h${i}`, era: 0 }));
}

/** Whether the record's last round ran to its end: the last thing in it is Claude saying it is done, not a tool call or a sentence. */
function endedTurn(rows) {
  const last = rows.filter(isMain).pop();
  return Boolean(last) && last.type === 'assistant' && last.message.stop_reason === 'end_turn';
}

/** Reads the message rows of a transcript file; the bulky bookkeeping rows are skipped without parsing. */
async function readRows(file) {
  const rows = [];
  const lines = readline.createInterface({ input: fs.createReadStream(file, 'utf8'), crlfDelay: Infinity });
  for await (const line of lines) {
    if (line.startsWith('{"type":"api-request') || line.startsWith('{"type":"file-history')) continue;
    if (!(line.includes('"type":"user"') || line.includes('"type":"assistant"') || line.includes('"type":"last-prompt"') || line.includes('"type":"custom-title"') || line.includes('"type":"queued_command"'))) continue;
    try { rows.push(JSON.parse(line)); } catch { /* a half-written last line */ }
  }
  return rows;
}

async function transcriptFiles(dir) {
  const projects = await fs.promises.readdir(dir, { withFileTypes: true }).catch(() => []);
  const nested = await Promise.all(projects.filter((d) => d.isDirectory()).map(async (project) => {
    const folder = path.join(dir, project.name);
    const names = await fs.promises.readdir(folder).catch(() => []);
    const files = names.filter((name) => name.endsWith('.jsonl') && isUuid(name.slice(0, -6)));
    return Promise.all(files.map(async (name) => {
      const file = path.join(folder, name);
      const stat = await fs.promises.stat(file).catch(() => null);
      return stat ? { id: name.slice(0, -6), file, at: stat.mtimeMs, size: stat.size } : null;
    }));
  }));
  return nested.flat().filter(Boolean);
}

/** @param {{dir?:string, limit?:number}} [opts] */
function createSessions({ dir = projectsDir(), limit = LIST_LIMIT } = {}) {
  let cache = {};

  /**
   * The most recent conversations, newest first. Transcripts that have not changed are not read again.
   * @param {{keep?:string[]}} [opts] sessions to list however old they are (the ones running right now)
   */
  async function list({ keep = [] } = {}) {
    const sorted = (await transcriptFiles(dir)).sort((a, b) => b.at - a.at);
    const recent = sorted.slice(0, limit).concat(sorted.slice(limit).filter((entry) => keep.includes(entry.id)));
    const entries = [];
    for (const entry of recent) {
      const key = `${entry.file}:${entry.at}:${entry.size}`;
      const rows = cache[key] ? null : await readRows(entry.file);
      const summary = cache[key] || { ...summarize(rows), ...lastExchange(rows) };
      entries.push({ key, value: { id: entry.id, at: entry.at, ...summary } });
    }
    cache = Object.fromEntries(entries.map((e) => { const { id, at, ...summary } = e.value; return [e.key, summary]; }));
    // One that is running is listed even before anything was typed into it.
    return entries.map((e) => e.value).filter((s) => s.cwd && (s.title || keep.includes(s.id)));
  }

  /** @returns {Promise<null|{id:string, cwd:string, title:string, turns:number, baggage:number, items:Array, ended:boolean}>} */
  async function load(id) {
    if (!isUuid(id)) return null;
    const found = (await transcriptFiles(dir)).find((entry) => entry.id === id);
    if (!found) return null;
    const rows = await readRows(found.file);
    const summary = summarize(rows);
    if (!summary.cwd) return null;
    return { id, cwd: summary.cwd, title: summary.title, turns: summary.turns, baggage: summary.baggage, items: transcriptItems(rows), ended: endedTurn(rows) };
  }

  return { list, load };
}

module.exports = { createSessions, summarize, lastExchange, transcriptItems, typedText, endedTurn, projectsDir };
