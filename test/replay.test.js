const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { git, makeRepo, write, drop, tempDir } = require('../dev/actionfixture');
const { parse } = require('../lib/replayline');
const { createLibrary } = require('../lib/library');
const { resolve } = require('../lib/stage');
const { safe, planOf } = require('../lib/replaytree');
const { setUpWith } = require('../dev/replayfixture');
const ActCard = require('../public/actcard.js');

/** A made-up project with a history: three stages, a version tag, a committed secret, a hook that must never run. */
function lampShop() {
  const dir = makeRepo({ 'index.html': '<h1>Lamp Shop</h1>\n', 'style.css': 'h1 { color: red; }\n', '.env': 'KEY=not-a-real-key\n' }, 'lamp-shop');
  git(dir, ['tag', 'v1.0.0']);
  write(dir, 'cart.js', 'export const cart = [];\n');
  write(dir, 'config/.env.local', 'OTHER=1\n');
  git(dir, ['add', '-A']); git(dir, ['commit', '-q', '-m', 'feat: add a cart']);
  write(dir, 'subtitles.js', 'export const subtitles = true;\n');
  git(dir, ['add', '-A']); git(dir, ['commit', '-q', '-m', 'feat: subtitles under the video']);
  write(dir, 'subtitles.js', 'export const subtitles = "styled";\n');
  git(dir, ['add', '-A']); git(dir, ['commit', '-q', '-m', 'fix: subtitles keep their style']);
  const marker = path.join(path.dirname(dir), 'hook-ran');
  ['post-checkout', 'pre-commit', 'post-commit'].forEach((hook) => fs.writeFileSync(path.join(dir, '.git', 'hooks', hook), `#!/bin/sh\necho ran > "${marker.replace(/\\/g, '/')}"\n`, { mode: 0o755 }));
  return { dir, marker, head: git(dir, ['rev-parse', 'HEAD']).trim(), status: () => `${git(dir, ['status', '--porcelain'])}|${git(dir, ['for-each-ref'])}|${fs.readdirSync(path.join(dir, '.git')).sort().join(',')}` };
}

const setUp = () => setUpWith(lampShop());

const under = (dir) => fs.readdirSync(dir, { recursive: true }).map((one) => String(one).replace(/\\/g, '/')).filter((one) => fs.statSync(path.join(dir, one)).isFile()).sort();

test('replay line: only the fixed shapes are a replay; anything more in the sentence is not', () => {
  const asked = (text) => { const got = parse(text); return got && got.kind === 'new' ? [got.name, got.from, got.stage.kind, got.stage.tag || got.stage.hash || got.stage.words || ''] : got && got.kind; };
  assert.deepEqual(asked('開一個新專案 shop2，照 lamp-shop 最新的樣子'), ['shop2', 'lamp-shop', 'latest', '']);
  assert.deepEqual(asked('開新專案shop2照lamp-shop'), ['shop2', 'lamp-shop', 'latest', '']);
  assert.deepEqual(asked('做一個新的專案 shop2，用 lamp-shop v1.0.0 版'), ['shop2', 'lamp-shop', 'tag', 'v1.0.0']);
  assert.deepEqual(asked('開一個新專案 shop2，照 lamp-shop 3f2a1bc 那一版'), ['shop2', 'lamp-shop', 'commit', '3f2a1bc']);
  assert.deepEqual(asked('開一個新專案 shop2，照 lamp-shop 第一次有「字幕」的時候'), ['shop2', 'lamp-shop', 'words', '字幕']);
  assert.deepEqual(asked('開一個新專案 shop2，照 lamp-shop 剛有購物車的時候的樣子'), ['shop2', 'lamp-shop', 'words', '購物車']);
  assert.deepEqual(asked('make a new project shop2 from lamp-shop'), ['shop2', 'lamp-shop', 'latest', '']);
  assert.deepEqual(asked('Make a new project shop2 from lamp-shop at v1.0.0.'), ['shop2', 'lamp-shop', 'tag', 'v1.0.0']);
  assert.deepEqual(asked('make a new project shop2 from lamp-shop when it first had subtitles'), ['shop2', 'lamp-shop', 'words', 'subtitles']);
  assert.equal(asked('把這個專案放進庫'), 'add');
  assert.equal(asked('add this project to the library'), 'add');
  const not = ['可以開一個新專案 shop2，照 lamp-shop 嗎', '開一個新專案 shop2，照 lamp-shop 嗎？', '不要開新專案 shop2 照 lamp-shop', '開一個新專案 shop2', '照 lamp-shop 的樣子改首頁',
    '開一個新專案 shop2，照 lamp-shop 的樣子，然後把標題改掉', '開一個新專案 shop2，照 lamp-shop 但是不要購物車', '為什麼要開新專案 shop2 照 lamp-shop', '開一個新專案 ../x，照 lamp-shop',
    'should I make a new project shop2 from lamp-shop', 'make a new project shop2 from lamp-shop and add a cart', 'make a new project shop2', '把這個專案放進庫好嗎', '把 lamp-shop 放進庫', ''];
  not.forEach((text) => assert.equal(parse(text), null, text));
});

