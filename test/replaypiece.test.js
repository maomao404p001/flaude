const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { git, makeRepo, read, write } = require('../dev/actionfixture');
const { setUpWith } = require('../dev/replayfixture');
const { parse } = require('../lib/replayline');
const { find } = require('../lib/replaypiece');
const ActCard = require('../public/actcard.js');

const PAGE = '<!doctype html>\n<html>\n<body>\n  <nav>\n    <a href="/">Home</a>\n  </nav>\n  <h1>Shop</h1>\n  <p>Welcome.</p>\n  <footer>bye</footer>\n</body>\n</html>\n';
const STYLE = 'body { margin: 0; }\nh1 { color: red; }\np { line-height: 1.5; }\nnav { display: flex; }\nfooter { color: gray; }\n';
const DARK = '@media (prefers-color-scheme: dark) { body { background: #111; } }\n';
const LOGIN = '    <a href="/login">Log in</a>\n';

/** A made-up library project whose commits are the pieces: dark mode, a login page, a fix to it, settings with a secret. */
function lampShop() {
  const dir = makeRepo({ 'index.html': PAGE, 'style.css': STYLE }, 'lamp-shop');
  const commit = (subject) => { git(dir, ['add', '-A']); git(dir, ['commit', '-q', '-m', subject]); return git(dir, ['rev-parse', 'HEAD']).trim(); };
  const first = git(dir, ['rev-parse', 'HEAD']).trim();
  write(dir, 'style.css', STYLE + DARK); write(dir, 'theme.js', 'export const theme = "dark";\n');
  const dark = commit('feat: dark mode');
  write(dir, 'auth/login.js', 'export const login = () => "form";\n'); write(dir, 'index.html', PAGE.replace('  </nav>', `${LOGIN}  </nav>`));
  const login = commit('feat: login page');
  write(dir, 'auth/login.js', 'export const login = () => "blue form";\n');
  const fix = commit('fix: login button colour');
  write(dir, '.env', 'KEY=not-a-real-key\n'); write(dir, 'settings.js', 'export const settings = {};\n');
  const settings = commit('chore: settings');
  const state = () => `${git(dir, ['status', '--porcelain'])}|${git(dir, ['for-each-ref'])}|${git(dir, ['count-objects'])}`;
  return { dir, first, dark, login, fix, settings, state };
}

/** The open project: the same beginnings, with a change of its own. */
function setUp(bench = { 'index.html': PAGE, 'style.css': STYLE.replace('red', 'blue') }) {
  const at = setUpWith(lampShop(), bench);
  fs.writeFileSync(path.join(at.dataDir, 'library.json'), JSON.stringify({ projects: [{ dir: at.shop.dir }] }));
  return at;
}

test('piece line: the shapes that name a piece, and the sentences that are not one', () => {
  const what = (text) => { const got = parse(text); return got && got.kind === 'piece' ? [got.from, got.what.kind, got.what.hash || got.what.words || `${got.what.from}..${got.what.to}`] : got; };
  assert.deepEqual(what('把 lamp-shop 的 3f2a1bc 套進來'), ['lamp-shop', 'commit', '3f2a1bc']);
  assert.deepEqual(what('把 lamp-shop 的 3f2a1bc..9d8e7f6 套進來'), ['lamp-shop', 'range', '3f2a1bc..9d8e7f6']);
  assert.deepEqual(what('把 lamp-shop 的「深色模式」拿過來'), ['lamp-shop', 'words', '深色模式']);
  assert.deepEqual(what('把 lamp-shop 的登入拿過來'), ['lamp-shop', 'words', '登入']);
  assert.deepEqual(what('apply 3f2a1bc from lamp-shop'), ['lamp-shop', 'commit', '3f2a1bc']);
  assert.deepEqual(what('bring the dark mode from lamp-shop'), ['lamp-shop', 'words', 'dark mode']);
  ['把 lamp-shop 的登入拿過來好嗎', '不要把 lamp-shop 的登入拿過來', '把 lamp-shop 的登入和購物車拿過來，再改顏色', '把 lamp-shop 的登入拿過來，但是按鈕要綠的', '把 --accent 換成 #2563eb', '把標題的字拿過來',
    'can you bring the dark mode from lamp-shop', 'bring the dark mode from lamp-shop and make it purple', 'apply the fix'].forEach((text) => assert.equal(parse(text), null, text));
});

