/**
 * Chat mode: a conversation that carries almost nothing. Claude starts without the user's rules,
 * hooks, skills and MCP servers (measured 2026-12-13: 6,662 tokens at the first sentence, against
 * 80,000-90,000 for a full conversation), and can only read files and look things up.
 *
 * What it knows about the person comes per sentence instead of at the start: before a sentence is
 * sent, the scout runs their lookup hooks (optional scripts of their own, written as Claude Code
 * UserPromptSubmit hooks: a project lookup, a notes picker) and puts what they print in front of the
 * sentence. With no lookup hooks, the sentence goes as it is.
 */
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const CHAT_TOOLS = 'Read,WebSearch,WebFetch';
// No --bare (API key only, metered); the user's default model, unless the tile was asked for another (lib/claude.js).
const LEAN_ARGS = ['--setting-sources', 'project', '--strict-mcp-config', '--disable-slash-commands',
  '--tools', CHAT_TOOLS, '--allowedTools', CHAT_TOOLS];
const PROMPT_FILE = path.join(__dirname, 'chat-prompt.md');
const MAX_CONTEXT = 6000;

/** The sentence as claude gets it: what the scout found first, then exactly what was typed. */
function withContext(context, sentence) {
  const found = String(context || '').trim();
  if (!found) return sentence;
  return `<flaude-context>\n${found.slice(0, MAX_CONTEXT)}\n</flaude-context>\n\n${sentence}`;
}

// Put in front of a sentence by Flaude: what the scout found (chat), and what the person's own `!` commands printed (lib/bang.js).
const FRONT_TAGS = ['flaude-context', 'flaude-shell'];

/** The reverse of withContext and withShell: what was typed, from a sentence as it was sent. */
function stripContext(text) {
  let value = String(text);
  for (let tag = FRONT_TAGS.find((one) => value.startsWith(`<${one}>`)); tag; tag = FRONT_TAGS.find((one) => value.startsWith(`<${one}>`))) {
    const end = value.lastIndexOf(`</${tag}>`);
    if (end === -1) return value;
    value = value.slice(end + tag.length + 3).trim();
  }
  return value;
}

/** Runs one hook script the way Claude Code would on UserPromptSubmit. Resolves '' on any trouble. */
function runHook(file, input, timeoutMs) {
  return new Promise((resolve) => {
    if (!fs.existsSync(file)) { resolve(''); return; }
    const child = spawn(process.execPath, [file], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
    let out = '';
    let done = false;
    const finish = (text) => { if (!done) { done = true; clearTimeout(timer); resolve(text); } };
    // The child is one this module started; a hook that hangs must not hold the sentence back.
    const timer = setTimeout(() => { child.kill(); finish(''); }, timeoutMs);
    child.stdout.on('data', (chunk) => { out = (out + chunk.toString('utf8')).slice(0, MAX_CONTEXT); });
    child.on('error', () => finish(''));
    child.on('close', (code) => finish(code === 0 ? out.trim() : ''));
    child.stdin.on('error', () => { /* the hook did not read its input; close reports the rest */ });
    child.stdin.end(JSON.stringify(input));
  });
}

/**
 * @param {{hooks:string[], home:string, timeoutMs?:number}} opts hook scripts to run, and the folder
 *   they should treat as the working folder (the home folder)
 * @returns {(job:{sentence:string, sessionId:string})=>Promise<string>}
 */
function createScout({ hooks, home, timeoutMs = 4000 }) {
  return async function scout({ sentence, sessionId }) {
    const input = { hook_event_name: 'UserPromptSubmit', prompt: sentence, cwd: home, session_id: sessionId };
    const found = await Promise.all(hooks.map((file) => runHook(file, input, timeoutMs)));
    return found.filter(Boolean).join('\n\n');
  };
}

/**
 * Which lookup hooks to run: the ones named in the setting (separated as PATH is) and the ones listed in
 * `<data>/lookup-hooks.json` (an array of script paths). None by default.
 * @param {{dataDir:string, setting?:string}} from
 * @returns {string[]}
 */
function lookupHooks({ dataDir, setting = '' }) {
  const named = String(setting).split(path.delimiter);
  let listed = [];
  try { listed = JSON.parse(fs.readFileSync(path.join(dataDir, 'lookup-hooks.json'), 'utf8')); } catch { listed = []; }
  const all = named.concat(Array.isArray(listed) ? listed : []).filter((file) => typeof file === 'string').map((file) => file.trim()).filter(Boolean);
  return all.filter((file, at) => all.indexOf(file) === at);
}

module.exports = { createScout, withContext, stripContext, lookupHooks, LEAN_ARGS, PROMPT_FILE, CHAT_TOOLS };
