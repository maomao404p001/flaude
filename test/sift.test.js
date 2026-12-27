/**
 * Sift (lib/sift.js, lib/localmodel.js): the model on this machine names line numbers, the lines come from the file, and
 * what was not read is said. Ollama itself is a stand-in here.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { createSift, chunksOf, nativePath } = require('../lib/sift');
const { createLocalModel } = require('../lib/localmodel');
const { answer } = require('../lib/htmlmcp');
const { interpretRow } = require('../lib/rows');
const { tempDir } = require('./fixtures/tmp');

/** A model that picks the lines holding BAD, and whatever else the test wants. */
const finder = (more = () => []) => ({ seen: [], async pick(text, question) {
  this.seen.push({ text, question });
  return text.split('\n').filter((line) => line.includes('BAD')).map((line) => Number.parseInt(line, 10)).concat(more(text));
} });

function setup(model = finder(), more = {}) {
  const root = tempDir('flaude-sift-');
  const dir = path.join(root, 'project');
  const temp = path.join(root, 'temp');
  [dir, temp].forEach((one) => fs.mkdirSync(one));
  const sift = createSift({ model, convOf: (key) => (key === 'k' ? 'c-1' : undefined), folderOf: () => dir, tempDir: temp, ...more });
  const ask = async (args) => { const { result } = await sift.call({ key: 'k', args: { question: 'What failed?', ...args } }); return { text: result.content[0].text, isError: result.isError }; };
  return { root, dir, temp, sift, ask, model };
}
const log = (n, bad = []) => Array.from({ length: n }, (_, i) => (bad.includes(i + 1) ? `BAD thing ${i + 1}` : `fine ${i + 1}`)).join('\n');

test('sift: a long file is read 40 lines at a time, and the lines come word for word from the file', async () => {
  const t = setup(finder((text) => (text.includes('BAD') ? [9999, -1] : [])));
  fs.writeFileSync(path.join(t.dir, 'run.log'), `${log(100, [3, 77])}\n`);
  const got = await t.ask({ file: 'run.log' });
  assert.equal(t.model.seen.length, 3);
  assert.equal(got.isError, false);
  assert.match(got.text, /lines 1-100 of 100 .*picked 2\.\n3: BAD thing 3\n77: BAD thing 77\n/, 'numbers that are not of its lines are dropped');
  assert.match(got.text, /can miss lines/);
  assert.doesNotMatch(got.text, /NOT read/);
});

test('sift: what gave no usable answer, and what there was no time for, is said', async () => {
  let n = 0;
  const t = setup({ pick: async (text, q, signal) => {
    n += 1;
    if (n === 1) return null;
    if (n === 2) return [];
    return new Promise((_, reject) => { signal.addEventListener('abort', () => reject(new Error('late'))); });
  } }, { totalMs: 150 });
  fs.writeFileSync(path.join(t.dir, 'run.log'), log(200));
  const keep = setTimeout(() => {}, 5000);
  const got = await t.ask({ file: 'run.log' });
  clearTimeout(keep);
  assert.match(got.text, /NOT read \(no usable answer\): lines 1-40/);
  assert.match(got.text, /NOT read yet: lines 81-200\. Call again with from: 81/);
});

test('sift: numbers only of lines it was not shown are no answer, and lines too long to be shown whole are named', async () => {
  const t = setup(finder((text) => (text.startsWith('41:') ? [3, 17] : [])));
  fs.writeFileSync(path.join(t.dir, 'run.log'), `${log(79)}\n${'x'.repeat(500)} AssertionError`);
  const got = await t.ask({ file: 'run.log' });
  assert.match(got.text, /NOT read \(no usable answer\): lines 41-80\./);
  assert.match(got.text, /first 400 characters were read of 1 long lines: 80\./);
});

