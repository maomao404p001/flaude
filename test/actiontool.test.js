/**
 * The action system as Claude's tools and the page reach it (lib/actionroutes.js, lib/actiontool.js): the list,
 * a run on a project Flaude knows and nowhere else, a keep through its gate, and the ledger line of each.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { createActionRoutes } = require('../lib/actionroutes');
const { answer } = require('../lib/htmlmcp');
const { makeRepo, makeFolder, git, read, write, drop, tempDir, SITE } = require('../dev/actionfixture');

const COLOR = 'module.exports = async ({ params, tools }) => {\n  const n = tools.replace("style.css", /(--accent:\\s*)[^;]+/, (all, key) => key + params.color);\n  if (!n) throw new Error("no --accent here");\n  return { note: "accent set" };\n};\n';
const KEEP = { name: 'accent', says: '把主色換成另一個顏色', params: [{ name: 'color', kind: 'color', hint: '新的顏色' }], values: { color: '#2563eb' }, run: COLOR };

/** Two projects with work tiles on them (c-a, c-b), one folder Flaude has never seen, and the routes. */
function setUp() {
  const dataDir = tempDir('acttool');
  const first = makeRepo(SITE, 'first');
  const second = makeRepo({ ...SITE, 'style.css': SITE['style.css'].replace('#b45309', '#0f766e') }, 'second');
  const stranger = makeFolder(SITE, 'stranger');
  const folders = { 'c-a': first, 'c-b': second };
  const lines = [];
  const routes = createActionRoutes({ dataDir, convOf: (key) => ({ ka: 'c-a', kb: 'c-b' })[key], attach: (conv, tool, fields) => lines.push({ conv, tool, fields }),
    folderOf: (conv) => folders[conv] || '', folders: () => Object.values(folders), projects: { list: async () => [] } });
  let n = 0;
  const call = async (key, tool, args) => {
    n += 1;
    const made = await routes.post('/tool/act', { key, tool, toolUseId: `toolu_${n}`, args });
    return { status: made.status, error: Boolean(made.json.isError), text: made.json.content ? made.json.content[0].text : '' };
  };
  /** The person says something in a tile: a turn begins, and the project is snapshotted before Claude gets to its first edit. */
  const say = (conv, text) => { n += 1; routes.onEvent('item', { conv, item: { id: `i${n}`, kind: 'user', text, queued: false } }); return routes.idle(); };
  const ledger = (dir) => routes.ledger.read(dir).map(({ when, tree, ...line }) => line);
  /** Claude is done answering: the conversation goes from working to quiet, which is where its turn ends. */
  const quiet = (conv) => { routes.onEvent('conv', { id: conv, mode: 'working' }); routes.onEvent('conv', { id: conv, mode: 'idle' }); return routes.idle(); };
  const done = () => { fs.rmSync(dataDir, { recursive: true, force: true }); [first, second, stranger].forEach(drop); };
  return { dataDir, first, second, stranger, routes, lines, call, say, quiet, ledger, done };
}

const blue = (dir) => write(dir, 'style.css', read(dir, 'style.css').replace(/(--accent:\s*)[^;]+/, '$1#2563eb'));

test('actions: the list Claude reads is one short line an action, and can be narrowed', async () => {
  const at = setUp();
  try {
    const all = await at.call('ka', 'Actions', {});
    assert.equal(all.error, false);
    assert.deepEqual(all.text.split('\n').map((line) => line.split(' — ')[0]), ['add-page', 'css-color', 'css-size', 'new-site', 'replace-text', 'site-title']);
    assert.match(all.text, /^css-color — .+ \(from:text, color:color, element\?:element\)$/m);
    assert.ok(all.text.length < 600, 'the whole list is paid for on every use');
    assert.doesNotMatch(all.text, /run\.js|module\.exports|made/);
    assert.equal((await at.call('ka', 'Actions', { query: '導覽列' })).text.split('\n').length, 1);
    assert.match((await at.call('ka', 'Actions', { query: 'zzz' })).text, /None of the 6 actions matches/);
    assert.equal((await at.call('nobody', 'Actions', {})).status, 403, 'a key Flaude did not give');
  } finally { at.done(); }
});

