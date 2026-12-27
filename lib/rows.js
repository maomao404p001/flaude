/**
 * Turns one line of `claude --output-format stream-json` into a short list of operations.
 * Shapes were taken from a real run (claude 2.1.346, 2026-12-13), not from memory:
 *   system/init · stream_event (content_block_start|delta, with api_message_id + event.index) ·
 *   assistant (one content block per row, carries usage) · user (tool_result) · result (is_error, result).
 * Rows that belong to a sub-agent (parent_tool_use_id set) are not the thread's: its tool calls become
 * steps of the tool line that started it (lib/subagents.js), the rest of them is passed over.
 */
const { readRun } = require('./testrun');
const { carried } = require('./baggage');
const { readLimits } = require('./limits');

const SUMMARY_KEYS = ['description', 'file_path', 'command', 'pattern', 'query', 'url', 'prompt', 'skill', 'path'];
const SUMMARY_MAX = 90;
const RESULT_MAX = 2000;
const DIFF_MAX = 4000;
const HINT_MAX = 300;
// Claude Code calls asking every time "default" in what it reports and "manual" in what it is started with.
const MODE_NAMES = { default: 'manual', manual: 'manual', auto: 'auto', acceptEdits: 'acceptEdits', plan: 'plan' };

function clip(text, max) {
  const flat = String(text);
  return flat.length > max ? `${flat.slice(0, max)}…` : flat;
}

/** The file a tool works on, whole (the summary is clipped), when it is a full path: a click on the line opens it. */
function fileOf(name, input) {
  if (!input || typeof input !== 'object') return '';
  const file = typeof input.file_path === 'string' ? input.file_path : typeof input.notebook_path === 'string' ? input.notebook_path : '';
  return /^([A-Za-z]:[\\/]|\/)/.test(file) ? file : '';
}

/** One line that says what a tool call is doing. */
function toolSummary(input, name) {
  if (!input || typeof input !== 'object') return '';
  // Flaude's Html tool: its title, or what it is; the markup itself is no summary (it shows in the frame below).
  if (name === 'mcp__flaude__Site') { let host = ''; try { host = new URL(String(input.url)).host; } catch { host = ''; } return clip([input.name, host].filter((one) => typeof one === 'string' && one).join(' · '), SUMMARY_MAX); }
  if (name === 'mcp__flaude__Html') return typeof input.title === 'string' && input.title.trim() ? clip(input.title.trim(), SUMMARY_MAX) : 'HTML';
  // The actions (lib/actiontool.js): which one; the line is rewritten once Flaude has it (套了…, 記成動作：…).
  if (name === 'mcp__flaude__Sift') return clip(`本機模型找：${String(input.question || '').replace(/\s+/g, ' ').trim()}`, SUMMARY_MAX);
  if (name === 'mcp__flaude__Actions') return typeof input.query === 'string' && input.query.trim() ? clip(`找動作：${input.query.trim()}`, SUMMARY_MAX) : '找動作';
  if (name === 'mcp__flaude__Act' || name === 'mcp__flaude__Keep') return clip(String(input.says || input.name || '').replace(/\s+/g, ' ').trim(), SUMMARY_MAX);
  const key = SUMMARY_KEYS.find((k) => typeof input[k] === 'string' && input[k].trim());
  const text = key ? input[key] : Object.values(input).find((v) => typeof v === 'string' && v.trim()) || '';
  return clip(String(text).replace(/\s+/g, ' ').trim(), SUMMARY_MAX);
}

function resultText(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.map((part) => (part && part.type === 'text' ? String(part.text || '') : '')).join('\n');
}

/** What an edit takes out and puts in, for the tools that change a file; null for the others. */
function diffOf(name, input, max = DIFF_MAX) {
  if (!input || typeof input !== 'object') return null;
  // Flaude's Site tool writes a userscript: shown as Edit or Write shows a change, under the script's own name.
  if (name === 'mcp__flaude__Site' && typeof input.name === 'string') {
    const file = `tampermonkey-${input.name}/${input.name}.user.js`;
    if (typeof input.source === 'string') return { file, del: '', add: clip(input.source, max) };
    if (typeof input.old_string === 'string') return { file, del: clip(input.old_string, max), add: clip(String(input.new_string || ''), max) };
    return null;
  }
  if (typeof input.file_path !== 'string') return null;
  if (name === 'Edit') return { file: input.file_path, del: clip(input.old_string || '', max), add: clip(input.new_string || '', max) };
  if (name === 'Write') return { file: input.file_path, del: '', add: clip(input.content || '', max) };
  return null;
}

function fromStream(row) {
  const ev = row.event || {};
  const key = `${row.api_message_id || 'msg'}:${ev.index}`;
  if (ev.type === 'content_block_start' && ev.content_block && ev.content_block.type === 'text') {
    return [{ op: 'textStart', key, msgId: row.api_message_id }];
  }
  if (ev.type === 'content_block_delta' && ev.delta && ev.delta.type === 'text_delta') {
    return [{ op: 'textDelta', key, msgId: row.api_message_id, text: String(ev.delta.text || '') }];
  }
  return [];
}