test('sift: a model that cannot be reached is an error, not "nothing found"; the next call has its turn', async () => {
  let broken = true;
  const t = setup({ pick: async () => { if (broken) throw new Error('refused'); return [1]; } });
  fs.writeFileSync(path.join(t.dir, 'run.log'), 'one');
  const got = await t.ask({ file: 'run.log' });
  assert.equal(got.isError, true);
  assert.match(got.text, /read nothing \(refused\)/);
  broken = false;
  assert.match((await t.ask({ file: 'run.log' })).text, /1: one/);
});

test('sift: only files of the project or the temp folder, none with secrets, and only for a conversation of Flaude\'s', async () => {
  const t = setup();
  fs.writeFileSync(path.join(t.root, 'outside.log'), 'BAD');
  fs.writeFileSync(path.join(t.dir, '.env'), 'BAD');
  fs.writeFileSync(path.join(t.temp, 'out.txt'), 'BAD');
  fs.writeFileSync(path.join(t.dir, 'pic.bin'), Buffer.from([1, 0, 2]));
  assert.match((await t.ask({ file: '../outside.log' })).text, /only files in this project/);
  assert.match((await t.ask({ file: '.env' })).text, /secrets/);
  assert.match((await t.ask({ file: 'pic.bin' })).text, /not a UTF-8 text/);
  assert.match((await t.ask({ file: 'none.log' })).text, /There is no file/);
  assert.equal((await t.ask({ file: path.join(t.temp, 'out.txt') })).isError, false);
  assert.equal((await t.ask({ file: path.join(t.temp, 'out.txt'), from: 0 })).isError, true);
  assert.equal(t.model.seen.length, 1, 'nothing refused was shown to the model');
  assert.equal((await t.sift.call({ key: 'other', args: {} })).status, 403);
  assert.equal(nativePath('/c/code/x.log', 'win32'), 'C:/code/x.log');
  assert.equal(nativePath('/var/x.log', 'linux'), '/var/x.log');
});

test('sift: pieces hold every line once, also very long ones', () => {
  const lines = Array.from({ length: 95 }, (_, i) => 'x'.repeat(i % 7 === 0 ? 9000 : 300));
  const chunks = chunksOf(lines, 5);
  assert.deepEqual(chunks.flatMap((one) => one.lines.map((_, i) => one.from + i)), Array.from({ length: 90 }, (_, i) => i + 5));
});

test('local model: used only when Ollama runs with a model that was tried', async () => {
  const json = (body) => ({ ok: true, json: async () => body });
  const has = createLocalModel({ fetch: async () => json({ models: [{ name: 'other' }, { name: 'qwen3.5:9b-q4_K_M' }] }) });
  assert.equal(has.name(), '');
  assert.equal(await has.look(), 'qwen3.5:9b-q4_K_M');
  assert.equal(await createLocalModel({ fetch: async () => json({ models: [{ name: 'other' }] }) }).look(), '');
  assert.equal(await createLocalModel({ fetch: async () => { throw new Error('refused'); } }).look(), '');
  const says = (content) => createLocalModel({ fetch: async () => json({ message: { content } }) }).pick('1: a', 'q');
  assert.deepEqual(await says('{"lines":[1,"2",3]}'), [1, 3]);
  assert.equal(await says('{"lines":[1,'), null);
});

test('sift: offered to Claude only with its address, and its line says what is looked for', async () => {
  const list = async (env) => (await answer({ id: 1, method: 'tools/list' }, env)).result.tools.map((one) => one.name);
  assert.deepEqual(await list({ FLAUDE_TOOL_URL: 'x', FLAUDE_SIFT_URL: 'y' }), ['Html', 'Sift']);
  assert.deepEqual(await list({ FLAUDE_TOOL_URL: 'x' }), ['Html']);
  const row = { type: 'assistant', message: { id: 'm', content: [{ type: 'tool_use', id: 't', name: 'mcp__flaude__Sift', input: { file: 'a.log', question: 'What failed?' } }] } };
  assert.equal(interpretRow(row).find((one) => one.op === 'tool').summary, '本機模型找：What failed?');
});
