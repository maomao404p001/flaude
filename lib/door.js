/**
 * The door: a small local API for other programs on this machine (a chat bot, a script, a widget). It
 * is the same Flaude the page drives, reached without a page. docs/door.md is its description.
 *
 * Every request must come from this machine and carry the token from the data folder. A program that
 * holds it can do what the person at the page can: read conversations, say things, answer what claude
 * asks. Nothing here loosens what a conversation is allowed to do; a permission is still asked.
 */
const Day = require('../public/day.js');
const { plain } = require('../public/preview.js');
const { clip } = require('./rows');
const { sendJson, readJson, checkTarget, checkSend, checkJobAct, isConvId } = require('./http');
const { checkImages } = require('./images');
const { checkAnswer } = require('./workroutes');
const { holdsToken } = require('./doortoken');
const { doorEvents, askOf, answerOf, sentenceOf, jobOf } = require('./doorevents');

const VERSION = 1;
const ROOT = `/door/v${VERSION}/`;
const ROWS_MAX = 40;
const LEAD_MAX = 200;
const MAX_FILES = 5;
const FILE_CHARS = 200000;
const FILE_NAME = /^[^\\/:*?"<>|\u0000-\u001f]{1,120}$/;
const BIG_BODY = 60 * 1024 * 1024;
const BIG = ['say', 'start'];

const lead = (text) => clip(plain(String(text || '').trim().split(/\n\s*\n/)[0] || ''), LEAD_MAX);
const baseName = (dir) => String(dir || '').replace(/[\\/]+$/, '').split(/[\\/]/).pop() || '';
const stateOf = (row) => (row.asking > 0 ? 'asking' : row.mode !== 'idle' ? 'busy' : row.unreadAt > 0 ? 'unread' : 'idle');
const rowOf = (row) => ({ id: row.id, name: row.name, kind: row.chat ? 'chat' : 'work', project: row.chat ? '' : baseName(row.cwd), state: stateOf(row),
  lead: lead(row.answer === undefined ? row.reply : row.answer), at: row.at || 0 });

/** Text files sent with a sentence go into it, each under its name, fenced so its own fences stay text. */
function withFiles(text, files) {
  return files.reduce((all, file) => {
    const longest = Math.max(2, ...(file.text.match(/`+/g) || []).map((run) => run.length));
    const fence = '`'.repeat(longest + 1);
    return `${all}\n\n（附上的檔案 ${file.name}）\n${fence}\n${file.text.replace(/\s+$/, '')}\n${fence}`;
  }, text);
}

/** @returns {{ok:true, value:Array<{name:string, text:string}>}|{ok:false, error:string}} */
function checkFiles(list) {
  if (list === undefined || list === null) return { ok: true, value: [] };
  if (!Array.isArray(list) || list.length > MAX_FILES) return { ok: false, error: `一句最多附 ${MAX_FILES} 個檔案` };
  if (list.some((file) => !file || typeof file.name !== 'string' || !FILE_NAME.test(file.name) || file.name.startsWith('.'))) return { ok: false, error: '檔名不對' };
  if (list.some((file) => typeof file.text !== 'string' || file.text.length > FILE_CHARS)) return { ok: false, error: '檔案要是文字，而且不能太大' };
  return { ok: true, value: list.map(({ name, text }) => ({ name, text })) };
}

/** A sentence as the door takes it: words, pictures, text files. */
function checkSentence(body) {
  // A `!` command is only ever the person's own, typed in the page (app.js); nothing through the door runs one.
  if (body.typed !== undefined) return { ok: false, error: '指令只能在 Flaude 的頁面上自己打，門口不收' };
  const files = checkFiles(body.files);
  const images = checkImages(body.images);
  const wrong = [files, images].find((one) => !one.ok);
  if (wrong) return wrong;
  const said = checkSend({ text: typeof body.text === 'string' && body.text.trim() ? withFiles(body.text.trim(), files.value) : '' });
  return said.ok ? { ok: true, value: { ...said.value, images: images.value } } : said;
}

/**
 * @param {object} deps
 * @param {string} deps.token  @param {string} deps.version Flaude's  @param {number} deps.started when this Flaude started
 * @param {object} deps.workspace  @param {object} deps.today  @param {{handle:Function}} deps.day the day's routes
 * @param {{list:()=>Promise<Array>}} deps.projects  @param {()=>Promise<string>} deps.setupError
 * @param {(cwd:string)=>{ok:boolean, value?:string, error?:string}} deps.checkFolder
 * @returns {{handle:(req, res, url:URL)=>boolean, onEvent:(type:string, data:object)=>void, ping:()=>void, close:()=>void}}
 */
function createDoor({ token, version, started, workspace, today, day, projects, setupError, checkFolder, onBody }) {
  let listeners = [];
  /** A conversation with the whole answer of its last turn, not only the last block of it. */
  const whole = (id) => {
    const row = workspace.row(id);
    const items = row ? workspace.items(id) : [];
    return row && { ...row, answer: answerOf(items) || row.answer, sentence: sentenceOf(items) };
  };
  const hello = () => ({ door: VERSION, flaude: version, started });
  const events = doorEvents({
    tell: (type, data) => { const frame = `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`; listeners.forEach((res) => res.write(frame)); },
    row: (id) => whole(id),
    ask: (id) => askOf(workspace.items(id)),
  });
  const bad = (error, status = 400) => ({ status, json: { error } });
  const ok = (json) => ({ status: 200, json });

  /** A project by its name as the picker shows it, or a folder by its path; '' is no project (a chat). */
  async function folderOf(project) {
    if (project === undefined || project === '') return { ok: true, value: '' };
    if (typeof project !== 'string' || project.length > 1000) return { ok: false, error: '專案不對' };
    if (/[\\/]|^~/.test(project)) return checkFolder(project);
    const found = (await projects.list()).filter((one) => one.name.toLowerCase() === project.trim().toLowerCase());
    if (found.length === 1) return { ok: true, value: found[0].cwd };
    return { ok: false, error: found.length ? `有 ${found.length} 個專案都叫 ${project}，改給資料夾的路徑` : `找不到叫 ${project} 的專案` };
  }

  function conversation(id) {
    if (!isConvId(id)) return bad('對話代號不對');
    const row = whole(id);
    if (!row) return bad('找不到這場對話', 404);
    return ok({ ...rowOf(workspace.row(id)), cwd: row.chat ? '' : row.cwd || '', said: row.said || '', sentence: row.sentence, answer: row.answer || '', ask: askOf(workspace.items(id)),
      job: jobOf(row.job) });
  }

  async function inbox() {
    const list = await workspace.list();
    const rows = list.rows.filter((row) => row.kind === 'conv' && !row.empty).slice(0, ROWS_MAX).map(rowOf);
    return ok({ unread: list.rows.filter((row) => row.unreadAt > 0).length, busy: list.inbox.busy, rows });
  }

  function board() {
    const view = today.view();
    const lines = view.lines.map((line) => {
      const row = line.rows.find((one) => one.id === line.reply) || line.rows[line.rows.length - 1];
      return { id: line.id, kind: line.kind, text: line.text, state: line.state, done: line.done > 0, decision: line.decision || '',
        conv: row ? row.id : '', lead: row ? row.lead : '', ...(line.fromWords ? { from: line.fromWords } : {}) };
    });
    return ok({ date: view.date, title: view.title, today: true, counts: view.counts, ms: view.ms, time: Day.span(view.ms), rate: view.rateLine,
      check: view.check ? { hours: view.check.hours } : null, lines });
  }

  async function say(body) {
    const target = checkTarget(body, 'conv');
    const sentence = checkSentence(body);
    const wrong = [target, sentence].find((one) => !one.ok);
    if (wrong) return bad(wrong.error);
    const trouble = await setupError();
    if (trouble) return bad(trouble, 409);
    const sent = await workspace.send(target.value, sentence.value);
    return sent.error ? bad(sent.error, /終端機/.test(sent.error) ? 409 : 404) : { status: 202, json: { conv: sent.conv, id: sent.id } };
  }

  async function start(body) {
    const sentence = checkSentence(body);
    if (!sentence.ok) return bad(sentence.error);
    if (body.title !== undefined && (typeof body.title !== 'string' || body.title.length > 200)) return bad('名字不對');
    const folder = await folderOf(body.project);
    if (!folder.ok) return bad(folder.error, /找不到叫|都叫/.test(folder.error) ? 404 : 400);
    const trouble = await setupError();
    if (trouble) return bad(trouble, 409);
    const conv = workspace.startKept({ cwd: folder.value, title: body.title || '' }, sentence.value);
    return ok({ conv, id: sentenceOf(workspace.items(conv)) });
  }

  function onConv(body, act) {
    const target = checkTarget(body, 'conv');
    if (!target.ok) return bad(target.error);
    return workspace.row(target.value) ? ok(act(target.value)) : bad('找不到這場對話', 404);
  }

  function answer(body) {
    const checked = checkAnswer(body);
    if (!checked.ok) return bad(checked.error);
    const done = workspace.answer(checked.value.conv, checked.value.ask, checked.value.pick);
    return done.error ? bad(done.error, 409) : ok({ ok: true });
  }

  /** 收下, 結束 or 否決 on a piece of work handed over (lib/job.js), as the page's buttons do. */
  async function job(body) {
    const target = checkTarget(body, 'conv');
    const act = checkJobAct(body);
    const wrong = [target, act].find((one) => !one.ok);
    if (wrong) return bad(wrong.error);
    if (!workspace.row(target.value)) return bad('找不到這場對話', 404);
    const done = await workspace.jobAct(target.value, act.value.act, act.value.index);
    return done.error ? bad(done.error, 409) : ok({ ok: true });
  }

  /** The day's own routes, with a project given by its name. */
  async function dayPost(name, body) {
    const folder = name === 'hand' ? await folderOf(body.project) : { ok: true, value: '' };
    if (!folder.ok) return bad(folder.error, 404);
    const { project, ...rest } = body;
    const input = name === 'hand' && folder.value ? { ...rest, cwd: folder.value } : name === 'done' && rest.done === undefined ? { ...rest, done: true } : rest;
    return (await day.handle('POST', `/api/day/${name}`, input)) || bad('沒有這個功能', 404);
  }

  const GETS = {
    hello: async () => ok({ ...hello(), ready: !(await setupError()) }),
    inbox,
    day: async () => board(),
    conversation: async (params) => conversation(params.get('id') || ''),
    projects: async () => ok({ projects: (await projects.list()).map((one) => ({ name: one.name, cwd: one.cwd, ...(one.home ? { home: true } : {}) })) }),
  };

  const POSTS = {
    say,
    start,
    stop: async (body) => onConv(body, (id) => ({ stopped: workspace.stop(id) })),
    read: async (body) => onConv(body, (id) => { workspace.markRead(id); return { ok: true }; }),
    answer: async (body) => answer(body),
    job,
  };
  const DAY_POSTS = ['add', 'hand', 'done', 'decide', 'check'];

  function listen(req, res) {
    res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
    res.write(`event: hello\ndata: ${JSON.stringify(hello())}\n\n`);
    listeners = listeners.concat(res);
    req.on('close', () => { listeners = listeners.filter((other) => other !== res); });
  }

  async function route(req, res, name, url) {
    if (req.method === 'GET' && name === 'events') { listen(req, res); return; }
    if (req.method === 'GET' && GETS[name]) { const made = await GETS[name](url.searchParams); sendJson(res, made.status, made.json); return; }
    const dayName = name.startsWith('day/') ? name.slice(4) : '';
    if (req.method !== 'POST' || !(POSTS[name] || DAY_POSTS.includes(dayName))) { sendJson(res, 404, { error: '門上沒有這個功能' }); return; }
    if (!String(req.headers['content-type'] || '').startsWith('application/json')) { sendJson(res, 415, { error: '只收 JSON' }); return; }
    const body = await readJson(req, BIG.includes(name) ? BIG_BODY : undefined);
    if (onBody) onBody(res, body);
    const made = dayName ? await dayPost(dayName, body) : await POSTS[name](body);
    sendJson(res, made.status, made.json);
  }

  /** @returns {boolean} whether the request was the door's (and has been answered) */
  function handle(req, res, url) {
    if (!url.pathname.startsWith('/door/')) return false;
    if (!holdsToken(req.headers.authorization, token)) { sendJson(res, 401, { error: '要帶門的 token（資料夾裡的 door.token）' }); return true; }
    if (!url.pathname.startsWith(ROOT)) { sendJson(res, 404, { error: `這扇門是第 ${VERSION} 版：${ROOT}` }); return true; }
    route(req, res, url.pathname.slice(ROOT.length), url).catch((err) => { if (!res.headersSent) sendJson(res, 400, { error: err.message }); });
    return true;
  }

  return {
    handle,
    onEvent: events.onEvent,
    ping: () => listeners.forEach((res) => res.write(': ping\n\n')),
    close: () => { listeners.forEach((res) => res.end()); listeners = []; },
  };
}

module.exports = { createDoor, checkFiles, withFiles, VERSION };
