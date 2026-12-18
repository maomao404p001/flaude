/**
 * Flaude: a browser front-end for Claude Code. create(opts) builds the request handler and
 * everything behind it; it does not listen and does not read process.env — server.js does that.
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { createStore } = require('./lib/store');
const { createOthers } = require('./lib/others');
const { createWorkspace } = require('./lib/workspace');
const { createSessions } = require('./lib/sessions');
const { createRunning } = require('./lib/running');
const { createTakeover } = require('./lib/takeover');
const { walledSessions, NOTHING_RUNNING, NO_TAKEOVER, WALLED } = require('./lib/copy');
const { createRenders, RENDER_ID } = require('./lib/renders');
const { createHtmlTool } = require('./lib/htmltool');
const { createLookTool } = require('./lib/looktool');
const { createHeadless, findBrowser } = require('./lib/headless');
const { FRAME_HEADERS } = require('./lib/htmldoc');
const { createProjects } = require('./lib/projects');
const { createManager } = require('./lib/manager');
const { projectNamed, writeChatPrompt } = require('./lib/chatprompt');
const { spawnClaude, checkClaude, isUuid } = require('./lib/claude');
const { createScout } = require('./lib/chat');
const { detectModels } = require('./lib/models');
const { RELAY_AT } = require('./lib/baggage');
const { checkImages, createShelf } = require('./lib/images');
const { loadPage } = require('./lib/page');
const { countBusy, countPages, HOLD_MS } = require('./lib/resting');
const { createSendLog } = require('./lib/sendlog');
const { createTyped } = require('./lib/typed');
const { createLookRoutes } = require('./lib/lookroutes');
const { createWorkRoutes } = require('./lib/workroutes');
const { createFiles } = require('./lib/files');
const { createToday } = require('./lib/today');
const { createDayRoutes } = require('./lib/dayroutes');
const { createDoor } = require('./lib/door');
const { readToken, FILE: DOOR_TOKEN } = require('./lib/doortoken');
const { SECRETS } = require('./lib/outbound');
const { checkBlockEdit, saveAnswerFile, MSG_ID } = require('./lib/answerkeep');
const { version } = require('./package.json');
const Favicon = require('./public/favicon.js');
const { createWorklog } = require('./lib/worklog');
const { createInstalledRoutes } = require('./lib/installedroutes');
const { carriesOf } = require('./lib/carries');
const { createFileRoutes } = require('./lib/fileroutes');
const { commonParent, makeProjectFolder } = require('./lib/newproject');
const { createGate } = require('./lib/filedoc');
const { FILE_ID } = require('./lib/tidy');
const { createTimeRoutes } = require('./lib/timeroutes');
const { createBackground, NO_BACKGROUND } = require('./lib/background');
const { ico } = require('./lib/ico');
const { appFiles } = require('./lib/appmanifest');
const { sendJson, serveStatic, PAGE_FILES, readJson, isLocalRequest, checkSend, checkCwd, checkTarget, checkName, checkLayout, checkSpace, checkMode, checkSizes, checkCarry, isConvId } = require('./lib/http');

const HEARTBEAT_MS = 25000;
// What reaches a Claude Code session by its id: refused outright in a walled copy for one not its own.
const REACHES_OUT = /^\/api\/(takeover|open|fork|send|resend)$/;
// The longest `!` command line taken.
const MAX_COMMAND = 4000;
// How often the chat prompt's list of project names is written again.
const PROMPT_MS = 10 * 60 * 1000;
// A page's stamp as a tab may say it (lib/page.js makes twelve hex digits).
const STAMP = /^[0-9a-f]{1,64}$/;
// What begins work: turned away while the server is about to be stopped, so no sentence is taken and then cut off.
const BEGINS_WORK = /^\/(api\/(send|resend|start|fork|takeover|handoff|day\/hand)|door\/v1\/(say|start|day\/hand))$/;
const MAX_ITEM_ID = 60;
const TIME_SCAN_MS = 60000;
// The tab's icon before the page has drawn its own in the theme's colours, and for a browser that asks for an .ico;
// the manifest and the icons that make Flaude installable as an app window (lib/appmanifest.js).
const ICONS = {
  ...appFiles(),
  '/favicon.ico': { type: 'image/x-icon', body: ico(32, Favicon.paint(Favicon.DEFAULT)) },
};
const MAX_DRAFT = 100000;
// How often the sessions running outside are looked at: with a page open, and with none (as the U panel: 3 s and 20 s).
const FLEET_MS = 3000;
const FLEET_AWAY = 7;
const SEND_BODY = 60 * 1024 * 1024;
const WALL_BODY = 15 * 1024 * 1024;
// An Html call (a document of up to 256 KB, as JSON) and the page's report on it (with its picture).
const TOOL_BODY = 600 * 1024;
const REPORT_BODY = 1200 * 1024;
const HTMLMCP = path.join(__dirname, 'lib', 'htmlmcp.js');
const BIG = { '/api/send': SEND_BODY, '/api/wallpaper': WALL_BODY, '/tool/html': TOOL_BODY, '/api/html/report': REPORT_BODY };
const SETUP_HELP = {
  missing: '這台電腦還沒裝 Claude Code',
  login: 'Claude Code 還沒登入',
};

/**
 * @param {object} opts
 * @param {string} opts.dataDir where workspace.json, convs/ and batons/ are kept
 * @param {number} [opts.relayAt] baggage (tokens) at which a conversation is relayed; 0 turns relay off
 * @param {string} [opts.homeDir] the folder work starts in until one has been chosen
 * @param {string[]} [opts.chatHooks] hook scripts run before each chat sentence (a project lookup, a memory picker)
 * @param {number} [opts.batonTimeoutMs] [opts.askTimeoutMs] [opts.idleMs] timing, shortened in tests
 * @param {string} [opts.themesDir] the themes Flaude comes with; a person's own are in the data folder
 * @param {string} [opts.publicDir] where the page's files are, changed in tests
 * @param {Function} [opts.spawnClaude] [opts.checkClaude] [opts.detectModels] [opts.sessions] [opts.running] [opts.takeover] [opts.files] replaced in tests
 * @param {{walled:boolean, roots:string[]}} [opts.fileWall] where a test copy may read and write files (lib/fileroutes.js)
 * @param {{walled:boolean, roots:string[], parent?:string}} [opts.newProjects] where 開新的 may make a project folder, and a parent instead of the derived one
 * @param {number} [opts.fleetMs] how often the sessions running outside Flaude are looked at
 * @returns {{handler:(req, res)=>void, close:()=>void, ready:Promise<void>}}
 */
