const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { summarize, lastExchange, transcriptItems, typedText, createSessions } = require('../lib/sessions');
const { codexArgs, agyArgs, findCodex, lastError } = require('../lib/models');
const { readAuthStatus } = require('../lib/claude');
const { createOthers } = require('../lib/others');
const { checkSessionId, checkCwd } = require('../lib/http');
const { tempDir } = require('./fixtures/tmp');

const tick = () => new Promise((resolve) => setImmediate(resolve));
const user = (content, extra = {}) => ({ type: 'user', cwd: 'C:\\proj', message: { role: 'user', content }, ...extra });
const say = (id, content, tokens) => ({ type: 'assistant', cwd: 'C:\\proj',
  message: { id, content, usage: tokens ? { input_tokens: 5, cache_read_input_tokens: tokens } : undefined } });

// Shapes taken from a real transcript (claude 2.1.346).
const ROWS = [
  user('<local-command-caveat>not typed</local-command-caveat>', { isMeta: true }),
  user('<command-name>/model</command-name>'),
  user('幫我看一下部署為什麼失敗\n第二行'),
  say('m1', [{ type: 'thinking', thinking: '' }], 60000),
  say('m1', [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'pm2 logs', description: 'Read the logs' } }], 60000),
  user([{ type: 'tool_result', tool_use_id: 't1', content: 'EADDRINUSE', is_error: true }]),
  say('m2', [{ type: 'text', text: '**port 被佔了**。' }], 61000),
  user([{ type: 'text', text: '<system-reminder>hook</system-reminder>' }, { type: 'text', text: '那怎麼辦' }]),
  { ...say('m9', [{ type: 'text', text: 'subagent talk' }], 999999), isSidechain: true },
  say('m3', [{ type: 'text', text: '換一個 port。' }], 62000),
  user('（這一句是 Flaude 自動送的，不是使用者說的。）請寫一根接力棒'),
];

test('sessions: only what a person typed counts as typed', () => {
  assert.equal(typedText(ROWS[0]), '');
  assert.equal(typedText(ROWS[1]), '');
  assert.equal(typedText(ROWS[2]), '幫我看一下部署為什麼失敗\n第二行');
  assert.equal(typedText(ROWS[5]), '');
  assert.equal(typedText(ROWS[7]), '那怎麼辦');
  assert.equal(typedText(ROWS[10]), '');
});

// A session that other sessions write to (shapes from a teammate's transcript, claude 2.1.x): none of these was typed by a person.
const PEER = 'Another Claude session sent a message: <teammate-message teammate_id="lead">{"type":"idle_notification"}</teammate-message>';
const DELIVERED = [
  user(PEER),
  user('把清單改成收件匣'),
  say('p1', [{ type: 'text', text: '好，開始做。' }], 1000),
  user(PEER, { isMeta: true, turnOrigin: 'peer', promptSource: 'system' }),
  user('<task-notification>\n<task-id>b1</task-id></task-notification>', { turnOrigin: 'task_notification', promptSource: 'system' }),
  user('背景工作跑完了，結果如下', { turnOrigin: 'task_notification', promptSource: 'system' }),
  user('This session is being continued from a previous conversation that ran out of context.', { isCompactSummary: true, isVisibleInTranscriptOnly: true }),
  user('Stop hook feedback:\n- 還沒跑測試'),
  user('  \n<system-reminder>not typed</system-reminder>'),
  user(PEER),
  say('p2', [{ type: 'text', text: '收到，繼續。' }], 2000),
];

test('sessions: a turn delivered by a machine is not what the person asked: not the question, not the preview, not the title', () => {
  DELIVERED.forEach((row, i) => { if (row.type === 'user') assert.equal(typedText(row), i === 1 ? '把清單改成收件匣' : '', `row ${i}`); });
  assert.equal(summarize(DELIVERED).title, '把清單改成收件匣');
  assert.deepEqual(lastExchange(DELIVERED), { said: '把清單改成收件匣', reply: '好，開始做。' });
  assert.deepEqual(transcriptItems(DELIVERED).map((it) => [it.kind, it.text]),
    [['user', '把清單改成收件匣'], ['text', '好，開始做。'], ['text', '收到，繼續。']]);
  // Nothing typed is in the file (it was cut off, or never held it): Claude Code's own note of the last prompt stands in.
  const noted = { type: 'last-prompt', lastPrompt: '修一下亂碼' };
  const only = [user(PEER), say('p3', [{ type: 'text', text: '在看了。' }], 500), noted];
  assert.equal(summarize(only).title, '修一下亂碼');
  assert.deepEqual(lastExchange(only), { said: '修一下亂碼', reply: '在看了。' });
  // A person may well type about hooks: only the harness's own hook names mark a turn as its.
  assert.equal(typedText(user('React hook error: Invalid hook call')), 'React hook error: Invalid hook call');
  assert.equal(typedText(user('PreToolUse:Bash hook error: blocked')), '');
  assert.equal(typedText(user('SessionStart hook additional context: x')), '');
  // That note is held to the same rule, and what was really typed comes before it.
  assert.equal(summarize([user(PEER), { type: 'last-prompt', lastPrompt: PEER }]).title, '');
  assert.equal(summarize(DELIVERED.concat(noted)).title, '把清單改成收件匣');
  assert.equal(lastExchange(DELIVERED.concat(noted)).said, '把清單改成收件匣');
});