test('library: empty until a project is put in it; a folder that is not a git project is not taken; a path of the tree is checked', async () => {
  const dataDir = tempDir('lib');
  const shop = lampShop();
  const plain = tempDir('plain');
  try {
    const library = createLibrary({ dataDir });
    assert.deepEqual(library.list(), []);
    assert.equal((await library.add(plain)).ok, false);
    assert.deepEqual(await library.add(shop.dir), { ok: true, name: 'lamp-shop' });
    assert.equal((await library.add(shop.dir)).already, true);
    assert.deepEqual(library.list().map((row) => row.name), ['lamp-shop']);
    // git names the folder in full where the temp folder is spelled short (a Windows runner's RUNNER~1): the same folder.
    assert.equal(fs.realpathSync.native(library.named('LAMP-SHOP').dir), fs.realpathSync.native(shop.dir));
    assert.equal(library.named('lamp'), null, 'a name is the whole name, never a guess');
    // A row whose folder is gone, or not a full path, is not a project of the library.
    fs.writeFileSync(library.file, JSON.stringify({ projects: [{ dir: 'relative/x' }, { dir: path.join(plain, 'gone') }, { name: 'shop', dir: shop.dir }] }));
    assert.deepEqual(library.list().map((row) => row.name), ['shop']);
    assert.deepEqual(['a/b.js', '.env', '../x', 'a/../../x', '.git/config', 'a/.GIT/hooks/x', 'a\\b', 'con.txt', 'a/b.', ''].map(safe), [true, true, false, false, false, false, false, false, false, false]);
  } finally { [dataDir, plain].forEach((dir) => fs.rmSync(dir, { recursive: true, force: true })); drop(shop.dir); }
});

test('stage: the latest, a version, a commit by its short name, and words in the commits\' subjects (one fits, several, none)', async () => {
  const shop = lampShop();
  try {
    const got = async (stage) => { const found = await resolve(shop.dir, stage); return found.ok ? found.commit.subject : found.many ? found.many.map((one) => one.subject) : 'none'; };
    assert.equal(await got({ kind: 'latest' }), 'fix: subtitles keep their style');
    assert.equal(await got({ kind: 'tag', tag: 'v1.0.0' }), 'first');
    assert.equal(await got({ kind: 'tag', tag: '1.0.0' }), 'first');
    assert.equal(await got({ kind: 'tag', tag: 'v9.9.9' }), 'none');
    assert.equal(await got({ kind: 'commit', hash: shop.head.slice(0, 8) }), 'fix: subtitles keep their style');
    assert.equal(await got({ kind: 'commit', hash: 'HEAD~1' }), 'none', 'only a commit\'s own name');
    assert.equal(await got({ kind: 'words', words: 'cart' }), 'feat: add a cart');
    assert.deepEqual(await got({ kind: 'words', words: 'Subtitles' }), ['feat: subtitles under the video', 'fix: subtitles keep their style'], 'oldest first');
    assert.equal(await got({ kind: 'words', words: 'subtitles video' }), 'feat: subtitles under the video');
    assert.equal(await got({ kind: 'words', words: 'checkout' }), 'none');
  } finally { drop(shop.dir); }
});

