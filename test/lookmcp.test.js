/**
 * The MCP server offers Look beside Html when Flaude gives it Look's address, says plainly which tool is for
 * what, and passes a Look call to Look's address with the process's key.
 */
const test = require('node:test');
const assert = require('node:assert');
const http = require('http');
const { answer } = require('../lib/htmlmcp');

test('lookmcp: Look is listed beside Html, each says which is for what, and a Look call goes to its own address', async () => {
  const seen = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      seen.push({ path: req.url, body: JSON.parse(body) });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ content: [{ type: 'text', text: 'looked' }], isError: false }));
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const env = { FLAUDE_TOOL_URL: `${base}/tool/html`, FLAUDE_LOOK_URL: `${base}/tool/look`, FLAUDE_TOOL_KEY: 'k1' };
  try {
    const listed = (await answer({ id: 1, method: 'tools/list' }, env)).result.tools;
    assert.deepStrictEqual(listed.map((t) => t.name), ['Html', 'Look']);
    const [html, look] = listed;
    assert.match(html.description, /^For a document you write yourself \(for a page the project already serves on localhost, use Look instead\)/);
    assert.match(look.description, /^For a page the project already serves on this machine/);
    [html, look].forEach((t) => assert.match(t.description, /beats taking screenshots with an outside browser tool/));
    assert.match(look.description, /file:line/);
    assert.strictEqual(look.annotations.readOnlyHint, false);
    assert.deepStrictEqual(look.inputSchema.required, ['url']);
    assert.strictEqual(look.inputSchema.properties.steps.maxItems, 8);
    assert.match(look.description, /`steps`/);
    const out = await answer({ id: 2, method: 'tools/call', params: { name: 'Look', arguments: { url: 'http://localhost:5173' }, _meta: { 'claudecode/toolUseId': 'toolu_9' } } }, env);
    assert.deepStrictEqual(out.result, { content: [{ type: 'text', text: 'looked' }], isError: false });
    assert.deepStrictEqual(seen, [{ path: '/tool/look', body: { key: 'k1', toolUseId: 'toolu_9', args: { url: 'http://localhost:5173' } } }]);
    const without = (await answer({ id: 3, method: 'tools/list' }, { FLAUDE_TOOL_URL: env.FLAUDE_TOOL_URL })).result.tools;
    assert.deepStrictEqual(without.map((t) => t.name), ['Html']);
  } finally { server.close(); }
});

test('asks and rows: Look asks with the address and the widths, "always" stays in this conversation, its line reads as the address', () => {
  const { askFields, answerFor } = require('../lib/asks');
  const { interpretRow } = require('../lib/rows');
  const op = { requestId: 'r1', tool: 'mcp__flaude__Look', input: { url: 'http://localhost:5173/cart', viewports: [390, 1280] },
    suggestions: [{ type: 'addRules', rules: [{ toolName: 'mcp__flaude__Look' }], behavior: 'allow', destination: 'localSettings' }] };
  const fields = askFields(op);
  assert.strictEqual(fields.summary, '在無頭瀏覽器裡看 http://localhost:5173/cart · 390、1280 寬');
  assert.match(fields.detail, /"url": "http:\/\/localhost:5173\/cart"/);
  assert.strictEqual(fields.always, '這場對話裡不用再問');
  assert.deepStrictEqual(answerFor(op, { choice: 'always' }).response.updatedPermissions,
    [{ type: 'addRules', rules: [{ toolName: 'mcp__flaude__Look' }], behavior: 'allow', destination: 'session' }]);
  assert.strictEqual(askFields({ ...op, input: { url: 'http://localhost:3000' } }).summary, '在無頭瀏覽器裡看 http://localhost:3000 · 1280 寬');
  const stepped = askFields({ ...op, input: { url: 'http://localhost:3000', steps: [{ click: '#menu' }, { fill: '#q', text: 'wool' }] } });
  assert.strictEqual(stepped.summary, '在無頭瀏覽器裡看 http://localhost:3000 · 1280 寬 · 先做 2 步');
  assert.match(stepped.detail, /"fill": "#q"/);
  const row = { type: 'assistant', message: { id: 'm', content: [{ type: 'tool_use', id: 't', name: 'mcp__flaude__Look', input: { url: 'http://localhost:5173/', viewports: [390] } }] } };
  assert.strictEqual(interpretRow(row).filter((one) => one.op === 'tool')[0].summary, 'http://localhost:5173/');
});

test('htmlframe: a Look line shows its screenshots to click and enlarge, the address as a link, and one quiet line', () => {
  const { boxHtml } = require('../public/htmlframe.js');
  const id = 'a'.repeat(48);
  const done = boxHtml({ look: true, url: 'http://localhost:5173/?q="x"', shots: [{ id, width: 390 }, { id: 'nope', width: 1 }], read: { errors: 0, line: '390×900 · 1 個版面問題' } });
  assert.match(done, new RegExp(`<button type="button" class="lshot" data-shot="${id}"[^>]*><span class="bchrome mini">.*?</span></span><img src="/look/${id}"`));
  assert.strictEqual((done.match(/class="lshot"/g) || []).length, 1);
  assert.match(done, /<a href="http:\/\/localhost:5173\/\?q=&quot;x&quot;" target="_blank" rel="noopener noreferrer">/);
  assert.match(done, /390×900 · 1 個版面問題/);
  assert.doesNotMatch(done, /iframe|hframe/);
  assert.match(boxHtml({ look: true, url: 'http://localhost:5173/' }), /正在看/);
  assert.doesNotMatch(boxHtml({ look: true, url: 'javascript:alert(1)' }), /href=/);
});

test('lookmcp: the server says in its instructions when to use Look and Html, since Claude Code may list the tools by name only', async () => {
  const env = { FLAUDE_TOOL_URL: 'http://127.0.0.1:1/tool/html', FLAUDE_LOOK_URL: 'http://127.0.0.1:1/tool/look', FLAUDE_TOOL_KEY: 'k' };
  const init = (await answer({ id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } }, env)).result;
  assert.match(init.instructions, /mcp__flaude__Look/);
  assert.match(init.instructions, /localhost/);
  assert.match(init.instructions, /rather than screenshots from a browser tool or skill/);
  assert.match(init.instructions, /mcp__flaude__Html/);
  const plain = (await answer({ id: 1, method: 'initialize', params: {} }, { FLAUDE_TOOL_URL: env.FLAUDE_TOOL_URL })).result;
  assert.doesNotMatch(plain.instructions, /Look/);
});