test('piece: a commit of a library project is merged onto the open project with no turn, beside the project\'s own changes; undo takes it back', async () => {
  const at = setUp();
  try {
    const before = at.shop.state();
    const made = await at.line(`把 lamp-shop 的 ${at.shop.dark.slice(0, 7)} 套進來`);
    assert.equal(made.json.ran, true);
    assert.equal(read(at.work, 'style.css'), STYLE.replace('red', 'blue') + DARK, 'its own change and the piece');
    assert.equal(read(at.work, 'theme.js'), 'export const theme = "dark";\n');
    assert.equal(git(at.work, ['status', '--porcelain']), ' M style.css\n?? theme.js\n', 'nothing staged: the index is the person\'s');
    assert.equal(at.shop.state(), before, 'the library project is only read');
    const card = at.last();
    assert.deepEqual([card.replay.kind, card.replay.project, card.replay.commit, card.replay.subject, card.replay.stage, card.changed.map((one) => one.path).sort()], ['piece', 'lamp-shop', at.shop.dark, 'feat: dark mode', 'commit', ['style.css', 'theme.js']]);
    assert.match(card.tell, /brought commit [0-9a-f]{7} \("feat: dark mode"\) of their own project lamp-shop[\s\S]*style\.css/);
    assert.match(ActCard.html(card), /lamp-shop 的 [0-9a-f]{7}[\s\S]*feat: dark mode[\s\S]*style\.css[\s\S]*0 token[\s\S]*data-undo="card1"/);
    const line = at.routes.ledger.read(at.work)[0];
    assert.deepEqual([line.action, line.from.project, line.from.commit, line.changed.slice().sort()], ['replay', 'lamp-shop', at.shop.dark, ['style.css', 'theme.js']]);
    // Said again: it is already so, and nothing is written.
    await at.line(`把 lamp-shop 的 ${at.shop.dark.slice(0, 7)} 套進來`);
    assert.match(at.last().text, /已經是那個樣子/);
    const back = await at.undo(made.json.item);
    assert.equal(back.status, 200);
    assert.deepEqual([read(at.work, 'style.css'), fs.existsSync(path.join(at.work, 'theme.js'))], [STYLE.replace('red', 'blue'), false]);
  } finally { at.done(); }
});