function create(opts) {
  const publicDir = opts.publicDir || path.join(__dirname, 'public');
  const store = createStore(opts.dataDir);
  const homeDir = opts.homeDir || os.homedir();
  // Chat conversations run in their own empty folder, so no project's CLAUDE.md or settings come along.
  const chatDir = path.join(opts.dataDir, 'chat');
  fs.mkdirSync(chatDir, { recursive: true });
  const check = opts.checkClaude || checkClaude;
  // The pictures of a sentence not answered yet are held in the data folder until it is (lib/images.js).
  const shelf = createShelf({ dir: path.join(opts.dataDir, 'images') });
  const look = createLookRoutes({ builtinDir: opts.themesDir || path.join(__dirname, 'themes'), dataDir: opts.dataDir });
  let clients = [];
  // The page each open tab says it runs (its stamp), by its connection: `flaude status` counts those behind.
  let stamps = [];
  let checking = null;
  let setup = 'checking';

  // The day's board hears what the page hears: a turn that ends is an answer to a line, and time at work.
  let today = null;
  let door = null;
  let files = null;
  function emit(type, data) {
    // The files open in tiles are watched while they are open (lib/fileroutes.js).
    if (type === 'workspace' && files) files.sync(Object.values(data.files || {}).map((one) => one.path));
    const frame = `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`;
    clients.forEach((res) => res.write(frame));
    if (today && type !== 'day') today.onEvent(type, data);
    // Other programs hear of it through the door, in the door's own few events.
    if (door) door.onEvent(type, data);
  }

  const others = createOthers({ emit, timeoutMs: opts.askTimeoutMs, resting: store.loadRest(), onRest: store.saveRest });
  const optional = (key) => (opts[key] ? { [key]: opts[key] } : {});
  // A test or development copy (lib/copy.js) sees no session outside Flaude: none listed, read or ended.
  const walled = opts.walled === true;
  let owns = () => false;
  const running = walled ? NOTHING_RUNNING : opts.running || createRunning();
  // What else runs on this machine, for the 背景 panel (lib/background.js); a test copy sees none of it.
  const background = walled ? NO_BACKGROUND : opts.background || createBackground();
  const realSessions = opts.sessions || createSessions();
  // A chat is started with the chat prompt and the names of the projects (lib/chatprompt.js), kept fresh below.
  let chatPrompt = '';
  const startClaude = opts.spawnClaude || spawnClaude;
  // The Html tool (lib/htmltool.js): its documents, and the calls waiting for a page to report.
  const renders = createRenders({ dir: path.join(opts.dataDir, 'html') });
  const htmlTool = createHtmlTool({ renders, emit, pages: () => clients.length, attach: (conv, tool, fields) => workspace.attachHtml(conv, tool, fields) });
  // The Look tool (lib/looktool.js): a headless browser started when a call needs it, and the screenshots it took.
  const shots = createRenders({ dir: path.join(opts.dataDir, 'look'), ext: 'shot' });
  const headless = opts.headless || createHeadless({ program: findBrowser(), profileDir: path.join(opts.dataDir, 'browser') });
  const lookTool = createLookTool({ headless, shots, ownPort: opts.port, convOf: htmlTool.convOf,
    attach: (conv, tool, fields) => workspace.attachHtml(conv, tool, fields) });
  const toolDir = path.join(opts.dataDir, 'mcp');
  // Tool files of processes from before a restart: their keys are gone with the server that made them.
  try { fs.rmSync(toolDir, { recursive: true, force: true }); } catch { /* nothing there */ }

  /**
   * A claude process gets Flaude's tools through a file of its own: the MCP server to start, with the address
   * to call and a key that names this conversation. Both go when the process does. Only with a known port.
   */
  function withTools(how) {
    if (!opts.port || !how.conv) return { how, done: () => {} };
    const key = htmlTool.issue(how.conv);
    const file = path.join(toolDir, `${crypto.randomBytes(12).toString('hex')}.json`);
    const server = { type: 'stdio', command: process.execPath, args: [HTMLMCP],
      env: { FLAUDE_TOOL_URL: `http://127.0.0.1:${opts.port}/tool/html`, FLAUDE_LOOK_URL: `http://127.0.0.1:${opts.port}/tool/look`, FLAUDE_TOOL_KEY: key } };
    fs.mkdirSync(toolDir, { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ mcpServers: { flaude: server } }), { mode: 0o600 });
    const done = () => { htmlTool.release(key); try { fs.rmSync(file, { force: true }); } catch { /* already gone */ } };
    return { how: { ...how, mcpConfig: file, onExit: (...args) => { done(); how.onExit(...args); } }, done };
  }

  function startWith(how) {
    const tooled = withTools(how.lean && chatPrompt ? { ...how, promptFile: chatPrompt } : how);
    try { return startClaude(tooled.how); } catch (err) { tooled.done(); throw err; }
  }

  const workspace = createWorkspace({
    spawnClaude: startWith,
    // 存檔: an answer written into <data>/docs (lib/answerkeep.js).
    keepAnswer: (doc) => saveAnswerFile(opts.dataDir, doc),
    dropRenders: (ids) => { renders.drop(ids); shots.drop(ids); },
    emit,
    store,
    others,
    sessions: walled ? walledSessions(realSessions, (sessionId) => owns(sessionId)) : realSessions,
    running,
    takeover: walled ? NO_TAKEOVER : opts.takeover || createTakeover({ running }),
    saveBaton: store.saveBaton,
    relayAt: opts.relayAt === undefined ? RELAY_AT : opts.relayAt,
    homeDir,
    chatDir,
    keepImage: shelf.put,
    holdImage: shelf.hold,
    freeImage: shelf.free,
    loadImage: shelf.load,
    scout: opts.scout || createScout({ hooks: opts.chatHooks || [], home: homeDir }),
    ...optional('batonTimeoutMs'),
    ...optional('handoffTimeoutMs'),
    ...optional('idleMs'),
    ...optional('runShell'),
  });
  owns = (sessionId) => workspace.ownsSession(sessionId);
  // The chat folder is Flaude's own, not somewhere to work.
  const projects = opts.projects || createProjects({ exclude: [chatDir], home: homeDir, nearby: true });
  const namePrompt = () => writeChatPrompt(opts.dataDir, projects).then((file) => { chatPrompt = file; });
  // A moment after start, not during it: the list reads every project's transcripts.
  const firstNaming = setTimeout(namePrompt, 2000);
  const naming = setInterval(namePrompt, PROMPT_MS);
  firstNaming.unref();
  naming.unref();

  /** Looks for Claude Code again; several callers at once share one look. */
  function refreshSetup() {
    if (!checking) {
      checking = Promise.resolve().then(() => check()).catch(() => 'ok').then((status) => {
        checking = null;
        setup = status;
        workspace.setSetup(status);
        return status;
      });
    }
    return checking;
  }

  const setupError = async () => {
    const status = setup === 'ok' ? 'ok' : await refreshSetup();
    return status === 'ok' ? '' : SETUP_HELP[status] || 'Claude Code 還沒準備好';
  };
  const work = createWorkRoutes({ workspace, files: opts.files || createFiles(), models: () => others.names(), setupError });
  // The time record reads Claude Code's own transcripts (every conversation on the machine); without a folder of them
  // (tests, the demo) the day keeps the time this page saw.
  const worklog = opts.worklog || (opts.transcriptsDir ? createWorklog({ projectsDir: opts.transcriptsDir, dataDir: opts.dataDir, homeDir, chatDir,
    // What is said in a tile reaches claude as a program's sentence; the workspace knows which sessions are its own.
    owns: (sessionId) => workspace.ownsSession(sessionId),
    ...optional('now'), onChange: () => { if (today) emit('day', today.bar()); } }) : null);
  today = createToday({ store, workspace, others, emit, ...optional('now'), timeOf: (date) => (worklog ? worklog.spans(date) : null) });
  const time = createTimeRoutes({ worklog, counts: () => today.bar() });
  const day = createDayRoutes({ today, setupError, checkFolder: (cwd) => checkCwd({ cwd }) });
  door = createDoor({ onBody: (res, body) => asked.set(res, idIn(body)), token: readToken(opts.dataDir), version, started: Date.now(), workspace, today, day, projects, setupError, checkFolder: (cwd) => checkCwd({ cwd }) });

  const ready = Promise.all([
    refreshSetup(),
    Promise.resolve().then(() => (opts.detectModels || detectModels)()).catch(() => ({ names: [], ask: async () => '' }))
      .then((models) => { others.setModels(models); workspace.announce(); }),
  ]).then(() => undefined);

  const heartbeat = setInterval(() => { clients.forEach((res) => res.write(': ping\n\n')); door.ping(); }, HEARTBEAT_MS);
  // The transcripts are looked at again while somebody has the page open; never on a request's time.
  const timekeeper = setInterval(() => { if (worklog && clients.length > 0) worklog.scan(); }, TIME_SCAN_MS);
  timekeeper.unref();
  if (worklog) worklog.scan();
  heartbeat.unref();

  // The page is what its files held when this server started (lib/page.js); a tab with another stamp loads itself again.
  const page = loadPage(publicDir, PAGE_FILES);
  const snapshot = () => ({ ...workspace.snapshot(), day: today.bar(), stamp: page.stamp });

  // What is installed on this desk (lib/installed.js): its status is asked only while a page is open.
  const installed = createInstalledRoutes({ dataDir: opts.dataDir, emit, pagesOpen: () => clients.length > 0 });
  // File tiles: a test copy reads and writes only inside its own area (server.js says which), as it touches no session of his.
  // Not opts.files: that is the @ completion's file finder (lib/files.js), replaced in tests.
  const fileWall = opts.fileWall || { walled: false, roots: [] };
  const newWall = opts.newProjects || { walled: false, roots: [] };
  const newGate = createGate({ walled: newWall.walled === true, roots: newWall.roots || [] });
  // Flaude's own secret files never go to the page, whatever the wall says.
  const hidden = [path.join(opts.dataDir, SECRETS), path.join(opts.dataDir, DOOR_TOKEN)];
  // The file manager (Alt+X): every project on the list, not just the latest few; a test copy sees only its own area.
  const manager = opts.manager || createManager({ walled: fileWall.walled === true, roots: fileWall.roots || [], dataDir: opts.dataDir,
    projects: opts.projects || createProjects({ dir: opts.transcriptsDir || undefined, exclude: [chatDir], home: homeDir, nearby: true, limit: 1000,
      scratchOk: fileWall.walled === true && Boolean(opts.transcriptsDir) }) });
  files = createFileRoutes({ walled: fileWall.walled === true, roots: fileWall.roots || [], hidden, emit, openTile: (file) => workspace.openFile(file) });
  files.sync(Object.values(workspace.snapshot().files || {}).map((one) => one.path));
  const typed = createTyped(opts.dataDir);
  // What came of each sentence, without its words (lib/sendlog.js). The conversation asked for is remembered beside the response.
  const sendlog = createSendLog(opts.dataDir);
  const asked = new WeakMap();
  const idIn = (body) => [body.conv, body.id].find((one) => typeof one === 'string' && one) || '';
  function noted(res, pathname) {
    const end = res.end.bind(res);
    return Object.assign(res, { end: (chunk) => {
      let body = {};
      try { body = JSON.parse(String(chunk || '{}')); } catch { /* not JSON: only the status is known */ }
      sendlog.note({ route: pathname.replace(/^\/api\//, '').replace(/^\/door\/v1\//, 'door:'), status: res.statusCode, error: body.error,
        conv: res.statusCode < 300 ? idIn(body) || asked.get(res) || '' : asked.get(res) || '' });
      return end(chunk);
    } });
  }

  // About to be stopped: nothing new is begun. Said by `flaude stop` only when nothing is at work; forgotten if the stop never comes.
  let restingUntil = 0;
  const resting = () => Date.now() < restingUntil;
  const busy = () => ({ ...countBusy(workspace.summaries()), resting: resting(), pages: countPages(stamps.map((one) => one.stamp), page.stamp) });
  function rest(res, body) {
    if (body.off === true) { restingUntil = 0; return sendJson(res, 200, { ok: true }); }
    const now = busy();
    if (now.convs.length > 0) return sendJson(res, 409, { ok: false, ...now });
    restingUntil = Date.now() + HOLD_MS;
    return sendJson(res, 200, { ok: true });
  }

  // Sessions in a terminal are read from Claude Code's own files; with no page open, a look now and then is enough.
  let looks = 0;
  const fleet = setInterval(() => {
    looks += 1;
    if (clients.length > 0 || looks % FLEET_AWAY === 0) workspace.tick();
  }, opts.fleetMs || FLEET_MS);
  fleet.unref();

  function openEvents(req, res, said) {
    stamps = stamps.concat({ res, stamp: STAMP.test(said || '') ? said : '' });
    res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
    res.write(`event: snapshot\ndata: ${JSON.stringify(snapshot())}\n\n`);
    clients = clients.concat(res);
    req.on('close', () => {
      clients = clients.filter((other) => other !== res);
      stamps = stamps.filter((one) => one.res !== res);
      // With no page left, nobody is looking: answers that come in from now on are unread.
      workspace.setWatched(clients.length > 0);
    });
    installed.poll().catch(() => {});
    // Reloading the page is how a beginner says "I installed it / I logged in, look again".
    if (setup !== 'ok') refreshSetup();
  }

  async function send(res, body) {
    if (body.typed === true && typeof body.text === 'string' && body.text.trim().startsWith('!')) return command(res, body);
    const target = checkTarget(body, 'conv');
    const checked = checkSend(body, others.names());
    const images = checkImages(body.images);
    const bad = [target, checked, images].find((one) => !one.ok);
    if (bad) return sendJson(res, 400, { error: bad.error });
    const status = setup === 'ok' ? 'ok' : await refreshSetup();
    if (status !== 'ok') return sendJson(res, 409, { error: SETUP_HELP[status] || 'Claude Code 還沒準備好' });
    const sent = await workspace.send(target.value, { ...checked.value, images: images.value });
    // 409: it is alive in a terminal, and one conversation is never run in two places.
    return sent.error ? sendJson(res, sent.nothing || /終端機/.test(sent.error) ? 409 : 404, { error: sent.error }) : sendJson(res, 202, { id: sent.id, conv: sent.conv });
  }

  /**
   * The `!` line: a shell command the person typed in a tile, run in its folder. Only from here, the page's own
   * send route, and only marked as typed; a plain line, nothing else, from a conversation of Flaude's.
   */
  function command(res, body) {
    const text = body.text.trim();
    if (!isConvId(body.conv)) return sendJson(res, 400, { error: '對話代號不對' });
    if (body.quote !== undefined || body.carry !== undefined || body.images !== undefined) return sendJson(res, 400, { error: '指令只能是一行自己打的字，不能帶引用、看法或圖片' });
    if (text.length < 2 || text.length > MAX_COMMAND) return sendJson(res, 400, { error: text.length < 2 ? '! 後面沒有指令' : '指令太長' });
    const ran = workspace.command(body.conv, text);
    return ran.error ? sendJson(res, 409, { error: ran.error }) : sendJson(res, 202, { id: ran.id, conv: ran.conv });
  }

  /** The key that asks the other models: about what stands in the line, or about Claude's last answer. Claude is not asked. */
  function askOthers(res, body) {
    const draft = body.text === undefined ? '' : body.text;
    if (!isConvId(body.id) || typeof draft !== 'string' || draft.length > MAX_DRAFT) return sendJson(res, 400, { error: '問法不對' });
    const asked = workspace.askOthers(body.id, draft);
    return asked.error ? sendJson(res, 409, { error: asked.error }) : sendJson(res, 200, { ok: true });
  }

  /** A sentence that never arrived (the list and the tile show which) is said again: the same bubble. */
  async function resend(res, body) {
    const target = checkTarget(body, 'conv');
    if (!target.ok || !isConvId(body.conv) || typeof body.item !== 'string' || !body.item || body.item.length > MAX_ITEM_ID) return sendJson(res, 400, { error: target.ok ? '那句話的代號不對' : target.error });
    const status = setup === 'ok' ? 'ok' : await refreshSetup();
    if (status !== 'ok') return sendJson(res, 409, { error: SETUP_HELP[status] || 'Claude Code 還沒準備好' });
    const sent = workspace.resend(body.conv, body.item);
    return sent.error ? sendJson(res, sent.missing ? 404 : 409, { error: sent.error }) : sendJson(res, 202, { id: sent.id, conv: sent.conv });
  }

  /** From the list: a conversation begun with its first sentence (no tile), or a fork asked its first thing at once. */
  async function begin(res, body, forking) {
    const target = forking ? checkTarget(body) : { ok: true };
    const sentence = forking && body.text === undefined ? { ok: true, value: null } : checkSend(body, others.names());
    const bad = [target, sentence].find((one) => !one.ok);
    if (bad) return sendJson(res, 400, { error: bad.error });
    const status = !sentence.value || setup === 'ok' ? 'ok' : await refreshSetup();
    if (status !== 'ok') return sendJson(res, 409, { error: SETUP_HELP[status] || 'Claude Code 還沒準備好' });
    const made = forking ? await workspace.fork(target.value, sentence.value) : await workspace.begin(sentence.value);
    return made.error ? sendJson(res, 404, { error: made.error }) : sendJson(res, 200, made);
  }

  /** The list says which conversation is chosen in it; '' when it is put away. */
  function watch(res, body) {
    const fine = body.id === '' || checkTarget(body).ok;
    return fine ? sendJson(res, 200, { ok: workspace.setChosen(body.id) }) : sendJson(res, 400, { error: '對話代號不對' });
  }

  /** 帶去做事: a chat's conclusion becomes the first sentence of a work conversation in a project. */
  async function carry(res, body) {
    if (body.create !== undefined) return carryToNew(res, body);
    // A project by name (the button under a chat's answer): only one on this machine's list of projects.
    const named = typeof body.project === 'string' ? projectNamed(await projects.list().catch(() => []), body.project) : null;
    if (named === '') return sendJson(res, 409, { error: '這個名字不在這台電腦的專案清單裡，請從清單選', unknown: true });
    const checked = checkCarry(named ? { id: body.id, cwd: named } : body);
    if (!checked.ok) return sendJson(res, 400, { error: checked.error });
    const status = setup === 'ok' ? 'ok' : await refreshSetup();
    if (status !== 'ok') return sendJson(res, 409, { error: SETUP_HELP[status] || 'Claude Code 還沒準備好' });
    const made = await workspace.handoff(checked.value.id, checked.value.cwd, { back: checked.value.back });
    return made.error ? sendJson(res, 409, { error: made.error }) : sendJson(res, 200, { id: made.id });
  }

  /** Where 開新的 makes a project: given (a test copy's), or where most of his projects are. */
  const newParent = async () => newWall.parent || commonParent(await projects.list().catch(() => []));

  /**
   * 開新的: an empty folder under the name he typed, then the hand-off there. Only on his own Enter (the typed
   * proof the `!` line uses); an existing folder is not touched but offered instead.
   */
  async function carryToNew(res, body) {
    if (body.typed !== true) return sendJson(res, 403, { error: '要自己按 Enter 才會建資料夾' });
    if (!checkTarget({ id: body.id }).ok) return sendJson(res, 400, { error: '對話代號不對' });
    const made = makeProjectFolder({ parent: await newParent(), name: body.create, gate: newGate });
    if (made.exists) return sendJson(res, 409, { error: made.error, exists: true, path: made.path });
    if (!made.ok) return sendJson(res, made.bad ? 400 : 409, { error: made.error, bad: made.bad === true });
    return carry(res, { id: body.id, cwd: made.path });
  }

  function newTile(res, body) {
    if (body.cwd === undefined) return sendJson(res, 200, { id: workspace.newTile({ work: body.work === true }) });
    const checked = checkCwd(body);
    if (!checked.ok) return sendJson(res, 400, { error: checked.error });
    return sendJson(res, 200, { id: workspace.newTile({ cwd: checked.value }) });
  }

  /** The routes that take one conversation (or session) and do one thing with it. */
  async function onTarget(res, body, act) {
    const target = checkTarget(body);
    if (!target.ok) return sendJson(res, 400, { error: target.error });
    const done = await act(target.value);
    if (done && done.error) return sendJson(res, 404, { error: done.error });
    return done === false ? sendJson(res, 404, { error: '找不到這場對話' }) : sendJson(res, 200, done === true ? { ok: true } : done);
  }

  function rename(res, body) {
    const checked = checkName(body);
    if (!checked.ok) return sendJson(res, 400, { error: checked.error });
    return workspace.rename(checked.value.id, checked.value.name) ? sendJson(res, 200, { ok: true }) : sendJson(res, 404, { error: '找不到這場對話' });
  }

  function motion(res, body) {
    if (typeof body.on !== 'boolean') return sendJson(res, 400, { error: '要說開或關' });
    return sendJson(res, 200, { ok: workspace.setMotion(body.on) });
  }

  function layout(res, body) {
    const checked = checkLayout(body);
    if (!checked.ok) return sendJson(res, 400, { error: checked.error });
    return sendJson(res, 200, { ok: workspace.setLayout(checked.value) });
  }

  function space(res, body) {
    const n = checkSpace(body);
    if (!n.ok) return sendJson(res, 400, { error: n.error });
    return sendJson(res, 200, { ok: workspace.goSpace(n.value) });
  }

  /** Alt+Shift+R: a workspace's name, or none. */
  function spaceName(res, body) {
    const n = checkSpace(body);
    if (!n.ok) return sendJson(res, 400, { error: n.error });
    if (typeof body.name !== 'string' || body.name.length > 400) return sendJson(res, 400, { error: '名字要是一行字' });
    return sendJson(res, 200, { ok: workspace.setSpaceName({ n: n.value, name: body.name }) });
  }

  function mode(res, body) {
    const wanted = checkMode(body);
    if (!wanted.ok) return sendJson(res, 400, { error: wanted.error });
    return sendJson(res, 200, { ok: workspace.setMode(wanted.value) });
  }

  /** A code or quote block's text as he changed it: kept with the conversation, said to every page. */
  function blockEdit(res, body) {
    const wanted = checkBlockEdit(body);
    if (!wanted.ok) return sendJson(res, 400, { error: wanted.error });
    return sendJson(res, workspace.setBlockEdit(wanted.value) ? 200 : 404, { ok: true });
  }

  /** 存檔: only on a person's key press or click (typed, as the `!` line). */
  function saveAnswer(res, body) {
    if (body.typed !== true) return sendJson(res, 403, { error: '要自己按才會存' });
    if (!isConvId(body.id) || typeof body.msg !== 'string' || !MSG_ID.test(body.msg)) return sendJson(res, 400, { error: '要存哪一則不對' });
    const saved = workspace.saveAnswer({ id: body.id, msg: body.msg });
    return saved.ok ? sendJson(res, 200, { ...saved, name: path.basename(saved.path) }) : sendJson(res, 400, { error: saved.error });
  }

  function sizes(res, body) {
    const wanted = checkSizes(body);
    if (!wanted.ok) return sendJson(res, 400, { error: wanted.error });
    return sendJson(res, 200, { ok: workspace.setSizes(wanted.value) });
  }

  function move(res, body) {
    const target = FILE_ID.test(String(body.id)) ? { ok: true, value: body.id } : checkTarget(body);
    const n = checkSpace(body);
    const bad = [target, n].find((one) => !one.ok);
    if (bad) return sendJson(res, 400, { error: bad.error });
    return workspace.moveTile(target.value, n.value) ? sendJson(res, 200, { ok: true }) : sendJson(res, 404, { error: '這場對話沒有開著' });
  }

  async function post(req, res, pathname) {
    if (!String(req.headers['content-type'] || '').startsWith('application/json')) return sendJson(res, 415, { error: '只收 JSON' });
    const body = await readJson(req, BIG[pathname]);
    if (pathname === '/api/rest') return rest(res, body);
    if (pathname === '/tool/html') return toolCall(res, body);
    if (pathname === '/tool/look') return lookCall(res, body);
    if (pathname === '/api/html/report') return htmlReport(res, body);
    asked.set(res, idIn(body));
    if (look.post(res, pathname, body)) return undefined;
    // A walled copy says plainly why a session from outside cannot be taken over, opened or forked here.
    const outsider = [body.id, body.conv].find((id) => isUuid(id) && !workspace.ownsSession(id));
    if (walled && REACHES_OUT.test(pathname) && outsider) return sendJson(res, 403, { error: WALLED });
    const worked = work.post(res, pathname, body);
    if (worked) return worked;
    const dayed = await day.handle('POST', pathname, body);
    if (dayed) return sendJson(res, dayed.status, dayed.json);
    if (pathname === '/api/send') return send(res, body);
    const fitted = installed.post((status, json) => sendJson(res, status, json), pathname, body);
    if (fitted) return fitted;
    const kept = typed.handle('POST', pathname, body);
    if (kept) return sendJson(res, kept.status, kept.json);
    if (pathname === '/api/resend') return resend(res, body);
    if (pathname === '/api/others') return askOthers(res, body);
    if (pathname === '/api/new') return newTile(res, body);
    if (pathname === '/api/open') return onTarget(res, body, workspace.open);
    if (pathname === '/api/fork') return begin(res, body, true);
    if (pathname === '/api/start') return begin(res, body, false);
    if (pathname === '/api/watch') return watch(res, body);
    const filed = files.post(pathname, body);
    if (filed) return sendJson(res, filed.status, filed.json);
    if (pathname === '/api/close' && FILE_ID.test(String(body.id))) return sendJson(res, 200, { ok: workspace.close(body.id) });
    if (pathname === '/api/close') return onTarget(res, body, (id) => workspace.close(id));
    if (pathname === '/api/read') return onTarget(res, body, (id) => workspace.markRead(id));
    if (pathname === '/api/stop') return onTarget(res, body, (id) => ({ stopped: workspace.stop(id) }));
    if (pathname === '/api/background/act') return background.act(body || {}).then((done) => sendJson(res, done.ok ? 200 : 409, done.ok ? { ok: true } : { error: done.error }));
    if (pathname === '/api/rename') return rename(res, body);
    if (pathname === '/api/layout') return layout(res, body);
    if (pathname === '/api/motion') return motion(res, body);
    if (pathname === '/api/space') return space(res, body);
    if (pathname === '/api/move') return move(res, body);
    if (pathname === '/api/mode') return mode(res, body);
    if (pathname === '/api/sizes') return sizes(res, body);
    if (pathname === '/api/blockedit') return blockEdit(res, body);
    if (pathname === '/api/saveanswer') return saveAnswer(res, body);
    if (pathname === '/api/space/name') return spaceName(res, body);
    if (pathname === '/api/handoff') return carry(res, body);
    return sendJson(res, 404, { error: '沒有這個功能' });
  }

  function image(res, id) {
    const found = /^[0-9a-f]{18}$/.test(id) ? shelf.get(id) : null;
    if (!found) { sendJson(res, 404, { error: '這張圖不在了' }); return; }
    res.writeHead(200, { 'Content-Type': found.type, 'Cache-Control': 'private, max-age=3600', 'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'" });
    res.end(found.buffer);
  }

  /** What a tile's Claude starts with (lib/carries.js): names, sizes and dates, never what the files say. */
  async function carries(res, id) {
    const where = checkTarget({ id }).ok ? workspace.startedWithOf(id) : null;
    if (!where) { sendJson(res, 404, { error: '沒有這一格' }); return; }
    const claudeDir = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
    sendJson(res, 200, { cwd: where.cwd, chat: where.chat, home: os.homedir(), ...(await carriesOf({ cwd: where.cwd, claudeDir, loaded: where.loaded })) });
  }

  async function peek(res, id) {
    if (!checkTarget({ id }).ok) { sendJson(res, 400, { error: '對話代號不對' }); return; }
    sendJson(res, 200, await workspace.peek(id));
  }

  /** A call of the Html tool from a claude process's MCP server; answered when a page has run it. */
  async function toolCall(res, body) {
    const done = await htmlTool.call({ key: body.key, toolUseId: body.toolUseId, args: body.args });
    return done.status === 403 ? sendJson(res, 403, { error: 'unknown key' }) : sendJson(res, 200, done.result);
  }

  /** A call of the Look tool: answered when the headless browser has looked. */
  async function lookCall(res, body) {
    const done = await lookTool.call({ key: body.key, toolUseId: body.toolUseId, args: body.args });
    return done.status === 403 ? sendJson(res, 403, { error: 'unknown key' }) : sendJson(res, 200, done.result);
  }

  /** A screenshot Look took, shown under its tool line: PNG or JPEG by its first bytes, and nothing else. */
  function lookShot(res, id) {
    const bytes = shots.read(id, { binary: true });
    if (!bytes) { sendJson(res, 404, { error: '沒有這張' }); return; }
    const png = bytes[0] === 0x89 && bytes[1] === 0x50;
    res.writeHead(200, { 'Content-Type': png ? 'image/png' : 'image/jpeg', 'Cache-Control': 'private, max-age=86400', 'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'" });
    res.end(bytes);
  }

  /** A page ran an Html document and says what happened. */
  function htmlReport(res, body) {
    if (!RENDER_ID.test(String(body.id))) return sendJson(res, 400, { error: '代號不對' });
    return htmlTool.report(body.id, body.report, body.picture, { width: body.width, main: body.main !== false }) ? sendJson(res, 200, { ok: true }) : sendJson(res, 409, { error: '沒有在等這個' });
  }

  /** An Html document, sandboxed by its own headers wherever it is opened (lib/htmldoc.js). */
  function htmlDoc(res, id) {
    const doc = renders.read(id);
    if (!doc) { sendJson(res, 404, { error: '沒有這個畫面' }); return; }
    res.writeHead(200, FRAME_HEADERS);
    res.end(doc);
  }

  function get(res, url) {
    const { pathname, searchParams } = url;
    if (pathname.startsWith('/html/')) { htmlDoc(res, pathname.slice(6)); return Promise.resolve(); }
    if (pathname.startsWith('/look/')) { lookShot(res, pathname.slice(6)); return Promise.resolve(); }
    if (pathname === '/api/state') { sendJson(res, 200, snapshot()); return Promise.resolve(); }
    if (pathname === '/api/busy') { sendJson(res, 200, busy()); return Promise.resolve(); }
    if (pathname === '/api/typed') { sendJson(res, 200, typed.handle('GET', pathname, {}).json); return Promise.resolve(); }
    if (pathname === '/api/list') return workspace.list().then((list) => sendJson(res, 200, list));
    // The 背景 panel: the conversations that are doing something or kept going, and the rest of the machine.
    if (pathname === '/api/background') {
      return Promise.all([workspace.list(), background.list()]).then(([list, found]) => sendJson(res, 200, {
        claude: list.rows.filter((row) => row.unreadAt > 0 || ['chat', 'relay', 'pack'].includes(row.mode) || row.kept || row.live || row.outside),
        ...found }));
    }
    if (pathname === '/api/peek') return peek(res, searchParams.get('id') || '');
    if (pathname === '/api/carries') return carries(res, searchParams.get('id') || '');
    if (pathname === '/api/newproject') return newParent().then((parent) => sendJson(res, 200, { parent, sep: path.sep }));
    if (pathname === '/api/projects') return projects.list().then((found) => sendJson(res, 200, { projects: found }));
    // first: the rows he is looking at, measured next (lib/manager.js caps how many).
    if (pathname === '/api/manager') return manager.list({ first: searchParams.getAll('first').filter((one) => one.length < 1024) }).then((found) => sendJson(res, 200, found));
    if (pathname === '/api/image') { image(res, searchParams.get('id') || ''); return Promise.resolve(); }
    if (ICONS[pathname]) {
      res.writeHead(200, { 'Content-Type': ICONS[pathname].type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'" });
      res.end(ICONS[pathname].body);
      return Promise.resolve();
    }
    if (look.get(res, url)) return Promise.resolve();
    const fitted = installed.get((status, json) => sendJson(res, status, json), pathname);
    if (fitted) return fitted;
    const worked = work.get(res, url);
    if (worked) return worked;
    if (pathname === '/api/day') return day.handle('GET', pathname, searchParams).then((made) => sendJson(res, made.status, made.json));
    if (pathname.startsWith('/api/time')) return time.handle(pathname, searchParams).then((made) => sendJson(res, made.status, made.json));
    if (!serveStatic(res, page, pathname)) sendJson(res, 404, { error: '沒有這一頁' });
    return Promise.resolve();
  }

  function handler(req, res) {
    if (!isLocalRequest(req)) { sendJson(res, 403, { error: '只收本機的請求' }); return; }
    const url = new URL(req.url, 'http://127.0.0.1');
    const fail = (err) => { if (!res.headersSent) sendJson(res, 400, { error: err.message }); };
    if (req.method === 'POST' && BEGINS_WORK.test(url.pathname)) noted(res, url.pathname);
    if (req.method === 'POST' && resting() && BEGINS_WORK.test(url.pathname)) { sendJson(res, 503, { error: 'Flaude 正在重新啟動，這句話還沒送出，等它回來再送一次', restarting: true }); return; }
    if (door.handle(req, res, url)) return;
    if (req.method === 'GET' && url.pathname === '/events') { openEvents(req, res, url.searchParams.get('stamp')); return; }
    if (req.method === 'GET' && files.get(req, res, url, (status, json) => sendJson(res, status, json))) return;
    if (req.method === 'GET') { get(res, url).catch(fail); return; }
    if (req.method === 'POST') { post(req, res, url.pathname).catch(fail); return; }
    sendJson(res, 404, { error: '沒有這一頁' });
  }

  function close() {
    clearInterval(heartbeat);
    clearInterval(timekeeper);
    clearInterval(fleet);
    clearInterval(naming);
    clearTimeout(firstNaming);
    workspace.shutdown();
    headless.stop();
    installed.close();
    files.close();
    door.close();
    clients.forEach((res) => res.end());
    clients = [];
  }

  return { handler, close, ready };
}

module.exports = { create };
