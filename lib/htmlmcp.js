#!/usr/bin/env node
/**
 * The MCP server a claude process of Flaude's is started with (`--mcp-config`, beside the person's own
 * servers). It offers Html and Look, and in a work conversation the three tools of the action system (Actions, Act,
 * Keep: lib/actionsmcp.js); it speaks MCP's JSON-RPC over stdio by hand, and passes each call to the Flaude server
 * over loopback with this process's key (FLAUDE_TOOL_URL for Html, FLAUDE_LOOK_URL for Look, FLAUDE_ACT_URL for
 * the actions, FLAUDE_TOOL_KEY). It holds no state and touches nothing on the machine itself.
 */
const { ACTION_TOOLS, ACTIONS_NOTE } = require('./actionsmcp');

const CALL_TIMEOUT_MS = 120000;
const { SITE, SITE_NOTE } = require('./sitemcp');
const { SIFT, SIFT_NOTE } = require('./siftmcp');

const DESCRIPTION = [
  'For a document you write yourself (for a page the project already serves on localhost, use Look instead).',
  'Render an HTML document in the user\'s real browser (a sandboxed frame shown in the Flaude tile under this call) and read back what happened:',
  'layout problems first, with their causes as DevTools would show them (an element wider or taller than its container, with the descendant that',
  'sticks out, how far past each ancestor, and the computed values that usually explain it; clipped text with its scroll and client sizes;',
  'zero-sized containers; content outside the frame), each with its chain of ancestors and their display, position, box, overflow, flex or grid',
  'values, margins and paddings; uncaught errors with line numbers, console output, resources that failed or were blocked, the frame and document',
  'size, the box, font, colours and ancestor chain of each CSS selector in `measure`, the structure as laid out, the visible text, and a picture',
  'redrawn from the DOM (not a screenshot: the first line says what it could not show, such as images, canvases or web fonts).',
  'Pass `viewports` (for example [390, 1280]) to lay the document out at those widths too and get their problems.',
  'Use it after writing or changing front-end code (a component, a page, a layout, a chart) to see the result, and read the read-back before saying',
  'it is done; render again after each fix. For checking layout it beats taking screenshots with an outside browser tool, because it returns causes.',
  '`html` may be a whole document or a fragment. Load libraries the way a page would: <script> tags or ES module imports from https CDNs',
  '(React, Vue, Svelte, Tailwind\'s play CDN, d3, three.js); inline everything else.',
  'Network rule: scripts, styles, fonts and images from https: or data: only. Plain http, fetch, XHR, WebSocket and forms are blocked, so inline any',
  'data the page needs. It cannot reach the user\'s localhost or files. Nothing on the machine changes.',
].join(' ');

const TOOL = {
  name: 'Html',
  title: 'Render HTML in the browser',
  description: DESCRIPTION,
  inputSchema: {
    type: 'object',
    properties: {
      html: { type: 'string', description: 'A whole HTML document or a fragment (a fragment is wrapped in a page). At most 256 KB.' },
      title: { type: 'string', description: 'A few words saying what this is, shown above the frame.' },
      width: { type: 'number', description: 'Frame width in CSS px, 200-2000. Default: the width of the tile.' },
      height: { type: 'number', description: 'Frame height in CSS px, 100-4000. Default 480.' },
      wait_ms: { type: 'number', description: 'How long to let the page settle after it loads before reading it, 0-10000. Default 1000.' },
      measure: { type: 'array', items: { type: 'string' }, description: 'CSS selectors whose boxes, fonts, colours and ancestor chains to report (up to 20).' },
      viewports: { type: 'array', items: { type: 'number' }, description: 'Other widths in CSS px (200-2000, up to 4) to lay the document out at as well; their layout problems are reported per width.' },
    },
    required: ['html'],
  },
  // It changes nothing on the machine but it does reach the network for CDN files: not read-only in the sense that matters.
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
};