test('piece: when one file does not merge cleanly nothing is written, and the sentence goes to Claude with the diff in front of it', async () => {
  const mine = '    <a href="/cart">Cart</a>\n';
  const at = setUp({ 'index.html': PAGE.replace('  </nav>', `${mine}  </nav>`), 'style.css': STYLE });
  try {
    const made = await at.line(`把 lamp-shop 的 ${at.shop.login.slice(0, 7)} 套進來`);
    assert.equal(made.json.ran, false, 'the page sends the sentence on');
    assert.equal(read(at.work, 'index.html'), PAGE.replace('  </nav>', `${mine}  </nav>`));
    assert.equal(fs.existsSync(path.join(at.work, 'auth')), false, 'not the file that would have fitted either');
    assert.equal(git(at.work, ['status', '--porcelain']), '');
    const card = at.last();
    assert.deepEqual([card.still, card.replay.kind, card.replay.commit], [true, 'handed', at.shop.login]);
    assert.match(card.tell, /does not fit the files here, so nothing was changed[\s\S]*- index\.html:[\s\S]*```diff[\s\S]*\+export const login = \(\) => "form";[\s\S]*\+ {4}<a href="\/login">Log in<\/a>/);
    assert.equal(at.routes.ledger.read(at.work).length, 0, 'nothing ran');
    assert.doesNotMatch(ActCard.html(card), /ac-said/, 'the sentence follows as the person\'s own message');
    assert.match(card.tell, /- index\.html: both sides changed the same lines/);
    assert.equal(ActCard.undoable(at.cards()), null);
  } finally { at.done(); }
});

test('piece: a run of commits goes on as one; a committed .env is not carried and the card says so', async () => {
  const at = setUp();
  try {
    assert.equal((await at.line(`把 lamp-shop 的 ${at.shop.dark.slice(0, 7)}..${at.shop.fix.slice(0, 7)} 套進來`)).json.ran, true);
    assert.equal(read(at.work, 'auth/login.js'), 'export const login = () => "blue form";\n', 'both commits after the first named');
    assert.equal(read(at.work, 'index.html'), PAGE.replace('  </nav>', `${LOGIN}  </nav>`));
    assert.equal(fs.existsSync(path.join(at.work, 'theme.js')), false, 'the run starts after its first commit');
    assert.deepEqual([at.last().replay.commits, at.last().replay.base], [2, at.shop.dark]);
    // The other way round is not a run.
    assert.equal((await at.line(`把 lamp-shop 的 ${at.shop.fix.slice(0, 7)}..${at.shop.dark.slice(0, 7)} 套進來`)).json.ran, false);
    assert.equal((await at.line(`apply ${at.shop.settings.slice(0, 7)} from lamp-shop`)).json.ran, true);
    assert.deepEqual([fs.existsSync(path.join(at.work, '.env')), read(at.work, 'settings.js'), at.last().replay.secrets], [false, 'export const settings = {};\n', ['.env']]);
    assert.match(ActCard.html(at.last()), /沒有帶過來（可能有密鑰）：\.env/);
  } finally { at.done(); }
});

test('piece by words: one commit that fits runs, several are listed and nothing runs, none goes to Claude; a touched path counts', async () => {
  const at = setUp();
  try {
    assert.deepEqual((await find(at.shop.dir, 'login')).map((one) => one.subject), ['feat: login page', 'fix: login button colour']);
    assert.deepEqual((await find(at.shop.dir, 'theme')).map((one) => one.subject), ['feat: dark mode'], 'by the path it touched');
    assert.deepEqual((await find(at.shop.dir, 'style')).map((one) => one.subject), ['first', 'feat: dark mode'], 'paths, oldest first');
    assert.equal((await at.line('把 lamp-shop 的「dark mode」拿過來')).json.ran, true);
    assert.equal(read(at.work, 'style.css'), STYLE.replace('red', 'blue') + DARK);
    assert.equal(at.last().replay.stage, 'dark mode', 'how it was asked for is kept');
    assert.equal((await at.line('bring the login from lamp-shop')).json.ran, true);
    const card = at.last();
    assert.deepEqual([card.still, card.choices.map((one) => one.subject), fs.existsSync(path.join(at.work, 'auth'))], [true, ['feat: login page', 'fix: login button colour'], false]);
    assert.match(ActCard.html(card), /data-say="把 lamp-shop 的 [0-9a-f]{7} 套進來"/);
    assert.equal((await at.line(card.choices[0].say)).json.ran, true);
    assert.equal(read(at.work, 'auth/login.js'), 'export const login = () => "form";\n');
    assert.equal((await at.line('把 lamp-shop 的 checkout 拿過來')).json.ran, false);
    assert.equal((await at.line('把 other-shop 的 login 拿過來')).json.ran, false, 'not a project of the library');
  } finally { at.done(); }
});

test('piece: a project that ends its lines the Windows way keeps them; a path that leads out of the project is not written', async () => {
  const crlf = (text) => text.replace(/\n/g, '\r\n');
  const at = setUp({ 'index.html': PAGE, 'style.css': 'x' });
  try {
    fs.writeFileSync(path.join(at.work, 'style.css'), crlf(STYLE.replace('red', 'blue')));
    assert.equal((await at.line(`把 lamp-shop 的 ${at.shop.dark.slice(0, 7)} 套進來`)).json.ran, true);
    assert.equal(fs.readFileSync(path.join(at.work, 'style.css'), 'utf8'), crlf(STYLE.replace('red', 'blue') + DARK));
    // auth is a link to a folder outside the project: the piece's auth/login.js would land there.
    const outside = path.join(path.dirname(at.work), 'outside');
    fs.mkdirSync(outside);
    fs.symlinkSync(outside, path.join(at.work, 'auth'), 'junction');
    assert.equal((await at.line(`把 lamp-shop 的 ${at.shop.login.slice(0, 7)} 套進來`)).json.ran, false);
    assert.deepEqual([fs.readdirSync(outside), read(at.work, 'index.html')], [[], PAGE]);
  } finally { at.done(); }
});