test('sessions: summary — title is the first thing typed, turns and baggage as the status line counts them', () => {
  assert.deepEqual(summarize(ROWS), { title: '幫我看一下部署為什麼失敗', given: '', cwd: 'C:\\proj', turns: 3, baggage: 62005, level: 'ok' });
  assert.deepEqual(summarize([]), { title: '', given: '', cwd: '', turns: 0, baggage: 0, level: 'ok' });
});

test('sessions: a sentence typed while Claude was at work (a queued command) is shown where it was said', () => {
  const queued = { type: 'attachment', attachment: { type: 'queued_command', commandMode: 'prompt', prompt: '手機上傳的那句' } };
  const items = transcriptItems(ROWS.slice(0, 4).concat(queued, ROWS.slice(4)));
  assert.deepEqual(items.filter((it) => it.kind === 'user').map((it) => it.text).slice(0, 2), ['幫我看一下部署為什麼失敗\n第二行', '手機上傳的那句']);
  const pasted = { type: 'attachment', attachment: { ...queued.attachment, prompt: '<pasted_content id="x1">\n貼上的字\n</pasted_content id="x1">' } };
  assert.equal(transcriptItems([pasted])[0].text, '貼上的字');
  assert.equal(transcriptItems([{ ...queued, isSidechain: true }]).length, 0);
});

test('sessions: a name given in Claude Code (/rename) is read, the latest one; none given leaves it empty', () => {
  const renamed = ROWS.concat([{ type: 'custom-title', customTitle: '圖片轉電腦桌布' }, { type: 'custom-title', customTitle: 'Flaude-msi-優化' }]);
  assert.equal(summarize(renamed).given, 'Flaude-msi-優化');
  assert.equal(summarize(ROWS.concat([{ type: 'custom-title', customTitle: '   ' }])).given, '');
});

test('sessions: a transcript becomes the items of the page, tool results attached, subagents and relay sentences left out', () => {
  const items = transcriptItems(ROWS);
  assert.deepEqual(items.map((it) => it.kind), ['user', 'tool', 'text', 'user', 'text']);
  assert.deepEqual([items[1].name, items[1].summary, items[1].result, items[1].isError], ['Bash', 'Read the logs', 'EADDRINUSE', true]);
  assert.deepEqual([items[2].text, items[2].first], ['**port 被佔了**。', true]);
  assert.equal(items[4].first, true);
  assert.equal(new Set(items.map((it) => it.id)).size, items.length);
});

test('sessions: list reads the projects folder, newest first, and load returns one by id', async () => {
  const dir = tempDir('flaude-sess-');
  const id1 = '11111111-1111-4111-8111-111111111111';
  const id2 = '22222222-2222-4222-8222-222222222222';
  fs.mkdirSync(path.join(dir, 'C--proj'));
  const write = (id, rows, when) => {
    const file = path.join(dir, 'C--proj', `${id}.jsonl`);
    fs.writeFileSync(file, `{"type":"mode","mode":"normal"}\n${rows.map((r) => JSON.stringify(r)).join('\n')}\n{"broken`);
    fs.utimesSync(file, when, when);
  };
  write(id1, ROWS, new Date('2026-12-01T00:00:00Z'));
  write(id2, [user('比較新的對話'), say('x1', [{ type: 'text', text: '好' }], 300000)], new Date('2026-12-02T00:00:00Z'));
  fs.writeFileSync(path.join(dir, 'C--proj', 'notes.jsonl'), 'not a session');
  const sessions = createSessions({ dir });
  const list = await sessions.list();
  assert.deepEqual(list.map((s) => [s.id, s.title, s.turns, s.level]), [[id2, '比較新的對話', 1, 'yellow'], [id1, '幫我看一下部署為什麼失敗', 3, 'ok']]);
  assert.deepEqual((await sessions.list()).map((s) => s.id), [id2, id1], 'the cached second read gives the same list');
  const loaded = await sessions.load(id1);
  assert.deepEqual([loaded.cwd, loaded.turns, loaded.baggage, loaded.items.length], ['C:\\proj', 3, 62005, 5]);
  assert.equal(await sessions.load('33333333-3333-4333-8333-333333333333'), null);
  assert.equal(await sessions.load('..\\..\\secret'), null);
  // A session that is running is listed however old its record is, and before anything was typed into it.
  const id3 = '44444444-4444-4444-8444-444444444444';
  write(id3, [{ type: 'assistant', cwd: 'C:\\proj', message: { id: 'q1', role: 'assistant', content: [{ type: 'text', text: '在' }], usage: { input_tokens: 10 } } }], new Date('2026-11-01T00:00:00Z'));
  const few = createSessions({ dir, limit: 1 });
  assert.deepEqual((await few.list()).map((s) => s.id), [id2]);
  assert.deepEqual((await few.list({ keep: [id3, id1] })).map((s) => s.id), [id2, id1, id3]);
  // One that only other sessions wrote to is named by Claude Code's note of the last prompt, wherever "type" stands in that line.
  const id4 = '55555555-5555-4555-8555-555555555555';
  write(id4, [user(PEER), say('q2', [{ type: 'text', text: '在看了。' }], 500), { sessionId: id4, type: 'last-prompt', lastPrompt: '修一下亂碼' }], new Date('2026-12-03T00:00:00Z'));
  assert.deepEqual((await sessions.list()).map((s) => [s.title, s.said, s.reply])[0], ['修一下亂碼', '修一下亂碼', '在看了。']);
  fs.rmSync(dir, { recursive: true });
});

