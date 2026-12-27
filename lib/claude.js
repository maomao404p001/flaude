/**
 * One long-lived `claude` process per conversation, talking stream-json on stdin/stdout.
 * Subscription login only: never `--bare`, never an API key. A new session takes the person's default model; `--model`
 * is given only when the person asked a tile for another one (`/model <name>`), once: a session keeps the model it
 * was last started with (claude 2.1.347, tried 2026-12-18: `--resume` alone kept haiku after the default became opus).
 * Their hooks, rules and MCP servers load as usual — that is wanted.
 */
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { createLineReader } = require('./rows');
const { LEAN_ARGS, PROMPT_FILE } = require('./chat');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// A model as Claude Code takes it: an alias (opus, sonnet, haiku, fable) or a full name, with [1m] for the long context.
const MODEL = /^[a-z][a-z0-9.-]{1,62}(\[1m\])?$/i;
// What needs a yes (a permission, a question with options, a plan) is asked on stdout and answered on stdin:
// `--permission-prompt-tool stdio`, seen working against claude 2.1.346 (2026-12-13).
// --replay-user-messages: claude says each line back when it takes it up, which is how a round is known to be that line's.
const BASE_ARGS = ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--replay-user-messages',
  '--include-partial-messages', '--verbose', '--permission-prompt-tool', 'stdio', '--permission-mode', 'auto'];
// The modes a tile can be in. Skipping every check is not one of them.
const MODES = ['auto', 'manual', 'acceptEdits', 'plan'];
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
// After a turn claude guesses what the person says next (`prompt_suggestion`). A claude from before this flag refuses
// to start with it, so it is given only once `claude --help` has been seen to name it (learnFlags).
const HINT_ARGS = ['--prompt-suggestions', 'true'];
let hintsKnown = false;
// Agents of Flaude's own (lib/hands.js) are given as a file; an older claude takes them only as JSON on the line, and gets none.
let agentsKnown = false;
const CHECK_TIMEOUT_MS = 20000;

// Variables that tie a process to the Claude Code session that happened to start this server.
// A conversation started here is its own session, so they must not leak into it.
const SESSION_VARS = ['CLAUDECODE', 'CLAUDE_PID', 'CLAUDE_EFFORT', 'CLAUDE_CODE_ENTRYPOINT', 'CLAUDE_CODE_SESSION_ID',
  'CLAUDE_CODE_CHILD_SESSION', 'CLAUDE_CODE_CHILD_NOTES_DIR', 'CLAUDE_CODE_MESSAGING_SOCKET',
  'CLAUDE_CODE_MESSAGING_TOKEN', 'CLAUDE_CODE_SESSION_ATTENDED', 'CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS',
  'CLAUDE_CODE_STARTER_READS_FOLDER_SETTINGS', 'CLAUDE_CODE_EXECPATH', 'ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN'];

function isUuid(value) {
  return typeof value === 'string' && UUID.test(value);
}

/**
 * @param {{sessionId?:string, resume?:string, lean?:boolean, promptFile?:string, mode?:string}} which a new session id, or the id
 *   of a session to continue; `lean` is chat mode (see lib/chat.js); `promptFile` is appended to the system prompt;
 *   `mode` is the permission mode a work conversation starts in
 */
function claudeArgs({ sessionId, resume, fork, lean, promptFile, mode = 'auto', mcpConfig, hints = false, settings = '', model = '', effort = '', agents = '', unkept = false }) {
  if (!MODES.includes(mode)) throw new Error('permission mode is not one of Flaude\'s');
  if (model && !MODEL.test(model)) throw new Error('model is not a model name');
  if (effort && !EFFORTS.includes(effort)) throw new Error('effort is not one of claude\'s');
  // A chat can only read and look things up: it has no mode to be in.
  const common = lean || mode === 'auto' ? BASE_ARGS : BASE_ARGS.slice(0, -1).concat(mode);
  const prompted = common.concat(lean ? LEAN_ARGS : [], promptFile ? ['--append-system-prompt-file', promptFile] : []);
  // Flaude's own tools (lib/htmlmcp.js), added beside the person's MCP servers; a chat has only these.
  const tooled = mcpConfig ? prompted.concat(['--mcp-config', mcpConfig]) : prompted;
  const hinted = hints ? tooled.concat(HINT_ARGS) : tooled;
  // What a conversation in a copy of a project may not do (lib/tries.js), beside the person's own settings.
  const ruled = settings ? hinted.concat(['--settings', settings]) : hinted;
  // Another model, asked for in the tile: given once, and the session keeps it.
  const modeled = model ? ruled.concat(['--model', model]) : ruled;
  // How hard it thinks: 狂燒 gives a check the most (lib/checks.js effortFor).
  const forced = effort ? modeled.concat(['--effort', effort]) : modeled;
  const handed = agents ? forced.concat(['--agents', agents]) : forced;
  // A question of Flaude's own (lib/cruise.js) leaves no session behind to stand in the list.
  const base = unkept ? handed.concat('--no-session-persistence') : handed;
  if (resume) {
    if (!isUuid(resume)) throw new Error('resume id is not a uuid');
    // A fork begins with all of the first session and goes its own way under a new id (read from the init row).
    return base.concat(['--resume', resume], fork ? ['--fork-session'] : []);
  }
  if (!isUuid(sessionId)) throw new Error('session id is not a uuid');
  return base.concat(['--session-id', sessionId]);
}

