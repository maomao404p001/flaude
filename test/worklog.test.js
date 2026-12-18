/**
 * The time record: computed from Claude Code's own transcripts, every conversation on the machine, the
 * terminal's included. Two figures: time present (all turns merged, short gaps bridged) and AI time
 * (each turn from its sentence to its last reply, summed).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { turnsOf, figures, createWorklog, FIRST_SCAN_DAYS } = require('../lib/worklog');
const Day = require('../public/day.js');
const { tempDir } = require('./fixtures/tmp');

const MIN = 60000;
const D = '2026-03-10';
const at = (h, m = 0, date = D) => { const [y, mo, d] = date.split('-').map(Number); return new Date(y, mo - 1, d, h, m).getTime(); };
const iso = (ms) => new Date(ms).toISOString();
// A sentence a person typed in a terminal, as Claude Code 2.1.346 writes it down.
const user = (ms, text, more = {}) => JSON.stringify({ type: 'user', timestamp: iso(ms), cwd: 'C:\\code\\webshop', entrypoint: 'cli', promptSource: 'typed', turnOrigin: 'human', origin: { kind: 'human' }, message: { role: 'user', content: text }, ...more });
// One that a program sent (`claude -p`: a hook, a schedule, an SDK caller; Flaude's own tiles are written down the same way).
const sent = (ms, text, more = {}) => user(ms, text, { entrypoint: 'sdk-cli', promptSource: 'sdk', turnOrigin: 'sdk', origin: undefined, rowSource: 'local', ...more });
const reply = (ms, tools = []) => JSON.stringify({ type: 'assistant', timestamp: iso(ms), message: { content: [{ type: 'text', text: '好' }].concat(tools.map((name) => ({ type: 'tool_use', name }))) } });
const toolResult = (ms) => JSON.stringify({ type: 'user', timestamp: iso(ms), message: { content: [{ type: 'tool_result', content: 'ok' }] } });

test('a transcript is read as turns: from a sentence the person typed to the last reply to it', () => {
  const lines = [
    JSON.stringify({ type: 'ai-title', aiTitle: '修部署' }),
    user(at(9, 0), '部署一直失敗\n第二行不算'),
    reply(at(9, 1), ['Bash']),
    toolResult(at(9, 1)),
    reply(at(9, 4), ['Edit', 'Read']),
    user(at(9, 5), '<system-reminder>不是他打的</system-reminder>'),
    user(at(9, 6), 'x', { isMeta: true }),
    user(at(9, 7), 'y', { isSidechain: true }),
    user(at(9, 7), 'This session is being continued from a previous conversation', { isCompactSummary: true }),
    user(at(9, 7), '<bash-input>ls</bash-input>'),
    reply(at(9, 8)),
    user(at(9, 30), [{ type: 'text', text: '再確認一次' }]),
    'not json at all',
    reply(at(9, 31)),
    user(at(10, 0), '掛著沒人理'),
    reply(at(13, 30)),
  ];
  const { turns, title } = turnsOf(lines);
  assert.equal(title, '修部署');
  assert.deepEqual(turns.map((turn) => [turn.start, turn.end, turn.prompt, turn.tools, turn.edits]), [
    [at(9, 0), at(9, 8), '部署一直失敗', 3, 1],
    [at(9, 30), at(9, 31), '再確認一次', 0, 0],
    [at(10, 0), at(12, 0), '掛著沒人理', 0, 0],
  ]);
  assert.equal(turns[0].cwd, 'C:\\code\\webshop');
  // What Flaude put in front of a sentence (another model's views, a quote) is not what the person asked.
  const md = require('../public/md.js');
  const carried = turnsOf([user(at(9, 0), md.buildCarried([{ name: 'codex', text: '看法' }], '照它說的改')), user(at(9, 5), md.buildQuoted('被引用的', '這句是什麼意思', ''))]).turns;
  assert.deepEqual(carried.map((turn) => turn.prompt), ['照它說的改', '這句是什麼意思']);
});

test('time present merges every turn and bridges short gaps; AI time adds the turns up, side by side or not', () => {
  const turn = (start, end, project = 'webshop') => ({ id: `s:${start}`, start, end, project, prompt: 'p' });
  // Two conversations at once, then one four minutes later (bridged), then one after a long break.
  const turns = [turn(at(9, 0), at(9, 20)), turn(at(9, 5), at(9, 30), 'reports'), turn(at(9, 34), at(9, 40)), turn(at(11, 0), at(11, 10))];
  const made = figures(turns);
  assert.deepEqual(made.spans, [[at(9, 0), at(9, 40)], [at(11, 0), at(11, 10)]]);
  assert.equal(made.presentMs, 50 * MIN);
  assert.equal(made.aiMs, (20 + 25 + 6 + 10) * MIN, 'parallel turns each count');
  assert.equal(made.turns, 4);
  assert.deepEqual(made.projects, [{ name: 'webshop', ms: 36 * MIN, turns: 3 }, { name: 'reports', ms: 25 * MIN, turns: 1 }]);
  // A gap of more than five minutes is a break.
  assert.equal(figures([turn(at(9, 0), at(9, 10)), turn(at(9, 16), at(9, 20))]).presentMs, 14 * MIN);
  assert.deepEqual(figures([]), { spans: [], presentMs: 0, aiMs: 0, turns: 0, projects: [] });
});

function setup() {
  const root = tempDir('flaude-worklog-');
  const projectsDir = path.join(root, 'projects');
  const dataDir = path.join(root, 'data');
  fs.mkdirSync(path.join(projectsDir, 'C--code-webshop'), { recursive: true });
  let now = at(12, 0);
  const calls = [];
  const seen = [];
  const git = async (cwd, args) => {
    calls.push([cwd, args[0]]);
    seen.push(args);
    if (args[0] === 'rev-parse') return cwd.includes('webshop-fix') ? 'C:/code/webshop-fix\nC:/code/webshop/.git\n' : cwd.includes('webshop') ? 'C:/code/webshop\nC:/code/webshop/.git\n' : null;
    if (args[0] === 'config') return 'me@example.com\n';
    if (args[0] === 'log') return [`${'a'.repeat(40)}\t${Math.floor(at(9, 10) / 1000)}\tfix: deploy`, `${'b'.repeat(40)}\t${Math.floor(at(10, 0, '2026-03-09') / 1000)}\tyesterday's`].join('\n');
    return null;
  };
  const own = [];
  const make = () => createWorklog({ projectsDir, dataDir, now: () => now, git, homeDir: 'C:\\Users\\me', chatDir: 'C:\\Users\\me\\.flaude\\chat', owns: (sessionId) => own.includes(sessionId) });
  const file = (name) => path.join(projectsDir, 'C--code-webshop', `${name}.jsonl`);
  const write = (name, lines, mtime) => { fs.writeFileSync(file(name), `${lines.join('\n')}\n`); if (mtime) fs.utimesSync(file(name), mtime / 1000, mtime / 1000); };
  return { make, file, write, calls, args: seen, dataDir, own, setNow: (ms) => { now = ms; } };
}

test('worklog: a scan reads every transcript on the machine into days; a turn belongs to the day it began', async () => {
  const t = setup();
  t.write('11111111-aaaa', [user(at(9, 0), '部署一直失敗'), reply(at(9, 20))]);
  t.write('22222222-bbbb', [user(at(23, 50, '2026-03-09'), '半夜那一輪'), reply(at(0, 30)), user(at(9, 5), '另一場', { cwd: 'C:\\code\\webshop-fix' }), reply(at(9, 30))]);
  const log = t.make();
  assert.equal(log.summary().ready, false, 'nothing is known before the first scan, and nothing waits for it');
  await log.scan();
  const today = log.day(D);
  assert.deepEqual(today.turns.map((turn) => [turn.prompt, turn.project, turn.session]), [['部署一直失敗', 'webshop', '11111111'], ['另一場', 'webshop', '22222222']], 'a worktree counts as its repository');
  assert.equal(today.presentMs, 30 * MIN);
  assert.equal(today.aiMs, 45 * MIN);
  const before = log.day('2026-03-09');
  assert.equal(before.turns.length, 1);
  assert.equal(before.presentMs, 40 * MIN, 'the whole turn is the day it began');
  assert.deepEqual(log.dates(), ['2026-03-09', D]);
  assert.deepEqual(log.spans(D), [[at(9, 0), at(9, 30)]]);
  assert.equal(log.spans('2026-01-01'), null);

  const sum = log.summary();
  assert.equal(sum.ready, true);
  assert.deepEqual([sum.today.date, sum.today.presentMs, sum.today.aiMs, sum.today.turns], [D, 30 * MIN, 45 * MIN, 2]);
  assert.equal(sum.week.length, 7);
  assert.deepEqual(sum.week.slice(-2).map((one) => [one.date, one.presentMs]), [['2026-03-09', 40 * MIN], [D, 30 * MIN]]);
  assert.equal(sum.week[0].presentMs, 0);
});

test('worklog: a day stays recorded after its transcript is gone, and what is appended is read without reading the rest again', async () => {
  const t = setup();
  t.write('11111111-aaaa', [user(at(9, 0), '第一輪'), reply(at(9, 10)), user(at(9, 20), '第二輪'), reply(at(9, 21))]);
  const first = t.make();
  await first.scan();
  assert.equal(first.stats().bytes > 0, true);
  const read = first.stats().bytes;
  await first.scan();
  assert.equal(first.stats().bytes, read, 'a file that has not changed is not read again');

  // The open turn goes on, and a new one begins: only the end of the file is read.
  fs.appendFileSync(t.file('11111111-aaaa'), `${[reply(at(9, 25)), user(at(9, 40), '第三輪'), reply(at(9, 45))].join('\n')}\n`);
  await first.scan();
  assert.ok(first.stats().bytes - read < fs.statSync(t.file('11111111-aaaa')).size, 'only from the last turn on, not the whole file');
  assert.deepEqual(first.day(D).turns.map((turn) => [turn.prompt, turn.end]), [['第一輪', at(9, 10)], ['第二輪', at(9, 25)], ['第三輪', at(9, 45)]]);

  // Claude Code prunes old transcripts: the day is still there, for this server and the next.
  fs.unlinkSync(t.file('11111111-aaaa'));
  await first.scan();
  assert.equal(first.day(D).turns.length, 3);
  const second = t.make();
  await second.scan();
  assert.equal(second.day(D).turns.length, 3);
  assert.equal(second.day(D).presentMs, 20 * MIN);
  assert.equal(second.summary().today.commits, 1, 'the commits are counted after a scan that found nothing new, too');
});

test('worklog: the first scan goes back only so far, newest first; commits are counted for the projects worked in', async () => {
  const t = setup();
  const old = at(9, 0) - (FIRST_SCAN_DAYS + 3) * 24 * 60 * MIN;
  t.write('99999999-old', [user(old, '很久以前'), reply(old + MIN)], old + MIN);
  // A conversation still going on that began long ago: its old turns are part of days this record cannot know whole.
  t.write('11111111-aaaa', [user(old, '同一場的舊回合'), reply(old + MIN), user(at(9, 0), '今天'), reply(at(9, 20))]);
  const log = t.make();
  await log.scan();
  assert.deepEqual(log.dates(), [D], 'no half-known days from before');
  // After the first time, a transcript that turns up is read whole.
  t.write('33333333-cccc', [user(at(8, 0, '2026-03-08'), '後來才出現的'), reply(at(8, 5, '2026-03-08'))]);
  await log.scan();
  assert.deepEqual(log.dates(), ['2026-03-08', D]);
  const commits = await log.commits(D);
  assert.deepEqual(commits, [{ hash: 'aaaaaaaaaa', at: at(9, 10), subject: 'fix: deploy', project: 'webshop' }]);
  const logs = t.calls.filter((call) => call[1] === 'log').length;
  await log.commits(D);
  assert.equal(t.calls.filter((call) => call[1] === 'log').length, logs, 'asked of git once, then kept for a while');
  assert.equal((await log.record(D)).commits.length, 1);
  const record = await log.record(D);
  assert.deepEqual(record.projects.map((one) => [one.name, one.turns.length]), [['webshop', 1]]);
  assert.deepEqual(Object.keys(record.projects[0].turns[0]).sort(), ['end', 'prompt', 'session', 'start', 'title']);
  assert.equal((await log.record('2026-01-01')), null);
  assert.equal(Day.isDate(record.date), true);
});

test('app: the time record is asked for read-only; without transcripts to read there is none', async () => {
  const http = require('http');
  const { create } = require('../app');
  const t = setup();
  // One moment for both rows: Date.now() read twice can tick between them, and the ten minutes become 600001 ms.
  // Just after midnight the two rows would fall into yesterday: then they are placed half an hour into today.
  const startOfDay = new Date().setHours(0, 0, 0, 0);
  const moment = Math.max(Date.now(), startOfDay + 30 * MIN);
  t.write('11111111-aaaa', [user(moment - 20 * MIN, '今天的一輪'), reply(moment - 10 * MIN)]);
  const boot = async (extra) => {
    const app = create({ dataDir: tempDir('flaude-time-'), checkClaude: async () => 'ok', spawnClaude: () => ({ send() {}, interrupt() {}, close() {} }),
      detectModels: async () => ({ names: [], ask: async () => '' }), sessions: { list: async () => [], load: async () => null }, scout: async () => '', ...extra });
    await app.ready;
    const server = http.createServer(app.handler);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const get = async (url) => { const res = await fetch(`http://127.0.0.1:${server.address().port}${url}`); return { status: res.status, body: await res.json() }; };
    return { get, stop: () => { app.close(); server.close(); } };
  };
  const none = await boot({});
  try { assert.equal((await none.get('/api/time')).status, 404); } finally { none.stop(); }
  const log = createWorklog({ projectsDir: path.dirname(path.dirname(t.file('x'))), dataDir: t.dataDir, git: async () => null });
  await log.scan();
  const some = await boot({ worklog: log });
  try {
    const card = (await some.get('/api/time')).body;
    assert.equal(card.ready, true);
    assert.equal(card.today.presentMs, 10 * MIN);
    assert.deepEqual(card.counts, { done: 0, total: 0 });
    assert.equal(card.week.length, 7);
    const today = card.today.date;
    assert.deepEqual((await some.get('/api/time/days')).body.days.map((one) => one.date), [today]);
    const opened = (await some.get(`/api/time/day?date=${today}`)).body.record;
    assert.equal(opened.projects[0].turns[0].prompt, '今天的一輪');
    assert.equal((await some.get('/api/time/day?date=nope')).status, 400);
    assert.equal((await some.get('/api/time/day?date=2020-01-01')).body.record, null);
    // The day's hours are the record's.
    assert.equal((await some.get('/api/day')).body.ms, 10 * MIN);
  } finally { some.stop(); }
});

test('worklog: a folder git could not place is asked about again by the next server, not remembered as no project', async () => {
  const t = setup();
  t.write('11111111-aaaa', [user(at(9, 0), '在別處', { cwd: 'C:\\code\\elsewhere' }), reply(at(9, 20))]);
  await t.make().scan();
  const kept = JSON.parse(fs.readFileSync(path.join(t.dataDir, 'worklog', 'index.json'), 'utf8'));
  assert.deepEqual(Object.keys(kept.places), []);
  t.write('22222222-bbbb', [user(at(10, 0), '在專案裡'), reply(at(10, 20))]);
  await t.make().scan();
  assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(path.join(t.dataDir, 'worklog', 'index.json'), 'utf8')).places), ['C:\\code\\webshop']);
  // A scan that finds nothing new writes nothing.
  const log = t.make();
  await log.scan();
  const before = fs.statSync(path.join(t.dataDir, 'worklog', 'index.json')).mtimeMs;
  fs.utimesSync(path.join(t.dataDir, 'worklog', 'index.json'), 1000, 1000);
  await log.scan();
  assert.equal(fs.statSync(path.join(t.dataDir, 'worklog', 'index.json')).mtimeMs, 1000000, `was ${before}`);
});

test('who began a turn: a person at a terminal, or a program; rows without the newer marks are told by how the session was started', () => {
  const { turns } = turnsOf([
    user(at(9, 0), '我打的'), reply(at(9, 5)),
    sent(at(9, 10), '排程送的'), reply(at(9, 12)),
    user(at(9, 20), '從手機遙控打的', { entrypoint: 'remote-control', promptSource: 'sdk' }), reply(at(9, 21)),
    user(at(9, 30), '另一個 Claude 傳來的', { promptSource: undefined, turnOrigin: undefined, origin: undefined, rowSource: 'recorded' }), reply(at(9, 31)),
    user(at(9, 40), '舊版寫的', { promptSource: undefined, turnOrigin: undefined, origin: undefined }), reply(at(9, 41)),
    user(at(9, 50), '舊版的程式送的', { entrypoint: 'sdk-cli', promptSource: undefined, turnOrigin: undefined, origin: undefined }), reply(at(9, 51)),
  ]);
  assert.deepEqual(turns.map((turn) => turn.human), [true, false, true, false, true, false]);
});

test('worklog: the figures are the person\'s own; what ran with nobody there is counted apart', async () => {
  const t = setup();
  // A terminal conversation, a Flaude tile (sent by a program, but the person typed it there), and a scheduled run.
  t.write('11111111-aaaa', [user(at(9, 0), '終端機裡打的'), reply(at(9, 20))]);
  t.write('22222222-bbbb', [sent(at(9, 30), '在 Flaude 的格子裡打的'), reply(at(9, 50))]);
  t.write('33333333-cccc', [sent(at(3, 0), '半夜排程跑的'), reply(at(4, 0)), sent(at(9, 40), 'hook 叫的'), reply(at(9, 45))]);
  t.own.push('22222222-bbbb');
  const log = t.make();
  await log.scan();
  const day = log.day(D);
  assert.deepEqual(day.turns.map((turn) => [turn.prompt, turn.by]), [['半夜排程跑的', 'auto'], ['終端機裡打的', 'you'], ['在 Flaude 的格子裡打的', 'you'], ['hook 叫的', 'auto']]);
  assert.equal(day.presentMs, 40 * MIN, 'nobody sat there from three to four');
  assert.equal(day.aiMs, 40 * MIN);
  assert.deepEqual(log.spans(D), [[at(9, 0), at(9, 20)], [at(9, 30), at(9, 50)]]);
  const sum = log.summary();
  assert.deepEqual([sum.today.presentMs, sum.today.aiMs, sum.today.turns], [40 * MIN, 40 * MIN, 2]);
  assert.deepEqual(sum.today.unattended, { aiMs: 65 * MIN, turns: 2 });
  assert.deepEqual(sum.today.projects.map((one) => [one.name, one.turns]), [['webshop', 2]]);
  assert.deepEqual(sum.week[6], { date: D, presentMs: 40 * MIN, aiMs: 40 * MIN, turns: 2 });
  const record = await log.record(D);
  assert.deepEqual(record.projects[0].turns.map((turn) => turn.prompt), ['終端機裡打的', '在 Flaude 的格子裡打的']);
  assert.deepEqual(record.unattended, { aiMs: 65 * MIN, turns: 2 });
  // A day with unattended runs only is still a recorded day, with nothing of the person's in it.
  t.write('44444444-dddd', [sent(at(3, 0, '2026-03-09'), '昨天半夜'), reply(at(3, 30, '2026-03-09'))]);
  await log.scan();
  assert.equal(log.spans('2026-03-09'), null);
  assert.deepEqual([log.day('2026-03-09').presentMs, (await log.record('2026-03-09')).unattended.turns], [0, 1]);
});

test('worklog: a record made before turns were told apart is read again, and what cannot be read again counts as before', async () => {
  const t = setup();
  t.write('11111111-aaaa', [sent(at(9, 0), '排程送的'), reply(at(9, 20))]);
  fs.mkdirSync(path.join(t.dataDir, 'worklog'), { recursive: true });
  const stat = fs.statSync(t.file('11111111-aaaa'));
  // What the first version left: the file marked as read, its turn kept without saying who began it, and a day whose transcript is gone.
  fs.writeFileSync(path.join(t.dataDir, 'worklog', 'index.json'), JSON.stringify({ files: { [t.file('11111111-aaaa')]: { size: stat.size, mtimeMs: Math.floor(stat.mtimeMs), offset: 0, title: '' } }, places: {} }));
  fs.writeFileSync(path.join(t.dataDir, 'worklog', `${D}.json`), JSON.stringify({ date: D, turns: [{ id: `11111111-aaaa:${at(9, 0)}`, session: '11111111', project: 'webshop', root: '', start: at(9, 0), end: at(9, 20), prompt: '排程送的' }] }));
  fs.writeFileSync(path.join(t.dataDir, 'worklog', '2026-03-01.json'), JSON.stringify({ date: '2026-03-01', turns: [{ id: 'gone:1', session: 'gone', project: 'webshop', root: '', start: at(9, 0, '2026-03-01'), end: at(9, 30, '2026-03-01'), prompt: '以前的' }] }));
  const log = t.make();
  await log.scan();
  assert.deepEqual(log.day(D).turns.map((turn) => turn.by), ['auto']);
  assert.equal(log.day(D).presentMs, 0);
  assert.equal(log.day('2026-03-01').presentMs, 30 * MIN);
});

test('worklog: a transcript that could not be read is read again next time, not taken as read', async () => {
  const t = setup();
  t.write('11111111-aaaa', [user(at(9, 0), '讀不到的那次'), reply(at(9, 10))]);
  const log = t.make();
  const open = fs.createReadStream;
  fs.createReadStream = (...args) => { const stream = open(...args); process.nextTick(() => stream.destroy(Object.assign(new Error('busy'), { code: 'EACCES' }))); return stream; };
  try { await log.scan(); } finally { fs.createReadStream = open; }
  assert.equal(log.day(D).turns.length, 0);
  await log.scan();
  assert.deepEqual(log.day(D).turns.map((turn) => turn.prompt), ['讀不到的那次']);
});

test('worklog: a day that could not be written down is written the next time, and is there for the next server', async () => {
  const t = setup();
  t.write('11111111-aaaa', [user(at(9, 0), '寫不下去的那天'), reply(at(9, 10))]);
  const log = t.make();
  const put = fs.writeFileSync;
  fs.writeFileSync = (file, ...rest) => { if (String(file).includes(D)) throw Object.assign(new Error('full'), { code: 'ENOSPC' }); return put(file, ...rest); };
  try { await log.scan(); } finally { fs.writeFileSync = put; }
  assert.equal(log.day(D).turns.length, 1, 'still known to this server');
  t.write('22222222-bbbb', [user(at(8, 0, '2026-03-09'), '另一天'), reply(at(8, 5, '2026-03-09'))]);
  await log.scan();
  const next = t.make();
  await next.scan();
  assert.deepEqual(next.day(D).turns.map((turn) => turn.prompt), ['寫不下去的那天']);
});

test('worklog: a commit made on one day and moved by a rebase on a later one still counts for the day it was made', async () => {
  const t = setup();
  t.write('11111111-aaaa', [user(at(9, 0), '今天'), reply(at(9, 20))]);
  const log = t.make();
  await log.scan();
  await log.commits(D);
  const asked = t.args.filter((args) => args[0] === 'log').pop();
  assert.ok(asked.some((arg) => arg.startsWith('--since=')));
  assert.equal(asked.some((arg) => arg.startsWith('--until=')), false, 'git filters by the committer date: an end would hide a commit rebased later');
});