test('replay: with nothing in the library the sentence is not answered here; a project not in it, or a stage nothing fits, is not either', async () => {
  const at = setUp();
  try {
    assert.equal((await at.line('開一個新專案 shop2，照 lamp-shop 最新的樣子')).json.ran, false);
    assert.equal((await at.line('把這個專案放進庫')).json.ran, true);
    assert.match(at.last().text, /bench 放進庫了/);
    assert.equal((await at.line('開一個新專案 shop2，照 lamp-shop 最新的樣子')).json.ran, false, 'lamp-shop is not in the library');
    assert.equal((await at.line('開一個新專案 shop2，照 bench v3.0.0 版')).json.ran, false);
    assert.deepEqual(fs.readdirSync(at.parent), []);
    assert.equal((await at.line('開一個新專案 shop2，照 bench', { typed: false })).status, 403, 'only on the person\'s own Enter');
  } finally { at.done(); }
});

test('replay: a project at a stage is made again as a new project, from the commit alone; the library project is not touched and nothing of it runs', async () => {
  const at = setUp();
  try {
    fs.writeFileSync(path.join(at.dataDir, 'library.json'), JSON.stringify({ projects: [{ dir: at.shop.dir }] }));
    const before = at.shop.status();
    // Not committed: it is not part of any stage.
    write(at.shop.dir, 'notes-not-committed.txt', 'x\n');
    const made = await at.line('開一個新專案 shop2，照 lamp-shop 剛有 cart 的時候');
    assert.equal(made.json.ran, true);
    const where = path.join(at.parent, 'shop2');
    assert.deepEqual(under(where), ['cart.js', 'index.html', 'style.css'], 'that commit\'s tracked files; no .env, no .git, nothing uncommitted, nothing later');
    assert.equal(fs.readFileSync(path.join(where, 'index.html'), 'utf8'), '<h1>Lamp Shop</h1>\n');
    const card = at.last();
    assert.deepEqual([card.replay.project, card.replay.subject, card.replay.files, card.replay.stage, card.made, card.tile], ['lamp-shop', 'feat: add a cart', 3, 'cart', where, 'c-new1']);
    assert.deepEqual(card.replay.secrets, ['.env', 'config/.env.local'], 'said on the card');
    assert.deepEqual(at.opened(), [where]);
    assert.equal(fs.existsSync(at.shop.marker), false, 'no hook of the library project ran');
    fs.rmSync(path.join(at.shop.dir, 'notes-not-committed.txt'));
    assert.equal(at.shop.status(), before, 'nothing was written into the library project');
    const line = at.routes.ledger.read(where)[0];
    assert.deepEqual([line.action, line.from.project, line.from.commit.length, line.from.stage, line.from.files], ['replay', 'lamp-shop', 40, 'cart', 3]);
    assert.match(ActCard.html(card), /新專案 shop2[\s\S]*lamp-shop 在 [0-9a-f]{7}[\s\S]*沒有帶過來（可能有密鑰）：\.env、config\/\.env\.local[\s\S]*0 token/);
    // The name is taken now: nothing is written over it.
    assert.equal((await at.line('開一個新專案 shop2，照 lamp-shop v1.0.0 版')).json.ran, true);
    assert.match(at.last().text, /已經有 shop2 了，沒有動它/);
    assert.equal(at.last().still, true);
    assert.deepEqual(under(where), ['cart.js', 'index.html', 'style.css']);
    // The latest, and a version.
    await at.line('make a new project shop3 from lamp-shop');
    assert.deepEqual(under(path.join(at.parent, 'shop3')), ['cart.js', 'index.html', 'style.css', 'subtitles.js']);
    assert.equal(fs.readFileSync(path.join(at.parent, 'shop3', 'subtitles.js'), 'utf8'), 'export const subtitles = "styled";\n');
    await at.line('開一個新專案 shop4，照 lamp-shop v1.0.0 版');
    assert.deepEqual(under(path.join(at.parent, 'shop4')), ['index.html', 'style.css']);
  } finally { at.done(); }
});