const LOOK_DESCRIPTION = [
  'For a page the project already serves on this machine (a dev server on localhost, 127.0.0.1 or [::1], any port; for a document you write',
  'yourself, use Html instead). Flaude opens the page in a headless Chrome at each width in `viewports` and reads back why it looks the way it',
  'does: layout problems first, with their causes as DevTools would show them (an element wider or taller than its container, the descendant',
  'that sticks out and how far, the computed values that explain it, and the page\'s own stylesheet rule and file:line that set each deciding',
  'value, such as "width: 520px from /src/styles/article.css:41"); uncaught errors and console messages with file:line; failed requests and',
  '4xx/5xx answers; the boxes of the selectors in `measure`; the structure as laid out; the visible text; and a real screenshot per width.',
  'Use it to check or debug the layout of the project\'s running pages (for "it looks wrong on a phone", viewports [390]), and look again after',
  'each fix. For checking layout it beats taking screenshots with an outside browser tool or skill, because it returns the causes, not only pixels.',
  'To see a state behind an interaction (a menu opened, a form sent, a dialog shown), give `steps`, done in order before reading, as a person',
  'would with mouse and keys: {click: selector}, {fill: selector, text}, {press: key}, {wait_for: selector}; up to 8, and the first that cannot be',
  'done stops the rest. It opens nothing off this machine and not Flaude itself; a redirect that leaves this machine is stopped. Each look starts from a fresh',
  'private browser profile (no cookies or logins).',
  'A site shown through a proxy on this machine, such as LocalMonkey\'s http://127.0.0.1:30600/p/<site>/, is a page on this machine too: Look',
  'opens it as it is, with the user scripts the proxy puts in, so a userscript can be checked on the real site. `read` gives the text of what',
  'selectors match, to read a page (titles, prices, a table) without writing any script.',
].join(' ');

const LOOK = {
  name: 'Look',
  title: 'Look at a page this project serves',
  description: LOOK_DESCRIPTION,
  inputSchema: {
    type: 'object',
    properties: {
      url: { type: 'string', description: 'The page\'s address on this machine, such as http://localhost:5173/cart. Only localhost, 127.0.0.1 or [::1].' },
      viewports: { type: 'array', items: { type: 'number' }, description: 'Widths in CSS px to load the page at (200-2000, up to 4); the first is read in full. Default [1280]. Below 768 the page is shown as on a phone.' },
      height: { type: 'number', description: 'Viewport height in CSS px, 300-4000. Default 900.' },
      measure: { type: 'array', items: { type: 'string' }, description: 'CSS selectors whose boxes, fonts, colours and ancestor chains to report (up to 20).' },
      sets: { type: 'array', items: { type: 'object', properties: { selector: { type: 'string' }, properties: { type: 'array', items: { type: 'string' } } }, required: ['selector', 'properties'] },
        description: 'Which stylesheet rule sets a property of an element: [{selector, properties: ["background", "font-size"]}] (up to 6 elements, 8 properties each; the first element a selector matches). The answer names the rule with file:line and gives it as an `element` for mcp__flaude__Act, so a kept action can change that one rule.' },
      read: { type: 'array', items: { type: 'string' }, description: 'CSS selectors whose text to read out: every element each matches, in order, as shown (up to 10 selectors, 100 elements each). To read what a page says, such as a list of titles or prices, without writing a script.' },
      steps: {
        type: 'array',
        maxItems: 8,
        description: 'Done in order after the page loads and before it is read: {click: selector}, {fill: selector, text}, {press: key} (one character, Enter, Tab, Escape, Backspace, Delete, Space, arrows, Home, End, PageUp, PageDown), {wait_for: selector}.',
        items: { type: 'object', properties: { click: { type: 'string' }, fill: { type: 'string' }, text: { type: 'string' }, press: { type: 'string' }, wait_for: { type: 'string' } } },
      },
      wait_for: { type: ['string', 'number'], description: 'After the page loads, wait for this CSS selector to appear, or this many milliseconds (at most 10000).' },
    },
    required: ['url'],
  },
  // It loads a page of the person's project, which may do anything that page does when opened: not read-only.
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
};

const URLS = { Html: 'FLAUDE_TOOL_URL', Look: 'FLAUDE_LOOK_URL', Site: 'FLAUDE_SITE_URL', Sift: 'FLAUDE_SIFT_URL', Actions: 'FLAUDE_ACT_URL', Act: 'FLAUDE_ACT_URL', Keep: 'FLAUDE_ACT_URL' };