test('models: both callers are read-only by construction', () => {
  const codex = codexArgs('C:\\proj', 'out.txt');
  assert.deepEqual(codex.slice(0, 3), ['exec', '-s', 'read-only']);
  assert.ok(codex.includes('approval_policy="never"'));
  assert.equal(codex[codex.length - 1], '-');
  const agy = agyArgs('x'.repeat(50000), 90000);
  assert.deepEqual(agy.slice(2, 6), ['--mode', 'plan', '--print-timeout', '90s']);
  assert.deepEqual(JSON.parse(agy[agy.indexOf('--settings') + 1]), { permissions: { allow: ['read_file'] } });
  assert.ok(agy[1].length < 32000, 'the prompt must fit on a Windows command line');
  [codex, agy].forEach((args) => ['--dangerously-skip-permissions', '--yolo', 'danger-full-access'].forEach((flag) => assert.equal(args.includes(flag), false)));
});

test('models: the reason a CLI gave for not answering is its last error line', () => {
  assert.equal(lastError('workdir: C:\\x\nERROR: first\nuser\nhi\nERROR: You’ve hit your usage limit. Try again at 1:06 PM.\n'), 'You’ve hit your usage limit. Try again at 1:06 PM.');
  assert.equal(lastError('all good'), '');
  assert.equal(lastError(undefined), '');
});

test('models: codex that is not installed is simply absent', () => {
  assert.equal(findCodex({ PATH: os.tmpdir() }), null);
});

test('others: with no other model installed nothing is asked and there are no columns', async () => {
  const events = [];
  const others = createOthers({ emit: (type, data) => events.push(data) });
  others.setModels({ names: [], ask: async () => 'never' });
  others.ask({ forId: 'i1', sentence: 'q', recent: [], baton: '', cwd: '.' });
  await tick();
  assert.deepEqual([others.names(), others.snapshot(), events], [[], {}, []]);
});

test('others: a model that returns nothing shows 沒有回答; clear() empties the columns', async () => {
  const others = createOthers({ emit: () => {} });
  others.setModels({ names: ['agy'], ask: async () => '' });
  others.ask({ forId: 'i1', sentence: 'q', recent: [], baton: '', cwd: '.' });
  for (let i = 0; i < 6; i += 1) await tick();
  assert.deepEqual([others.snapshot().agy.status, others.snapshot().agy.text], ['none', '沒有回答']);
  others.setModels({ names: ['agy'], ask: async () => { throw new Error('You’ve hit your usage limit.'); } });
  others.ask({ forId: 'i2', sentence: 'q', recent: [], baton: '', cwd: '.' });
  for (let i = 0; i < 6; i += 1) await tick();
  assert.deepEqual([others.snapshot().agy.status, others.snapshot().agy.why], ['none', 'You’ve hit your usage limit.'], 'the CLI\'s own reason is kept');
  others.clear();
  assert.deepEqual([others.snapshot().agy.status, others.snapshot().agy.text], ['idle', '']);
});

test('setup: `claude auth status` output → ok / login; anything unreadable does not block', () => {
  assert.equal(readAuthStatus('{"loggedIn":true,"authMethod":"claude.ai"}'), 'ok');
  assert.equal(readAuthStatus('{"loggedIn":false}'), 'login');
  assert.equal(readAuthStatus('unknown command'), 'ok');
  assert.equal(readAuthStatus(''), 'ok');
});

test('http: session ids must be uuids; ~ means the home folder', () => {
  assert.equal(checkSessionId({ id: '11111111-1111-4111-8111-111111111111' }).ok, true);
  assert.equal(checkSessionId({ id: '../x' }).ok, false);
  assert.equal(checkSessionId({}).ok, false);
  assert.deepEqual(checkCwd({ cwd: '~' }), { ok: true, value: os.homedir() });
});

test('agy is started with its own background updater off: that updater opens a console window of its own on Windows', () => {
  const { agyEnv } = require('../lib/models');
  const env = agyEnv({ PATH: 'x', HOME: 'y' });
  assert.equal(env.AGY_CLI_DISABLE_AUTO_UPDATE, 'true');
  assert.equal(env.PATH, 'x', 'everything else is as it was');
  const mine = { PATH: 'x' };
  agyEnv(mine);
  assert.deepEqual(mine, { PATH: 'x' }, 'the caller\'s environment is not changed');
});