function fromAssistant(row) {
  const msg = row.message || {};
  const content = Array.isArray(msg.content) ? msg.content : [];
  const blocks = content.flatMap((part) => {
    if (part.type === 'text') return [{ op: 'textFull', msgId: msg.id, text: String(part.text || '') }];
    if (part.type === 'tool_use') {
      const diff = diffOf(part.name, part.input);
      const file = fileOf(part.name, part.input);
      return [{ op: 'tool', toolId: part.id, name: String(part.name || 'tool'), summary: toolSummary(part.input, part.name), ...(file ? { file } : {}),
        detail: clip(JSON.stringify(part.input || {}, null, 2), RESULT_MAX), ...(diff ? { diff } : {}) }];
    }
    return [];
  });
  const usage = msg.usage ? [{ op: 'usage', msgId: msg.id, carried: carried(msg.usage) }] : [];
  return blocks.concat(usage);
}

function fromUser(row) {
  // A line written to claude, said back as claude takes it up.
  if (row.isReplay) return typeof row.uuid === 'string' ? [{ op: 'heard', uuid: row.uuid }] : [];
  const content = row.message && Array.isArray(row.message.content) ? row.message.content : [];
  // Claude Code notes beside a result why a tool did not run: a hook of the person's refused it.
  const notes = Array.isArray(row.tool_result_meta) ? row.tool_result_meta : [];
  const byHook = (toolId) => notes.some((note) => note && note.id === toolId && note.refused_by === 'hook');
  return content
    .filter((part) => part && part.type === 'tool_result')
    .map((part) => {
      const whole = resultText(part.content);
      // A test run is read from the whole output: its summary is at the end, past what the line keeps.
      const run = readRun(whole);
      return { op: 'toolResult', toolId: part.tool_use_id, isError: Boolean(part.is_error),
        text: clip(whole, RESULT_MAX), ...(run ? { run } : {}), ...(byHook(part.tool_use_id) ? { hook: true } : {}) };
    });
}

const LOADED_MAX = 400;
const plainString = (value) => typeof value === 'string' && value.length > 0 && value.length <= 500;

/** What the session says it started with: the skills, MCP servers, plugins and memory folder (lib/carries.js). */
function loadedOf(row) {
  const list = (value) => (Array.isArray(value) ? value.slice(0, LOADED_MAX) : []);
  return {
    skills: list(row.skills).filter(plainString),
    mcp: list(row.mcp_servers).filter((one) => one && plainString(one.name))
      .map((one) => ({ name: one.name, status: plainString(one.status) ? one.status : '', source: plainString(one.source) ? one.source : '' })),
    plugins: list(row.plugins).filter((one) => one && plainString(one.name) && plainString(one.path)).map((one) => ({ name: one.name, path: one.path })),
    memory: row.memory_paths && plainString(row.memory_paths.auto) ? row.memory_paths.auto : '',
  };
}

function fromSystem(row) {
  if (row.subtype === 'init') {
    const says = ['skills', 'mcp_servers', 'plugins', 'memory_paths'].some((key) => key in row);
    return [{ op: 'init', sessionId: row.session_id, ...(says ? { loaded: loadedOf(row) } : {}), ...(row.model ? { model: String(row.model) } : {}),
      ...(MODE_NAMES[row.permissionMode] ? { permMode: MODE_NAMES[row.permissionMode] } : {}),
      ...(Array.isArray(row.terminal_slash_commands) ? { terminalOnly: row.terminal_slash_commands.filter((name) => typeof name === 'string') } : {}) }];
  }
  if (row.subtype === 'status') {
    const permMode = MODE_NAMES[row.permissionMode] || '';
    // "requesting" comes with every request to the model: it says nothing the stream does not.
    return row.status === 'requesting' ? [] : [{ op: 'status', status: typeof row.status === 'string' ? row.status : '', permMode }];
  }
  if (row.subtype === 'compact_boundary') {
    const meta = row.compact_metadata || {};
    return [{ op: 'compact', pre: Number(meta.pre_tokens) || 0, post: Number(meta.post_tokens) || 0 }];
  }
  if (row.subtype === 'background_tasks_changed') return [{ op: 'tasks', count: Array.isArray(row.tasks) ? row.tasks.length : 0 }];
  return fromTask(row);
}

// A task still under way, by what task_updated says.
const UNDER_WAY = ['running', 'pending'];