test('replay: a stage that several commits fit runs nothing; the card lists them, and the sentence of one makes it', async () => {
  const at = setUp();
  try {
    fs.writeFileSync(path.join(at.dataDir, 'library.json'), JSON.stringify({ projects: [{ dir: at.shop.dir }] }));
    assert.equal((await at.line('開一個新專案 shop2，照 lamp-shop 第一次有「subtitles」的時候')).json.ran, true);
    const card = at.last();
    assert.deepEqual(card.choices.map((one) => one.subject), ['feat: subtitles under the video', 'fix: subtitles keep their style']);
    assert.deepEqual([card.still, card.count, fs.readdirSync(at.parent).length, at.opened().length], [true, 2, 0, 0]);
    assert.match(ActCard.html(card), /data-say="開一個新專案 shop2，照 lamp-shop [0-9a-f]{7} 那一版"/);
    assert.equal(ActCard.undoable([card]), null, 'nothing in it to take back');
    assert.equal((await at.line(card.choices[0].say)).json.ran, true);
    assert.equal(fs.readFileSync(path.join(at.parent, 'shop2', 'subtitles.js'), 'utf8'), 'export const subtitles = true;\n');
  } finally { at.done(); }
});

test('replay undo: the new folder is removed while it is exactly what was written; once changed it is left alone', async () => {
  const at = setUp();
  try {
    fs.writeFileSync(path.join(at.dataDir, 'library.json'), JSON.stringify({ projects: [{ dir: at.shop.dir }] }));
    const first = await at.line('開一個新專案 shop2，照 lamp-shop');
    const where = path.join(at.parent, 'shop2');
    assert.equal(ActCard.undoable(at.cards()).id, first.json.item);
    const back = await at.undo(first.json.item);
    assert.deepEqual([back.status, fs.existsSync(where), at.last().undone], [200, false, true]);
    assert.deepEqual(at.closed(), ['c-new1']);
    assert.equal((await at.undo(first.json.item)).status, 409, 'once');
    const second = await at.line('開一個新專案 shop2，照 lamp-shop');
    write(where, 'mine.txt', 'my own work\n');
    const kept = await at.undo(second.json.item);
    assert.deepEqual([kept.status, fs.existsSync(path.join(where, 'mine.txt'))], [409, true]);
    assert.match(kept.json.error, /改過了/);
    fs.rmSync(path.join(where, 'mine.txt'));
    write(where, 'index.html', '<h1>Mine</h1>\n');
    assert.equal((await at.undo(second.json.item)).status, 409, 'a changed file too');
  } finally { at.done(); }
});

test('replay tree: links and sub-repositories of a commit are left out and counted', async () => {
  const shop = lampShop();
  try {
    git(shop.dir, ['update-index', '--add', '--cacheinfo', `120000,${git(shop.dir, ['rev-parse', 'HEAD:index.html']).trim()},shortcut`]);
    git(shop.dir, ['update-index', '--add', '--cacheinfo', `160000,${shop.head},inner`]);
    git(shop.dir, ['-c', `core.hooksPath=${path.join(shop.dir, 'no-hooks')}`, 'commit', '-q', '-m', 'odd entries']);
    const plan = await planOf(shop.dir, git(shop.dir, ['rev-parse', 'HEAD']).trim());
    assert.deepEqual([plan.left.links, plan.left.repos, plan.left.secrets, plan.files.map((file) => file.path).sort()], [['shortcut'], ['inner'], ['.env', 'config/.env.local'], ['cart.js', 'index.html', 'style.css', 'subtitles.js']]);
  } finally { drop(shop.dir); }
});
