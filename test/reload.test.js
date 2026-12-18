const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { shouldReload, isBehind, packDrafts, readDrafts, QUIET_MS } = require('../public/reload.js');
const { create } = require('../app');
const md = require('../public/md.js');
const { plain } = require('../public/preview.js');
const { createOthers } = require('../lib/others');
const { createStore } = require('../lib/store');
const { tempDir } = require('./fixtures/tmp');

const tmp = (tag) => tempDir(`flaude-${tag}-`);

test('a tab that is behind reloads itself, but not in the middle of something', () => {
  const behind = { loaded: 'aaa', current: 'bbb', reloadedFor: '', pics: 0, composing: false, sheetOpen: false, idleMs: QUIET_MS };
  assert.equal(shouldReload(behind), true);
  assert.equal(shouldReload({ ...behind, current: 'aaa' }), false, 'up to date');
  assert.equal(shouldReload({ ...behind, current: '' }), false, 'the server has not said yet');
  assert.equal(shouldReload({ ...behind, loaded: '' }), false, 'a page that does not know its own stamp stays');
  assert.equal(shouldReload({ ...behind, idleMs: QUIET_MS - 1 }), false, 'a key was just pressed');
  assert.equal(shouldReload({ ...behind, composing: true }), false, 'an input method is open');
  assert.equal(shouldReload({ ...behind, pics: 1 }), false, 'a pasted picture would be lost');
  assert.equal(shouldReload({ ...behind, sheetOpen: true }), false, 'the list or the keys are up');
  assert.equal(shouldReload({ ...behind, reloadedFor: 'bbb' }), false, 'already reloaded for this stamp: no loop');
});

test('a tab that is behind knows it at once, and waits only for a short pause: a person testing with the keys is not left on old code', () => {
  assert.equal(isBehind('aaa', 'bbb'), true);
  assert.equal(isBehind('aaa', 'aaa'), false);
  assert.equal(isBehind('', 'bbb'), false);
  assert.equal(isBehind('aaa', ''), false);
  assert.ok(QUIET_MS <= 2000, 'a second or two without a key is enough: what is typed goes across');
  const behind = { loaded: 'aaa', current: 'bbb', reloadedFor: '', pics: 0, composing: false, sheetOpen: false, idleMs: 1500 };
  assert.equal(shouldReload(behind), true);
  assert.equal(shouldReload({ ...behind, idleMs: 400 }), false);
  // Asked for by the person: at once, whatever was just pressed, and again for a stamp it already reloaded for.
  assert.equal(shouldReload({ ...behind, idleMs: 0, reloadedFor: 'bbb', asked: true }), true);
  assert.equal(shouldReload({ ...behind, asked: true, composing: true }), false, 'never in the middle of an input method');
  assert.equal(shouldReload({ ...behind, asked: true, current: 'aaa' }), false);
});

test('what is typed goes across the reload and comes back only as what it was', () => {
  const packed = packDrafts([
    { id: 'c-a', text: '打到一半', quote: null },
    { id: 'c-b', text: '', quote: null },
    { id: 'c-c', text: '', quote: { text: '這一句', source: 'agy' } },
  ]);
  assert.deepEqual(readDrafts(packed), [
    { id: 'c-a', text: '打到一半', quote: null },
    { id: 'c-c', text: '', quote: { text: '這一句', source: 'agy' } },
  ]);
  assert.equal(packDrafts([{ id: 'c-b', text: '   ', quote: null }]), '');
  assert.deepEqual(readDrafts(''), []);
  assert.deepEqual(readDrafts('not json'), []);
  assert.deepEqual(readDrafts('{"a":1}'), []);
  assert.deepEqual(readDrafts(JSON.stringify([{ id: 5, text: 'x' }, null, { id: 'c-a', text: 7 }, { id: 'c-d', text: 'ok', quote: 'bad' }])),
    [{ id: 'c-d', text: 'ok', quote: null }]);
});

function ask(server, pathname) {
  return new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port: server.address().port, path: pathname }, (res) => {
      let body = '';
      res.on('data', (chunk) => { body += chunk; if (pathname === '/events' && body.includes('\n\n')) { res.destroy(); resolve(body); } });
      res.on('end', () => resolve(body));
    }).on('error', reject);
  });
}

test('a formula with a bar in it stays in its table cell', () => {
  const html = md.render('| 式子 | 意思 |\n|---|---|\n| $|x| \\le 1$ | 絕對值 |\n| `a | b` | 管線 |').html;
  assert.equal((html.match(/<td>/g) || []).length, 4);
  assert.match(html, /<td><span class="math raw">\$\|x\| \\le 1\$<\/span><\/td><td>絕對值<\/td>/);
  assert.match(html, /<td><code>a \| b<\/code><\/td><td>管線<\/td>/);
});

