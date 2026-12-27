/**
 * The tile's line as the door to the actions (lib/actionpage.js behind lib/actionroutes.js): a sentence that is
 * plainly one kept action is run with no turn and leaves a card; anything else is answered "not run"; the card's
 * key takes back only what the run changed; a change made by hand a second time is offered to be kept.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { createActionRoutes } = require('../lib/actionroutes');
const { makeRepo, read, write, drop, tempDir, SITE } = require('../dev/actionfixture');

/** One project with a work tile (c-a), a chat tile (c-chat), the routes, and the thread they write cards into. */
function setUp(spelled = (dir) => dir) {
  const dataDir = tempDir('actpage');
  const first = makeRepo(SITE, 'first');
  // The folder as the tile has it: not always the spelling the disk gives back (a link on the way to it).
  const folders = { 'c-a': spelled(first) };
  let cards = [];
  let told = [];
  const thread = {
    card: (conv, fields, tell) => { const id = `card${cards.length + 1}`; cards = cards.concat({ ...fields, id, conv, kind: 'act' }); if (tell) told = told.concat(tell); return id; },
    patch: (conv, id, patch, tell) => { cards = cards.map((one) => (one.id === id ? { ...one, ...patch } : one)); if (tell) told = told.concat(tell); return true; },
    item: (conv, id) => cards.find((one) => one.id === id && one.conv === conv) || null,
  };
  const routes = createActionRoutes({ dataDir, convOf: () => undefined, attach: () => {}, folderOf: (conv) => folders[conv] || '', folders: () => Object.values(folders),
    projects: { list: async () => [] }, thread,
    // These tests are about what comes before what; with git slow on a busy machine the 3 s a turn waits at most ran out.
    readyMs: 60000 });
  let n = 0;
  const line = (text, more = {}) => routes.post('/api/actions/line', { id: 'c-a', text, typed: true, ...more });
  const undo = (item, more = {}) => routes.post('/api/actions/undo', { id: 'c-a', item, typed: true, ...more });
  const say = (text) => { n += 1; routes.onEvent('item', { conv: 'c-a', item: { id: `i${n}`, kind: 'user', text, queued: false } }); return routes.idle(); };
  const quiet = () => { routes.onEvent('conv', { id: 'c-a', mode: 'working' }); routes.onEvent('conv', { id: 'c-a', mode: 'idle' }); return routes.idle(); };
  const ledger = () => routes.ledger.read(first).map(({ when, tree, ...rest }) => rest);
  const done = () => { fs.rmSync(dataDir, { recursive: true, force: true }); drop(first); };
  return { dataDir, first, routes, line, undo, say, quiet, ledger, cards: () => cards, told: () => told, done };
}

const ACCENT = /--accent:\s*([^;]+)/;
const accent = (dir) => read(dir, 'style.css').match(ACCENT)[1];