test('actions: Act runs on the conversation\'s project, says what really changed, and writes the ledger line', async () => {
  const at = setUp();
  try {
    await at.say('c-a', '把主色改成藍色');
    const ran = await at.call('ka', 'Act', { name: 'css-color', params: { from: '--accent', color: '#2563eb' } });
    assert.equal(ran.error, false, ran.text);
    assert.match(ran.text, /^Applied css-color to .+first\. Changed:\nstyle\.css \+1 −1\n/);
    assert.match(read(at.first, 'style.css'), /--accent: #2563eb;/);
    assert.deepEqual(at.ledger(at.first), [{ said: '把主色改成藍色', action: 'css-color', params: { from: '--accent', color: '#2563eb' }, changed: ['style.css'] }]);
    assert.match(at.routes.ledger.read(at.first)[0].when, /^\d{4}-\d\d-\d\dT/);
    assert.deepEqual(at.lines.at(-1).fields.act.says, '換一個顏色：指定 CSS 變數（--accent），或指定現在的顏色（#b45309），換成新的顏色');
    assert.equal(at.lines.at(-1).fields.act.file, path.join(at.dataDir, 'actions', 'css-color', 'run.js'));
    assert.equal(git(at.first, ['log', '--oneline']).trim().split('\n').length, 1, 'nothing is committed for him');
    const pointed = await at.call('ka', 'Act', { name: 'css-color', params: { from: 'color', color: 'teal', element: 'h1 @ /style.css:5' } });
    assert.equal(pointed.error, false, pointed.text);
    assert.match(read(at.first, 'style.css'), /h1 \{ color: teal; \}/);
    assert.deepEqual(at.ledger(at.first)[1].params, { from: 'color', color: 'teal', element: 'h1 @ /style.css:5' }, 'the element pointed at is in the ledger line');
  } finally { at.done(); }
});

test('actions: Act is refused on a folder Flaude does not know, with a wrong blank, and for a name that is a path', async () => {
  const at = setUp();
  try {
    const away = await at.call('ka', 'Act', { name: 'css-color', params: { from: '--accent', color: 'red' }, folder: at.stranger });
    assert.equal(away.error, true);
    assert.match(away.text, /is not a project Flaude knows.*Nothing was run/);
    assert.equal(read(at.stranger, 'style.css'), SITE['style.css']);
    const other = await at.call('ka', 'Act', { name: 'css-color', params: { from: '--accent', color: 'red' }, folder: at.second });
    assert.equal(other.error, false, 'another project Flaude knows may be named');
    assert.match((await at.call('ka', 'Act', { name: 'css-color', params: { from: '--accent' } })).text, /color is not filled in/);
    assert.match((await at.call('ka', 'Act', { name: 'css-color', params: { from: '--accent', color: 'red;}body{' } })).text, /not a colour/);
    assert.match((await at.call('ka', 'Act', { name: 'css-color', params: { from: '--accent', color: 'red', extra: 'x' } })).text, /no blank called extra/);
    assert.match((await at.call('ka', 'Act', { name: '../../outside', params: {} })).text, /There is no action called/);
    assert.match((await at.call('ka', 'Act', { name: 'css-color', params: { from: '--accent', color: 'red' }, folder: path.join(at.first, 'nowhere') })).text, /There is no folder/);
    assert.deepEqual(at.ledger(at.first), []);
  } finally { at.done(); }
});

test('actions: an action that fails half-way leaves the project as it was', async () => {
  const at = setUp();
  try {
    at.routes.library.save({ meta: { name: 'half', says: '寫一半就壞掉', params: [] },
      run: 'module.exports = async ({ tools }) => { tools.write("style.css", "gone"); tools.write("new.txt", "x"); tools.remove("menu.html"); throw new Error("then it broke"); };' });
    write(at.first, 'draft.txt', 'not committed, his own\n');
    const ran = await at.call('ka', 'Act', { name: 'half' });
    assert.equal(ran.error, true);
    assert.match(ran.text, /half did not finish: then it broke\. The project's files were put back as they were \(3\)\./);
    assert.equal(read(at.first, 'style.css'), SITE['style.css']);
    assert.equal(read(at.first, 'menu.html'), SITE['menu.html']);
    assert.equal(fs.existsSync(path.join(at.first, 'new.txt')), false);
    assert.equal(read(at.first, 'draft.txt'), 'not committed, his own\n');
    assert.deepEqual(at.ledger(at.first), []);
  } finally { at.done(); }
});

test('actions: Keep saves a hand-made change that replays exactly, and the kept action then runs on another project with another blank', async () => {
  const at = setUp();
  try {
    await at.say('c-a', '把主色改成藍色');
    blue(at.first);
    const kept = await at.call('ka', 'Keep', KEEP);
    assert.equal(kept.error, false, kept.text);
    assert.match(kept.text, /^Kept as accent: replayed on the state before the change it reproduced it exactly \(1 file\)\.$/);
    assert.deepEqual(at.lines.at(-1).fields, { act: { name: 'accent', says: '把主色換成另一個顏色', file: path.join(at.dataDir, 'actions', 'accent', 'run.js'), kept: true } });
    assert.equal(read(at.dataDir, 'actions/accent/run.js'), COLOR);
    assert.deepEqual(at.ledger(at.first), [{ said: '把主色改成藍色', action: 'accent', params: { color: '#2563eb' }, changed: ['style.css'], kept: true }]);
    assert.match((await at.call('kb', 'Actions', {})).text, /^accent — 把主色換成另一個顏色 \(color:color\)$/m);

    await at.say('c-b', '這個站的主色換成紫色');
    const ran = await at.call('kb', 'Act', { name: 'accent', params: { color: '#7c3aed' } });
    assert.equal(ran.error, false, ran.text);
    assert.match(read(at.second, 'style.css'), /--accent: #7c3aed;/);
    assert.deepEqual(at.ledger(at.second), [{ said: '這個站的主色換成紫色', action: 'accent', params: { color: '#7c3aed' }, changed: ['style.css'] }]);
    const listed = (await at.routes.get('/api/actions', new URLSearchParams())).json.actions.find((one) => one.name === 'accent');
    assert.equal(listed.used, 1, 'a keep is not a use');
  } finally { at.done(); }
});

test('actions: Keep is refused when the replay differs, and nothing is saved', async () => {
  const at = setUp();
  try {
    await at.say('c-a', '把主色改成藍色，標題也順便改');
    blue(at.first);
    write(at.first, 'index.html', SITE['index.html'].replace('<h1>Tea House</h1>', '<h1>Blue Tea House</h1>'));
    const kept = await at.call('ka', 'Keep', KEEP);
    assert.equal(kept.error, true);
    assert.match(kept.text, /^Not kept\. Replayed on the state before the change, run\.js did not reproduce it: after the replay these differ from what was done by hand: index\.html\.$/);
    assert.equal(at.routes.library.read('accent'), null);
    assert.deepEqual(at.ledger(at.first), []);
    assert.equal(at.lines.length, 0, 'the tile shows no action kept');
    assert.match(read(at.first, 'index.html'), /Blue Tea House/, 'the hand-made change is not touched');
  } finally { at.done(); }
});

test('actions: Keep says plainly what it cannot check or will not take', async () => {
  const at = setUp();
  try {
    blue(at.first);
    assert.match((await at.call('ka', 'Keep', KEEP)).text, /Flaude has no snapshot of this project from when a turn began/);
    await at.say('c-a', '記起來');
    assert.match((await at.call('ka', 'Keep', KEEP)).text, /Nothing in the project differs/, 'the change was made before any turn Flaude saw begin');
    assert.match((await at.call('ka', 'Keep', { ...KEEP, name: 'css-color' })).text, /already an action called css-color/);
    assert.match((await at.call('ka', 'Keep', { ...KEEP, name: '../x' })).text, /lowercase letters, digits and dashes/);
    assert.match((await at.call('ka', 'Keep', { ...KEEP, params: KEEP.params.concat({ name: 'size', kind: 'number' }), values: { color: '#2563eb', size: 2 } })).text, /never uses the blank size/);
    assert.match((await at.call('ka', 'Keep', { ...KEEP, values: {} })).text, /color is not filled in/);
    assert.match((await at.call('ka', 'Keep', { ...KEEP, run: '' })).text, /run is the text of run\.js/);
    assert.match((await at.call('ka', 'Keep', { ...KEEP, folder: at.stranger })).text, /not a project Flaude knows/);
    assert.equal(at.routes.library.list().length, 6);
  } finally { at.done(); }
});

test('actions: a change made a turn ago can still be kept: the replay starts from the latest turn whose start differs from now', async () => {
  const at = setUp();
  try {
    await at.say('c-a', '把主色改成藍色');
    blue(at.first);
    await at.say('c-a', '把剛剛那個記成動作');
    const kept = await at.call('ka', 'Keep', KEEP);
    assert.equal(kept.error, false, kept.text);
  } finally { at.done(); }
});

test('actions: after many turns the store has been cleared of old states and the latest hand-made change is still kept', async () => {
  const at = setUp();
  try {
    for (let n = 0; n < 12; n += 1) {
      write(at.first, 'notes.txt', `turn ${n}\n`);
      await at.say('c-a', `第 ${n} 句`);
    }
    blue(at.first);
    const kept = await at.call('ka', 'Keep', KEEP);
    assert.equal(kept.error, false, kept.text);
    const store = path.join(at.dataDir, 'snap', fs.readdirSync(path.join(at.dataDir, 'snap')).find((name) => name.startsWith('first-')));
    assert.ok(fs.readdirSync(path.join(store, 'refs', 'keep')).length >= 11, 'the states of the last turn starts are the ones held on to');
    assert.equal(read(at.first, 'notes.txt'), 'turn 11\n');
  } finally { at.done(); }
});

test('actions: a turn does not wait for its snapshot, and a project with no snapshot is told so when Keep is asked', async () => {
  const { createActionTool } = require('../lib/actiontool');
  const dir = makeFolder(SITE, 'huge');
  let release = null;
  const snaps = { snapshot: () => new Promise((resolve) => { release = () => resolve({ ok: false, why: 'it holds large files not ignored by a .gitignore, too much to snapshot' }); }) };
  const tool = createActionTool({ library: { read: () => null }, ledger: {}, snaps, runner: {}, convOf: () => 'c-a', attach: () => {}, folderOf: () => dir, known: async () => true });
  try {
    const began = Date.now();
    assert.equal(tool.onEvent('item', { conv: 'c-a', item: { id: 'u1', kind: 'user', text: '改一下' } }), undefined, 'nothing to wait on is handed back');
    assert.ok(Date.now() - began < 200, 'the turn goes on while the snapshot is still being taken');
    assert.equal(tool.saidIn('c-a'), '改一下');
    await new Promise((resolve) => setImmediate(resolve));
    release();
    const kept = await tool.call({ key: 'k', toolUseId: 't', tool: 'Keep', args: KEEP });
    assert.equal(kept.result.isError, true);
    assert.match(kept.result.content[0].text, /no snapshot of this project from when a turn began \(it holds large files not ignored by a \.gitignore, too much to snapshot\).*It was not kept/);
  } finally { drop(dir); }
});

test('ledger: a turn that changed files by hand is a line by itself, with paths and counts and no content', async () => {
  const at = setUp();
  try {
    await at.say('c-a', '把主色改成藍色');
    blue(at.first);
    write(at.first, 'notes.txt', 'one\ntwo\n');
    await at.quiet('c-a');
    assert.deepEqual(at.ledger(at.first), [{ said: '把主色改成藍色', action: null, changed: ['notes.txt', 'style.css'], files: 2, added: 3, removed: 1, conv: 'c-a' }]);
    assert.doesNotMatch(JSON.stringify(at.routes.ledger.read(at.first)), /2563eb|one/, 'what the files say is not in the ledger');
    assert.match(at.routes.ledger.read(at.first)[0].tree, /^[0-9a-f]{40}$/, 'the state before it, by which Keep can find it');
    // A turn that changed nothing, one that only ran an action, and a quiet moment with no turn open: no line.
    await at.say('c-a', '這個站在賣什麼？');
    await at.quiet('c-a');
    await at.quiet('c-a');
    await at.say('c-a', '主色換成紅色');
    assert.equal((await at.call('ka', 'Act', { name: 'css-color', params: { from: '--accent', color: 'red' } })).error, false);
    await at.quiet('c-a');
    assert.deepEqual(at.ledger(at.first).map((line) => line.action), [null, 'css-color']);
    assert.deepEqual(at.routes.ledger.uses(), { 'css-color': 1 }, 'a hand-made change is not a use of anything');
    assert.deepEqual(Object.keys(at.routes.ledger.sayings(at.first)), ['css-color'], 'and it is not a sentence for any action');
    // A sentence that waited in line begins without a quiet moment between: the turn before it ends there.
    await at.say('c-b', '加一行字');
    write(at.second, 'index.html', `${read(at.second, 'index.html')}<p>new</p>\n`);
    await at.say('c-b', '再加一行');
    assert.deepEqual(at.ledger(at.second).map((line) => [line.said, line.action, line.changed]), [['加一行字', null, ['index.html']]]);
  } finally { at.done(); }
});

test('actions: the library and a project\'s ledger can be read; no route takes an action from outside, or runs one by its name', async () => {
  const at = setUp();
  try {
    const listed = (await at.routes.get('/api/actions', new URLSearchParams())).json.actions;
    assert.deepEqual(listed.map((one) => one.name), ['add-page', 'css-color', 'css-size', 'new-site', 'replace-text', 'site-title']);
    assert.equal(listed[1].used, 0);
    assert.equal((await at.call('ka', 'Act', { name: 'css-color', params: { from: '--accent', color: 'red' } })).error, false);
    const seen = await at.routes.get('/api/ledger', new URLSearchParams({ id: 'c-a' }));
    assert.equal(seen.json.project, 'first');
    assert.equal(seen.json.lines.length, 1);
    assert.equal((await at.routes.get('/api/ledger', new URLSearchParams({ id: 'c-zzz' }))).status, 404);
    assert.equal(at.routes.post('/api/actions/add', {}), null, 'there is no route that takes an action from outside');
    assert.equal(at.routes.post('/api/actions/run', { id: 'c-a', name: 'css-color', params: { from: '--accent', color: 'blue' }, typed: true }), null, 'nor one that runs an action by its name: the line decides (test/actionpage.test.js)');
  } finally { at.done(); }
});

test('actions: the MCP server offers the three tools to a work conversation only, and says when to use them', async () => {
  const work = { FLAUDE_TOOL_URL: 'http://127.0.0.1:1/tool/html', FLAUDE_ACT_URL: 'http://127.0.0.1:1/tool/act', FLAUDE_TOOL_KEY: 'k' };
  const chat = { FLAUDE_TOOL_URL: 'http://127.0.0.1:1/tool/html', FLAUDE_TOOL_KEY: 'k' };
  const tools = (await answer({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, work)).result.tools;
  assert.deepEqual(tools.map((tool) => tool.name), ['Html', 'Actions', 'Act', 'Keep']);
  assert.deepEqual((await answer({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, chat)).result.tools.map((tool) => tool.name), ['Html']);
  // Seen with the real Claude: without this a conversation begins with a search for the tools (one more round trip).
  assert.deepEqual(tools.map((tool) => Boolean(tool._meta && tool._meta['anthropic/alwaysLoad'])), [false, true, true, false], 'only looking and acting are there from the start');
  const note = (await answer({ jsonrpc: '2.0', id: 2, method: 'initialize', params: {} }, work)).result.instructions;
  assert.match(note, /^When asked for a change in a project, call mcp__flaude__Actions first, before reading the project's files; if a kept action fits, run it with mcp__flaude__Act/);
  assert.match(note, /keep it with mcp__flaude__Keep\./);
  assert.doesNotMatch((await answer({ jsonrpc: '2.0', id: 2, method: 'initialize', params: {} }, chat)).result.instructions, /Actions/);
  const words = tools.filter((tool) => tool.name !== 'Html').map((tool) => tool.description).join(' ');
  assert.ok(words.length < 1700, 'the descriptions are part of every conversation');
  assert.ok(JSON.stringify(tools.filter((tool) => tool._meta)).length < 1700, 'what is loaded up front stays small');
  assert.ok(require('../lib/actionsmcp').ACTIONS_NOTE.length < 500, 'every word of the note is read on every turn');
  const refused = await answer({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'Act', arguments: {} } }, chat);
  assert.equal(refused.result.isError, true, 'a chat\'s process cannot call it');
});