test('the list\'s one line shows a formula as something a person can read', () => {
  assert.equal(plain('公式解是 $x = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}$。'), '公式解是 x = (-b ± √(b^2 - 4ac))/(2a)。');
  assert.equal(plain('$$\ne^{i\\pi} + 1 = 0\n$$'), 'e^(iπ) + 1 = 0');
  assert.equal(plain('歐拉：\\(e^{i\\pi}\\)、$\\alpha \\leq \\beta$、$a \\neq 0$、$x_{1} \\cdot x_2$'), '歐拉：e^(iπ)、α ≤ β、a ≠ 0、x_1 · x_2');
  assert.equal(plain('NT$350 和 $5 and $10 不動'), 'NT$350 和 $5 and $10 不動');
  assert.equal(plain('`$HOME` 不動'), '$HOME 不動');
});

test('a model resting until an hour is still resting after a restart', async () => {
  const dataDir = tmp('rest');
  const at = (h, m) => new Date(2026, 11, 13, h, m).getTime();
  let now = at(11, 0);
  const asked = [];
  const make = () => {
    const store = createStore(dataDir);
    const others = createOthers({ emit: () => {}, now: () => now, resting: store.loadRest(), onRest: store.saveRest });
    others.setModels({ names: ['codex'], ask: async () => { asked.push(now); throw new Error('You\'ve hit your usage limit. Try again at 1:06 PM.'); } });
    return others;
  };
  const first = make();
  first.ask({ forId: 'u1', sentence: '一' });
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(asked.length, 1);

  now = at(12, 0);
  const second = make();
  second.ask({ forId: 'u2', sentence: '二' });
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(asked.length, 1, 'not asked again before 13:06, though the server was restarted');
  assert.equal(second.snapshot().codex.note, 'codex 額度用完，13:06 恢復前先不問它');

  now = at(13, 7);
  const third = make();
  third.ask({ forId: 'u3', sentence: '三' });
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(asked.length, 2);
  // A file that is not what it should be is no rest at all.
  fs.writeFileSync(path.join(dataDir, 'rest.json'), '{"codex":"soon","agy":{"until":"x"}}');
  assert.deepEqual(createStore(dataDir).loadRest(), {});
});

test('a sentence on its way is remembered until the server answers, and found by a page that loads after one went away', () => {
  const { readHeld, holdSentence, dropSentence, arrived } = require('../public/reload.js');
  let kept = '';
  kept = holdSentence(kept, { key: 'k1', id: 'c-a', text: '第一句\n第二行', at: 5 });
  kept = holdSentence(kept, { key: 'k2', id: 'draft', text: '新的一場', at: 6 });
  assert.deepEqual(readHeld(kept).map((one) => [one.key, one.id, one.text]), [['k1', 'c-a', '第一句\n第二行'], ['k2', 'draft', '新的一場']]);
  kept = dropSentence(kept, 'k1');
  assert.deepEqual(readHeld(kept).map((one) => one.key), ['k2']);
  assert.equal(dropSentence(kept, 'k2'), '');
  assert.deepEqual(readHeld('not json'), []);
  assert.deepEqual(readHeld(JSON.stringify([{ key: 1 }, null, { key: 'k', id: 'c-a', text: 'x' }])).length, 1);
  assert.equal(arrived({ text: '第一句\n第二行' }, '第一句 第二行'), true, 'the conversation already shows it: nothing to put back');
  assert.equal(arrived({ text: '第一句' }, '別的話'), false);
  assert.equal(arrived({ text: '第一句' }, ''), false);
});