/** A sub-agent started, at work, or ended (seen with claude 2.1.346: task_started, task_progress, task_updated, task_notification). */
function fromTask(row) {
  const toolId = typeof row.tool_use_id === 'string' ? row.tool_use_id : '';
  const taskId = typeof row.task_id === 'string' ? row.task_id : '';
  const usage = row.usage || {};
  if (row.subtype === 'task_started') {
    return [{ op: 'agentStart', toolId, taskId, description: clip(String(row.description || ''), SUMMARY_MAX),
      agentType: String(row.subagent_type || ''), background: row.is_backgrounded === true }];
  }
  if (row.subtype === 'task_progress') {
    return [{ op: 'agentProgress', toolId, taskId, doing: clip(String(row.description || ''), SUMMARY_MAX), tools: Number(usage.tool_uses) }];
  }
  if (row.subtype === 'task_updated') {
    const status = row.patch && typeof row.patch.status === 'string' ? row.patch.status : '';
    return status && !UNDER_WAY.includes(status) ? [{ op: 'agentEnd', taskId, status }] : [];
  }
  if (row.subtype === 'task_notification') {
    const report = row.handback_report && typeof row.handback_report.text === 'string' ? clip(row.handback_report.text.replace(/\s+/g, ' ').trim(), SUMMARY_MAX) : '';
    return [{ op: 'agentEnd', toolId, taskId, status: String(row.status || ''), ms: Number(usage.duration_ms) || 0, report }];
  }
  return [];
}

// How a sub-agent hands its report back: the end of its work, not a step of it.
const HANDBACK = 'SubagentHandback';

/** A sub-agent's own row: each tool it calls is a step under the line that started it. */
function fromSub(row) {
  if (row.type !== 'assistant') return [];
  const content = row.message && Array.isArray(row.message.content) ? row.message.content : [];
  return content.filter((part) => part && part.type === 'tool_use' && part.name !== HANDBACK)
    .map((part) => ({ op: 'agentStep', toolId: row.parent_tool_use_id, name: String(part.name || 'tool'), summary: toolSummary(part.input) }));
}

/** What claude asks of whoever started it: may a tool be used (a permission, a question, a plan), or something Flaude has no answer to. */
function fromControl(row) {
  const req = row.request || {};
  if (req.subtype !== 'can_use_tool') return [{ op: 'control', requestId: String(row.request_id), subtype: String(req.subtype || '') }];
  return [{ op: 'ask', requestId: String(row.request_id), tool: String(req.tool_name || 'tool'), input: req.input && typeof req.input === 'object' ? req.input : {},
    toolUseId: String(req.tool_use_id || ''), description: typeof req.description === 'string' ? req.description : '',
    suggestions: Array.isArray(req.permission_suggestions) ? req.permission_suggestions : [] }];
}

function fromAnswer(row) {
  const res = row.response || {};
  return [{ op: 'answer', requestId: String(res.request_id || ''), ok: res.subtype === 'success', response: res.response && typeof res.response === 'object' ? res.response : {} }];
}

/** What Claude Code guesses the person says next, after a turn (seen with claude 2.1.347, from the second turn on). Too long is no hint. */
function fromHint(row) {
  const text = typeof row.suggestion === 'string' ? row.suggestion.replace(/\s+/g, ' ').trim() : '';
  return text && text.length <= HINT_MAX ? [{ op: 'hint', text }] : [];
}

/** @returns {Array<{op:string}>} */
function interpretRow(row) {
  if (!row || typeof row !== 'object') return [];
  if (row.parent_tool_use_id) return fromSub(row);
  if (row.type === 'system') return fromSystem(row);
  if (row.type === 'control_request') return fromControl(row);
  if (row.type === 'control_cancel_request') return [{ op: 'askGone', requestId: String(row.request_id) }];
  if (row.type === 'control_response') return fromAnswer(row);
  if (row.type === 'prompt_suggestion') return fromHint(row);
  // A line taken up (seen with claude 2.1.347). A command Claude Code answers by itself (/clear, which it cannot do
  // here) is not said back as a user row: this is then the only word that its round is the line's own.
  if (row.type === 'command_lifecycle') return row.state === 'started' && typeof row.command_uuid === 'string' ? [{ op: 'heard', uuid: row.command_uuid }] : [];
  if (row.type === 'conversation_reset') return [{ op: 'reset' }];
  if (row.type === 'rate_limit_event') { const limits = readLimits(row.rate_limit_info); return limits ? [{ op: 'limits', limits }] : []; }
  if (row.type === 'stream_event') return fromStream(row);
  if (row.type === 'assistant') return fromAssistant(row);
  if (row.type === 'user') return fromUser(row);
  if (row.type === 'result') return [{ op: 'done', isError: Boolean(row.is_error), text: String(row.result || '') }];
  return [];
}

/** Splits a byte stream into JSON rows; a line that is not JSON is skipped. */
function createLineReader(onRow) {
  const { StringDecoder } = require('string_decoder');
  const decoder = new StringDecoder('utf8');
  let rest = '';
  return (chunk) => {
    const lines = (rest + decoder.write(chunk)).split('\n');
    rest = lines[lines.length - 1];
    lines.slice(0, -1).forEach((line) => {
      if (!line.trim()) return;
      let row;
      try { row = JSON.parse(line); } catch { return; /* not a JSON row: nothing to show */ }
      onRow(row);
    });
  };
}

module.exports = { interpretRow, toolSummary, fileOf, createLineReader, clip, diffOf };