/** A copy of the environment for the claude process: session-bound variables and API keys removed. */
function claudeEnv(env) {
  const kept = Object.fromEntries(Object.entries(env).filter(([key]) => !SESSION_VARS.includes(key)));
  // Some setups have a hook that forwards each prompt to other models. Flaude already does that itself,
  // so the hook is told not to; where no such hook exists the variable means nothing.
  return { ...kept, OTHER_MODELS_FANOUT: '0' };
}

/**
 * The absolute path of an executable, from PATH only. A bare name would let Windows pick up a file of
 * that name sitting in the working folder — and the working folder can be any project.
 */
function findOnPath(env, names) {
  const dirs = String(env.PATH || env.Path || '').split(path.delimiter).filter((dir) => dir && path.isAbsolute(dir));
  const candidates = dirs.flatMap((dir) => names.map((name) => path.join(dir, name)));
  return candidates.find((file) => { try { return fs.statSync(file).isFile(); } catch { return false; } }) || null;
}

function findClaude(env, names = process.platform === 'win32' ? ['claude.exe', 'claude.cmd'] : ['claude']) {
  return findOnPath(env, names);
}

/** spawn() arguments for an executable that may be a Windows .cmd shim (which needs the shell). */
function launch(exe) {
  const viaShell = /\.cmd$/i.test(exe);
  return { file: viaShell ? `"${exe}"` : exe, shell: viaShell };
}

const knowsHints = (help) => /^\s*--prompt-suggestions\b/m.test(String(help));
const knowsAgentsFile = (help) => /^\s*--agents <json-or-file>/m.test(String(help));