// Claude Code may list a server's tools by name only, to be looked up when wanted; its instructions are always read.
const HTML_NOTE = 'mcp__flaude__Html renders an HTML document you write yourself in the user\'s browser and reads back layout problems with their causes.';
const LOOK_NOTE = 'When a page the project serves on this machine (localhost, 127.0.0.1, [::1]) looks wrong, or after changing its front end, '
  + 'look at it with mcp__flaude__Look (viewports [390] for a phone) rather than screenshots from a browser tool or skill: it returns the element '
  + 'at fault, the computed values and the stylesheet rule with file:line, errors and failed requests, and a real screenshot.';

const send = (msg) => process.stdout.write(`${JSON.stringify(msg)}\n`);
const errorResult = (text) => ({ content: [{ type: 'text', text }], isError: true });

/** One call, passed to Flaude. */
async function forward(params, env) {
  const meta = params && params._meta && typeof params._meta === 'object' ? params._meta : {};
  const where = env[URLS[params.name]];
  if (!where) return errorResult('This Flaude does not offer that tool.');
  try {
    const res = await fetch(where, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      // The three actions share one address: which of them it is goes in the body.
      body: JSON.stringify({ key: env.FLAUDE_TOOL_KEY, ...(URLS[params.name] === 'FLAUDE_ACT_URL' ? { tool: params.name } : {}), toolUseId: meta['claudecode/toolUseId'] || '', args: params.arguments || {} }),
      signal: AbortSignal.timeout(CALL_TIMEOUT_MS),
    });
    if (res.status === 403) return errorResult('Flaude does not know this tool\'s key: this conversation\'s process is no longer Flaude\'s. Nothing was done.');
    const body = await res.json();
    return body && Array.isArray(body.content) ? body : errorResult('Flaude answered without a result.');
  } catch (err) {
    return errorResult(`Flaude could not be reached (${err.name}). Nothing was done.`);
  }
}

/** @returns {Promise<object|null>} the answer to one message, or null for a notification */
async function answer(msg, env) {
  const reply = (result) => ({ jsonrpc: '2.0', id: msg.id, result });
  if (msg.id === undefined) return null;
  if (msg.method === 'initialize') {
    const version = msg.params && msg.params.protocolVersion ? msg.params.protocolVersion : '2025-06-18';
    const instructions = [env.FLAUDE_ACT_URL ? ACTIONS_NOTE : '', env.FLAUDE_LOOK_URL ? LOOK_NOTE : '', HTML_NOTE, env.FLAUDE_SITE_URL ? SITE_NOTE : '', env.FLAUDE_SIFT_URL ? SIFT_NOTE : ''].filter(Boolean).join(' ');
    return reply({ protocolVersion: version, capabilities: { tools: {} }, serverInfo: { name: 'flaude', version: '1' }, instructions });
  }
  if (msg.method === 'ping') return reply({});
  if (msg.method === 'tools/list') return reply({ tools: [TOOL].concat(env.FLAUDE_LOOK_URL ? [LOOK] : [], env.FLAUDE_SITE_URL ? [SITE] : [], env.FLAUDE_SIFT_URL ? [SIFT] : [], env.FLAUDE_ACT_URL ? ACTION_TOOLS : []) });
  if (msg.method === 'tools/call') {
    if (!msg.params || !Object.prototype.hasOwnProperty.call(URLS, msg.params.name)) return reply(errorResult('No such tool.'));
    return reply(await forward(msg.params, env));
  }
  return { jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: 'Method not found' } };
}

function serve(input, env) {
  let buf = '';
  input.setEncoding('utf8');
  input.on('data', (chunk) => {
    buf += chunk;
    const lines = buf.split('\n');
    buf = lines.pop();
    lines.filter((line) => line.trim()).forEach((line) => {
      let msg;
      try { msg = JSON.parse(line); } catch { send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }); return; }
      answer(msg, env).then((out) => { if (out) send(out); });
    });
  });
  input.on('end', () => process.exit(0));
}

if (require.main === module) serve(process.stdin, process.env);

module.exports = { answer, TOOL, LOOK };