test('action line: a sentence that is plainly one action is run with no turn; the card says what was done', async () => {
  const at = setUp();
  try {
    const ran = await at.line('把 --accent 換成 #2563eb');
    assert.deepEqual([ran.status, ran.json.ran], [200, true]);
    assert.equal(accent(at.first), '#2563eb');
    const [card] = at.cards();
    assert.equal(ran.json.item, card.id);
    assert.equal(card.said, '把 --accent 換成 #2563eb');
    assert.equal(card.act.name, 'css-color');
    assert.match(card.act.file, /css-color[\\/]run\.js$/);
    assert.deepEqual(card.params, { from: '--accent', color: '#2563eb' });
    assert.equal(card.project, 'first');
    assert.deepEqual(card.changed, [{ path: 'style.css', status: 'M', added: 1, removed: 1 }]);
    assert.match(card.before, /^[0-9a-f]{40}$/);
    assert.match(card.text, /^動作 css-color：style\.css \+1 −1（沒有經過 Claude）$/, 'what a face that knows no cards shows');
    assert.deepEqual(at.ledger(), [{ said: '把 --accent 換成 #2563eb', action: 'css-color', params: { from: '--accent', color: '#2563eb' }, changed: ['style.css'] }]);
    // Claude was not there: it is told in front of the next sentence, so it does not edit from what it read before.
    assert.equal(at.told().length, 1);
    assert.match(at.told()[0], /^<flaude-action>\nThe user ran the kept action css-color \(from=--accent, color=#2563eb\) themselves/);
    assert.match(at.told()[0], /style\.css \+1 −1\. Read those files again/);
  } finally { at.done(); }
});

test('action line: what was run teaches the next sentence: the blank nobody says comes from the same asking', async () => {
  const at = setUp();
  try {
    assert.equal((await at.line('把主色換成紅色')).json.ran, false, 'nothing says yet which variable 主色 is');
    // Claude did it once through Act, with the sentence of that turn: the ledger knows now.
    await at.say('把主色換成藍色');
    at.routes.ledger.append(at.first, { said: '把主色換成藍色', action: 'css-color', params: { from: '--accent', color: 'blue' }, changed: ['style.css'] });
    await at.quiet();
    const ran = await at.line('把主色換成紅色');
    assert.equal(ran.json.ran, true, JSON.stringify(ran.json));
    assert.equal(accent(at.first), 'red');
    assert.equal((await at.line('把副色換成綠色')).json.ran, false);
    assert.equal(accent(at.first), 'red');
  } finally { at.done(); }
});

test('action line: everything else is left to Claude, and nothing is touched', async () => {
  const at = setUp();
  try {
    const before = read(at.first, 'style.css');
    for (const text of ['主色為什麼是藍的', '不要改顏色', '把 --accent 換成 #2563eb 然後加一頁聯絡我們', '把 --accent 換成 #2563eb 嗎', '幫我看看這個站', `把 --accent 換成 #2563eb${'。'.repeat(80)}`]) {
      const made = await at.line(text);
      assert.deepEqual([made.status, made.json.ran], [200, false], text);
      assert.equal(typeof made.json.why, 'string');
    }
    assert.equal((await at.line('把 --accent 換成 #2563eb', { id: 'c-chat' })).json.why, 'not a work tile');
    assert.equal((await at.line('把 --accent 換成 #2563eb', { typed: false })).status, 403);
    assert.equal((await at.line('把 --accent 換成 #2563eb', { id: '../x' })).status, 400);
    assert.equal((await at.line(undefined)).status, 400);
    // A turn is running in the tile: its line goes to Claude (and waits its turn there) like any other.
    await at.say('先做別的');
    assert.equal((await at.line('把 --accent 換成 #2563eb')).json.why, 'a turn is running');
    await at.quiet();
    // The action itself refuses (nothing here defines the variable): the files are as they were, and Claude gets the sentence.
    const failed = await at.line('把 --nothing 換成 #2563eb');
    assert.equal(failed.json.ran, false);
    assert.match(failed.json.why, /did not finish/);
    assert.equal(read(at.first, 'style.css'), before);
    assert.deepEqual(at.cards(), []);
    assert.deepEqual(at.ledger(), []);
  } finally { at.done(); }
});

test('action line: the card\'s key takes the run back: only its files, and only those still as it left them', async () => {
  const at = setUp();
  try {
    const original = read(at.first, 'style.css');
    const ran = await at.line('把 --accent 換成 #2563eb');
    // Something else was changed since, by hand: taking the run back does not take that with it.
    write(at.first, 'index.html', `${read(at.first, 'index.html')}<p>mine</p>\n`);
    assert.equal((await at.undo(ran.json.item, { typed: false })).status, 403);
    assert.equal((await at.undo('card99')).status, 404);
    const back = await at.undo(ran.json.item);
    assert.equal(back.status, 200, JSON.stringify(back.json));
    assert.deepEqual(back.json.back, ['style.css']);
    assert.equal(read(at.first, 'style.css'), original);
    assert.match(read(at.first, 'index.html'), /<p>mine<\/p>/);
    assert.equal(at.cards()[0].undone, true);
    assert.equal((await at.undo(ran.json.item)).status, 409, 'once');
    assert.deepEqual(at.ledger().map((one) => [one.action, Boolean(one.undo)]), [['css-color', false], ['css-color', true]]);
    assert.deepEqual(at.routes.ledger.uses(), {}, 'a run taken back is not a use');
    assert.deepEqual(at.routes.ledger.sayings(at.first), {}, 'nor a way the action was rightly asked for');
    assert.match(at.told()[1], /took that run of css-color back: style\.css is as before it/);
    // The file the run changed was changed again afterwards: it is left alone, and the card says so.
    const again = await at.line('把 --accent 換成 #16a34a');
    write(at.first, 'style.css', `${read(at.first, 'style.css')}\n.mine { color: red; }\n`);
    const refused = await at.undo(again.json.item);
    assert.equal(refused.status, 409);
    assert.match(refused.json.error, /後來又被改過/);
    assert.match(read(at.first, 'style.css'), /#16a34a[\s\S]*\.mine/);
    // While Claude is at work in the tile nothing is taken back under it.
    const third = await at.line('把 #16a34a 換成 #111111');
    await at.say('做點事');
    assert.equal((await at.undo(third.json.item)).status, 409);
    await at.quiet();
    assert.equal((await at.undo(third.json.item)).status, 200);
  } finally { at.done(); }
});

test('action line: the same thing asked for by hand a second time is offered to be kept, once', async () => {
  const at = setUp();
  try {
    const blue = (color) => write(at.first, 'style.css', read(at.first, 'style.css').replace(ACCENT, `--accent: ${color}`));
    await at.say('把標題改得醒目一點');
    blue('#2563eb');
    await at.quiet();
    assert.deepEqual(at.cards(), [], 'the first time is only a line in the ledger');
    await at.say('這個站在賣什麼？');
    await at.quiet();
    await at.say('把標題改得醒目一點');
    blue('#dc2626');
    await at.quiet();
    assert.deepEqual(at.cards().map(({ id, conv, ...rest }) => rest), [{ kind: 'act', offer: true, said: '把標題改得醒目一點', times: 2, text: '這件事動手做過 2 次了，可以留成動作。' }]);
    await at.say('加一個聯絡表單');
    write(at.first, 'index.html', `${read(at.first, 'index.html')}<form></form>\n`);
    await at.quiet();
    assert.equal(at.cards().length, 1, 'another thing: nothing is offered');
    await at.say('把標題改得醒目一點');
    blue('#16a34a');
    await at.quiet();
    assert.equal(at.cards().length, 1, 'a third time: it was offered once and let pass, and is not offered again');
  } finally { at.done(); }
});

test('turn start: Claude is not given the sentence before the project\'s picture is taken, so an early first edit is still a line', async () => {
  const at = setUp();
  try {
    // A first turn, whose end-of-turn work is still in the folder's line when the second begins.
    await at.say('先做第一件');
    write(at.first, 'index.html', `${read(at.first, 'index.html')}<p>one</p>\n`);
    at.routes.onEvent('conv', { id: 'c-a', mode: 'working' });
    at.routes.onEvent('conv', { id: 'c-a', mode: 'idle' });
    at.routes.onEvent('item', { conv: 'c-a', item: { id: 'second', kind: 'user', text: '把標題改掉', queued: false } });
    // What the conversation does before it hands the sentence to Claude (lib/conversation.js): it waits here.
    await at.routes.ready('c-a');
    write(at.first, 'style.css', `${read(at.first, 'style.css')}\n.early { color: red; }\n`);
    await at.quiet();
    assert.deepEqual(at.ledger().map((line) => [line.said, line.changed]), [['先做第一件', ['index.html']], ['把標題改掉', ['style.css']]]);
    await at.routes.ready('c-a');
    await at.routes.ready('c-zzz');
  } finally { at.done(); }
});

test('turn start: a sentence sent while an action of the person\'s own is still writing waits for it to end', async () => {
  const at = setUp();
  try {
    const order = [];
    const running = at.line('把 --accent 換成 #2563eb').then((made) => { order.push(`action ${made.json.ran}`); });
    // The next sentence goes to Claude at once (the page gave the line back): its turn begins, and waits.
    at.routes.onEvent('item', { conv: 'c-a', item: { id: 'next', kind: 'user', text: '再幫我看一下', queued: false } });
    const waited = at.routes.ready('c-a').then(() => { order.push(`claude starts, accent ${accent(at.first)}`); });
    await Promise.all([running, waited]);
    assert.deepEqual(order, ['action true', 'claude starts, accent #2563eb']);
    assert.equal(at.told().length, 1, 'and what the action did is there to be said in front of it');
    await at.quiet();
  } finally { at.done(); }
});

test('turn start: a store that does not answer does not hold the conversation; the turn goes on and nothing is concluded from it', async () => {
  const { createActionTool } = require('../lib/actiontool');
  const { createLedger } = require('../lib/ledger');
  const dataDir = tempDir('actlate');
  const dir = makeRepo(SITE, 'late');
  const tick = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
  try {
    // A store whose pictures come when the test lets them, or at once.
    let stuck = true;
    let waiting = [];
    let n = 0;
    const picture = () => { n += 1; return { ok: true, tree: String(n).padStart(40, '0'), repo: {} }; };
    const letGo = () => { stuck = false; waiting.forEach((resolve) => resolve(picture())); waiting = []; };
    const snaps = { snapshot: () => (stuck ? new Promise((resolve) => { waiting = waiting.concat(resolve); }) : Promise.resolve(picture())),
      changes: async () => [{ path: 'style.css', status: 'M', added: 1, removed: 0 }], prune: async () => ({ ok: true, kept: [] }) };
    const ledger = createLedger({ dataDir });
    const tool = createActionTool({ library: { list: () => [], read: () => null }, ledger, snaps, runner: {}, convOf: () => undefined, attach: () => {}, folderOf: () => dir, known: async () => true, readyMs: 40 });
    const turn = async (id, text) => {
      tool.onEvent('item', { conv: 'c-a', item: { id, kind: 'user', text, queued: false } });
      const began = Date.now();
      // (The limit's timer does not keep a process alive by itself; this one stands in for the server.)
      await Promise.all([tool.ready('c-a'), tick(60)]);
      tool.onEvent('conv', { id: 'c-a', mode: 'working' });
      tool.onEvent('conv', { id: 'c-a', mode: 'idle' });
      return Date.now() - began;
    };
    assert.ok(await turn('i1', '改一下') < 2000, 'it went on');
    // The next turn in that folder is not made to wait: the wait is paid once.
    tool.onEvent('item', { conv: 'c-a', item: { id: 'i2', kind: 'user', text: '再改一下', queued: false } });
    const again = Date.now();
    await tool.ready('c-a');
    assert.ok(Date.now() - again < 30, 'at once');
    tool.onEvent('conv', { id: 'c-a', mode: 'working' });
    tool.onEvent('conv', { id: 'c-a', mode: 'idle' });
    await tick(60);
    letGo();
    await tool.idle();
    assert.deepEqual(ledger.read(dir), [], 'the pictures came after Claude had started: what they show as changed is not trusted');
    // The store answers in time again: the first turn finds that out (and is still not trusted), the next is a line.
    await turn('i3', '第三次');
    await tool.idle();
    await turn('i4', '第四次');
    await tool.idle();
    assert.deepEqual(ledger.read(dir).map((line) => line.said), ['第四次']);
  } finally { fs.rmSync(dataDir, { recursive: true, force: true }); drop(dir); }
});

test('a work tile that is there has its project\'s store opened before anything is asked of it', async () => {
  const at = setUp();
  try {
    at.routes.onEvent('conv', { id: 'c-a', mode: 'idle' });
    at.routes.onEvent('conv', { id: 'c-a', mode: 'idle' });
    at.routes.onEvent('conv', { id: 'c-chat', mode: 'idle' });
    await at.routes.idle();
    const store = path.join(at.dataDir, 'snap');
    const stores = fs.readdirSync(store).filter((name) => fs.existsSync(path.join(store, name, 'objects')));
    assert.equal(stores.length, 1, `one store, for the one project: ${fs.readdirSync(store).join(' ')}`);
    assert.equal((await at.line('把 --accent 換成 #2563eb')).json.ran, true);
    // A chat has no project: a turn in it takes no picture of anything (least of all of the folder Flaude runs in).
    at.routes.onEvent('item', { conv: 'c-chat', item: { id: 'chat1', kind: 'user', text: '聊聊', queued: false } });
    await at.routes.ready('c-chat');
    at.routes.onEvent('conv', { id: 'c-chat', mode: 'working' });
    at.routes.onEvent('conv', { id: 'c-chat', mode: 'idle' });
    await at.routes.idle();
    assert.equal(fs.readdirSync(store).length, 1);
  } finally { at.done(); }
});

test('undo: a project reached through a link (a mac\'s temp folder is one) is taken back like any other', async () => {
  const link = path.join(tempDir('actlink'), 'shop');
  const at = setUp((dir) => { fs.symlinkSync(dir, link, 'junction'); return link; });
  try {
    const ran = await at.line('把 --accent 換成 #2563eb');
    assert.equal(ran.json.ran, true);
    assert.equal(accent(at.first), '#2563eb');
    const back = await at.undo(ran.json.item);
    assert.deepEqual([back.status, back.json.error], [200, undefined]);
    assert.equal(accent(at.first), '#b45309');
    assert.deepEqual(at.ledger().map((one) => [one.action, Boolean(one.undo)]), [['css-color', false], ['css-color', true]], 'both lines in the one ledger of that project');
  } finally { at.done(); fs.rmSync(path.dirname(link), { recursive: true, force: true }); }
});