/** Asks the installed claude which of the newer flags it knows. Until it has answered, and when it cannot, none is used. */
function learnFlags(env = process.env) {
  const exe = findClaude(env);
  if (!exe) return Promise.resolve(false);
  return new Promise((resolve) => {
    const { file, shell } = launch(exe);
    const child = spawn(file, ['--help'], { env: claudeEnv(env), shell, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
    const chunks = [];
    child.stdout.on('data', (chunk) => chunks.push(chunk));
    child.on('error', () => resolve(false));
    child.on('close', () => {
      const help = Buffer.concat(chunks).toString('utf8');
      hintsKnown = knowsHints(help);
      agentsKnown = knowsAgentsFile(help);
      resolve(hintsKnown);
    });
  });
}

/**
 * Is Claude Code installed and logged in? Asked before the first message so a beginner gets a sentence, not a failure.
 * @returns {Promise<'ok'|'missing'|'login'>} an older CLI without `auth status` counts as ok.
 */
function checkClaude(env = process.env) {
  const exe = findClaude(env);
  if (!exe) return Promise.resolve('missing');
  return new Promise((resolve) => {
    const { file, shell } = launch(exe);
    const child = spawn(file, ['auth', 'status'], { env: claudeEnv(env), shell, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
    const chunks = [];
    const timer = setTimeout(() => resolve('ok'), CHECK_TIMEOUT_MS);
    child.stdout.on('data', (chunk) => chunks.push(chunk));
    child.on('error', () => { clearTimeout(timer); resolve('ok'); });
    child.on('close', () => {
      clearTimeout(timer);
      resolve(readAuthStatus(Buffer.concat(chunks).toString('utf8')));
    });
  });
}

function readAuthStatus(text) {
  try { return JSON.parse(text).loggedIn === false ? 'login' : 'ok'; } catch { return 'ok'; }
}

/**
 * One sentence as claude reads it on stdin. Pictures go ahead of the text as base64 image blocks
 * (verified against claude 2.1.346, in a lean chat and in a full conversation).
 * @param {string} text  @param {Array<{type:string, data:string}>} [images] already checked at the HTTP boundary
 * @param {string} [uuid] the id claude says the line back under (verified against claude 2.1.346: a `user` row with isReplay, as its round begins)
 */
function userLine(text, images = [], uuid = '') {
  const blocks = images.map((image) => ({ type: 'image', source: { type: 'base64', media_type: image.type, data: image.data } }));
  const content = blocks.length ? blocks.concat({ type: 'text', text }) : text;
  return `${JSON.stringify({ type: 'user', ...(uuid ? { uuid } : {}), message: { role: 'user', content } })}\n`;
}

/** Stops the answer in progress; the session stays usable (verified against claude 2.1.346: the round ends with an error result). */
function interruptLine() {
  return controlLine(crypto.randomUUID(), { subtype: 'interrupt' });
}

/** Something asked of claude on the control channel (its permission mode, what commands it has); the answer comes back under the same id. */
function controlLine(requestId, request) {
  return `${JSON.stringify({ type: 'control_request', request_id: requestId, request })}\n`;
}

/** The answer to something claude asked (may this tool be used?), or a refusal of something Flaude does not do. */
function responseLine(requestId, response, error) {
  const body = error ? { subtype: 'error', request_id: requestId, error } : { subtype: 'success', request_id: requestId, response };
  return `${JSON.stringify({ type: 'control_response', response: body })}\n`;
}

/**
 * @param {{cwd:string, sessionId?:string, resume?:string, fork?:boolean, lean?:boolean, mode?:string, onRow:(row:object)=>void, onExit:(code:number|null, why:string)=>void}} opts
 * @returns {{pid:number, send:(text:string, images?:Array)=>void, interrupt:()=>void, close:()=>void,
 *   control:(request:object)=>string, respond:(requestId:string, response:object)=>void, refuse:(requestId:string, why:string)=>void}}
 */
function spawnClaude({ cwd, sessionId, resume, fork, lean, mode, onRow, onExit, promptFile: chosen, mcpConfig, settings, model, effort, agents: hands = '', accountEnv = {}, unkept }) {
  const exe = findClaude(process.env);
  if (!exe) throw new Error('找不到 claude 指令');
  // Every argument is fixed text, a validated uuid, or the path of a prompt file Flaude wrote itself — quoted when
  // a .cmd shim needs the shell, since the install folder may contain spaces.
  const { file, shell } = launch(exe);
  // A chat's: Flaude's own prompt, or the copy with the projects named that it wrote into its data folder. Work's: lib/work-prompt.md.
  const prompt = chosen || (lean ? PROMPT_FILE : '');
  const promptFile = prompt && shell ? `"${prompt}"` : prompt;
  const tools = mcpConfig && shell ? `"${mcpConfig}"` : mcpConfig;
  const rules = settings && shell ? `"${settings}"` : settings;
  const agents = !agentsKnown || !hands ? '' : shell ? `"${hands}"` : hands;
  // A copy of a project that was taken or dropped (lib/tries.js), or a folder moved away.
  if (cwd && !fs.existsSync(cwd)) throw new Error(`這個資料夾不在了：${cwd}`);
  const child = spawn(file, claudeArgs({ sessionId, resume, fork, lean, promptFile, mode, mcpConfig: tools, hints: hintsKnown, settings: rules, model, effort, agents, unkept }), {
    // accountEnv: which of the person's accounts it runs on (lib/accounts.js).
    cwd, env: { ...claudeEnv(process.env), ...accountEnv }, shell, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'],
  });
  let errTail = '';
  let ended = false;
  const finish = (code, why) => { if (!ended) { ended = true; onExit(code, why); } };
  child.stdout.on('data', createLineReader(onRow));
  child.stderr.on('data', (chunk) => { errTail = (errTail + chunk.toString('utf8')).slice(-600); });
  child.stdin.on('error', () => { /* the process is gone; onExit reports it */ });
  child.on('error', (err) => finish(null, err.message));
  // 'close', not 'exit': the last rows on stdout must be read before the process counts as gone.
  child.on('close', (code) => finish(code, errTail.trim()));
  const write = (line) => { if (child.stdin.writable) child.stdin.write(line); };
  return {
    pid: child.pid,
    replays: true,
    send: (text, images, uuid) => write(userLine(text, images, uuid)),
    interrupt: () => write(interruptLine()),
    control: (request) => { const requestId = crypto.randomUUID(); write(controlLine(requestId, request)); return requestId; },
    respond: (requestId, response) => write(responseLine(requestId, response)),
    refuse: (requestId, why) => write(responseLine(requestId, null, why)),
    // Closing stdin lets claude finish what it is doing and exit on its own. Nothing is force-stopped.
    close: () => { if (child.stdin.writable) child.stdin.end(); },
  };
}

module.exports = { launch, spawnClaude, checkClaude, learnFlags, knowsHints, knowsAgentsFile, readAuthStatus, claudeArgs, claudeEnv, findClaude, findOnPath, userLine, controlLine, responseLine, isUuid, BASE_ARGS, MODES };