test('what a page left behind goes back into a line: the right one, never dropped, never over what is typed there', () => {
  const { arrived, heldTarget, putBack } = require('../public/reload.js');
  assert.equal(arrived({ text: '請幫我檢查以下程式碼\n版本 B' }, '請幫我檢查以下程式碼 版本 A'), false, 'another sentence that begins the same has not arrived');
  assert.equal(arrived({ text: '請幫我檢查以下程式碼\n版本 B' }, '請幫我檢查以下程式碼 版本 B'), true);
  const long = '長'.repeat(300);
  assert.equal(arrived({ text: long }, `${'長'.repeat(140)}…`), true, 'the list shows only how it begins');
  assert.equal(arrived({ text: long }, '長長長'), false);

  assert.equal(heldTarget('/api/send', { conv: 'c-a', text: 'x' }), 'c-a');
  assert.equal(heldTarget('/api/takeover', { id: 'c-b', text: 'x' }), 'c-b');
  assert.equal(heldTarget('/api/fork', { id: 'c-a', text: 'x' }), 'draft', 'a branch\'s first sentence is not for the conversation it branches from');
  assert.equal(heldTarget('/api/start', { text: 'x' }), 'draft');

  const left = [{ key: 'k1', id: 'c-a', text: 'A' }, { key: 'k2', id: 'c-b', text: '到了' }, { key: 'k3', id: 'c-c', text: 'C' }, { key: 'k4', id: 'c-d', text: 'D' }];
  const out = putBack(left, [{ id: 'c-a', text: 'B', quote: null }, { id: 'c-b', text: '', quote: null }, { id: 'c-c', text: '', quote: null }],
    { 'c-d': '已經打的' }, { 'c-b': '到了' });
  assert.deepEqual(out.tiles, [{ id: 'c-a', text: 'A\nB', quote: null }, { id: 'c-c', text: 'C', quote: null }]);
  assert.deepEqual(out.list, { 'c-d': 'D\n已經打的' });
  assert.equal(out.count, 3);
});

test('a restart is a quiet word, and trouble is said only when Flaude stays away', () => {
  const { createAway, AWAY_MS } = require('../public/reload.js');
  const run = () => {
    const said = [];
    let due = null;
    const away = createAway({ quiet: () => said.push('quiet'), trouble: () => said.push('trouble'),
      later: (fn, ms) => { due = { fn, ms }; return due; }, cancel: () => { due = null; } });
    return { said, away, due: () => due };
  };
  // Told beforehand: the quiet word, and a connection lost and found again adds nothing.
  const told = run();
  told.away.resting();
  told.away.lost();
  told.away.lost();
  assert.deepEqual(told.said, ['quiet']);
  told.away.back();
  assert.equal(told.due(), null);
  // Not told (a crash, --now): nothing for a few seconds, then the trouble, once however often it is tried again.
  const gone = run();
  gone.away.lost();
  const first = gone.due();
  assert.equal(first.ms, AWAY_MS);
  gone.away.lost();
  assert.equal(gone.due(), first, 'trying again does not start the wait over');
  first.fn();
  gone.away.lost();
  assert.deepEqual(gone.said, ['trouble']);
  // Back, and lost another time: it is said again.
  gone.away.back();
  gone.away.lost();
  gone.due().fn();
  assert.deepEqual(gone.said, ['trouble', 'trouble']);
});

test('a page still arriving shows neither an empty desktop nor a half-drawn one', () => {
  const read = (name) => fs.readFileSync(path.join(__dirname, '..', 'public', name), 'utf8');
  assert.match(read('index.html'), /<html [^>]*class="arriving"/);
  // Held back by the stylesheet with an end of its own: without a server the page still shows itself.
  assert.match(read('style.css'), /^\.arriving body \{ visibility: hidden; animation: arrive 0s [\d.]+s forwards; \}/m);
  assert.match(read('client.js'), /snapshot\(data\) \{\s*(\/\/[^\n]*\s*)*document\.documentElement\.classList\.remove\('arriving'\)/);
  // The moment between is in the theme that was chosen: put on before any stylesheet is read.
  assert.ok(read('index.html').indexOf('src="/early.js"') > 0 && read('index.html').indexOf('src="/early.js"') < read('index.html').indexOf('rel="stylesheet"'));
  assert.match(read('early.js'), /getItem\('flaude\.theme'\)/);
  assert.match(read('tiles.js'), /vacant\.hidden = !told \|\| order\.length > 0;/);
});

test('pages hear that a restart is coming, and try again soon after it', async () => {
  const dataDir = tmp('rest');
  const app = create({ dataDir, checkClaude: async () => 'ok', detectModels: async () => ({ names: [], ask: async () => '' }),
    sessions: { list: async () => [], load: async () => null }, projects: { list: async () => [] } });
  const server = http.createServer(app.handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  let heard = '';
  const req = http.get({ host: '127.0.0.1', port, path: '/events' }, (res) => res.on('data', (chunk) => { heard += chunk; }));
  const until = async (found) => { for (let i = 0; i < 100 && !found(); i += 1) await new Promise((resolve) => setTimeout(resolve, 20)); };
  try {
    await until(() => heard.includes('event: snapshot'));
    assert.match(heard, /^retry: \d{3}\n/);
    const answered = await fetch(`http://127.0.0.1:${port}/api/rest`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Flaude': 'page' }, body: '{}' });
    assert.equal(answered.status, 200);
    await until(() => heard.includes('event: resting'));
    assert.match(heard, /event: resting\ndata: \{"on":true\}/);
  } finally { req.destroy(); app.close(); server.close(); }
});
