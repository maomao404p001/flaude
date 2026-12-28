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
const { createTermSay, appLinkOf } = require('./lib/termsay');
const { createVoice } = require('./lib/voice');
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
const { checkHandCard, oneProject, WORK_PROMPT_FILE } = require('./lib/handcard');
const { spawnClaude, checkClaude, learnFlags, isUuid } = require('./lib/claude');
const { createLocalModel } = require('./lib/localmodel');
const { createSift } = require('./lib/sift');
const { HANDS_FILE, HANDS_ENV } = require('./lib/hands');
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
const { createTries } = require('./lib/tries');
const { createTryRoutes } = require('./lib/tryroutes');
const { createDayRoutes } = require('./lib/dayroutes');
const { createDoor } = require('./lib/door');
const { readToken, FILE: DOOR_TOKEN } = require('./lib/doortoken');
const { SECRETS, createOutbound } = require('./lib/outbound');
const { createMonkey } = require('./lib/monkey');
const { createOwnSites } = require('./lib/ownsites');
const { createSiteTool } = require('./lib/sitetool');
const { TAKE_MAX } = require('./public/sitetile.js');
const { checkBlockEdit, saveAnswerFile, MSG_ID } = require('./lib/answerkeep');
const { version } = require('./package.json');
const Favicon = require('./public/favicon.js');
const { createWorklog } = require('./lib/worklog');
const { createInstalledRoutes } = require('./lib/installedroutes');
const { carriesOf } = require('./lib/carries');
const { createFileRoutes } = require('./lib/fileroutes');
const { commonParent, firstParent, makeProjectFolder } = require('./lib/newproject');
const { createGate } = require('./lib/filedoc');
const { FILE_ID } = require('./lib/tidy');
const { createTimeRoutes } = require('./lib/timeroutes');
const { createBackground, NO_BACKGROUND } = require('./lib/background');
const { ico } = require('./lib/ico');
const { appFiles } = require('./lib/appmanifest');
const { markSeen } = require('./lib/startup');
const { aboutOf } = require('./lib/about');
const { createLimitsKeep, createLimitsByAccount } = require('./lib/limits');
const { createAccounts, MAIN } = require('./lib/accounts');
const { createAccountRoutes } = require('./lib/accountroutes');
const { createChecks, SITE_DIR, BLOG_DIR, labelOf } = require('./lib/checks');
const { createArticles } = require('./lib/articles');
const { createHarvest } = require('./lib/harvest');
const { createPhone } = require('./lib/phone');
const { createReportRoutes } = require('./lib/reportroutes');
const { askOnce } = require('./lib/report');
const { createCruise, marksOf } = require('./lib/cruise');
const { createActionRoutes } = require('./lib/actionroutes');
const { sourceOf } = require('./lib/update');
const { createUpdateRoutes, PAGE_ID } = require('./lib/updateroutes');
const { sendJson, serveStatic, PAGE_FILES, readJson, isLocalRequest, checkSend, checkCwd, checkTarget, checkName, checkLayout, checkSpace, checkMode, checkSizes, checkCarry, isConvId, checkJobAct } = require('./lib/http');
const { createHyprWhere } = require('./lib/hyprwhere');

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
const BEGINS_WORK = /^\/(api\/(send|resend|start|fork|takeover|handoff|handcard|day\/hand)|door\/v1\/(say|start|day\/hand))$/;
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
const ACCOUNT_MS = 30000;
const FLEET_AWAY = 7;
const SEND_BODY = 60 * 1024 * 1024;
const WALL_BODY = 15 * 1024 * 1024;
// An Html call (a document of up to 256 KB, as JSON) and the page's report on it (with its picture).
const TOOL_BODY = 600 * 1024;
const REPORT_BODY = 1200 * 1024;
const HTMLMCP = path.join(__dirname, 'lib', 'htmlmcp.js');
// Ollama comes and goes: looked for again this often, for the conversations started after.
const LOCAL_LOOK_MS = 60000;
const BIG = { '/api/voice': SEND_BODY, '/api/upload': SEND_BODY, '/api/send': SEND_BODY, '/api/termsay': SEND_BODY, '/api/tries/idea': SEND_BODY, '/api/wallpaper': WALL_BODY, '/tool/html': TOOL_BODY, '/tool/act': TOOL_BODY, '/api/html/report': REPORT_BODY };
const SETUP_HELP = {
  missing: '這台電腦還沒裝 Claude Code：在終端機執行 npm install -g @anthropic-ai/claude-code，再執行 claude auth login 登入',
  login: 'Claude Code 還沒登入：在終端機執行 claude auth login',
};
// Where to report a problem and the line that starts Flaude again, from package.json (lib/about.js).
const ABOUT = aboutOf();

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
 * @param {{locate:Function}} [opts.where] where a terminal's claude is on the desktop (lib/hyprwhere.js), replaced in tests
 * @param {{walled:boolean, roots:string[]}} [opts.fileWall] where a test copy may read and write files (lib/fileroutes.js)
 * @param {{walled:boolean, roots:string[], parent?:string}} [opts.newProjects] where 開新的 may make a project folder, and a parent instead of the derived one
 * @param {number} [opts.fleetMs] how often the sessions running outside Flaude are looked at
 * @param {string} [opts.claudeJson] Claude Code's ~/.claude.json, where it keeps the limits it last fetched; none, none read
 * @param {object} [opts.update] updating itself (lib/updater.js): {root, url, supervised, restart, times}; none, never
 * @returns {{handler:(req, res)=>void, close:()=>void, ready:Promise<void>}}
 */
function create(opts) {
  const publicDir = opts.publicDir || path.join(__dirname, 'public');
  const store = createStore(opts.dataDir);
  const homeDir = opts.homeDir || os.homedir();
  // Chat conversations run in their own empty folder, so no project's CLAUDE.md or settings come along.
  const chatDir = path.join(opts.dataDir, 'chat');
  fs.mkdirSync(chatDir, { recursive: true });
  const check = opts.checkClaude || (() => checkClaude({ ...process.env, ...accounts.ready(accounts.current()) }));
  // Which newer flags the installed claude knows; a test's stand-in is not asked.
  if (!opts.spawnClaude && !opts.checkClaude) learnFlags();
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
  let tried = null;
  let door = null;
  let files = null;
  let actions = null;
  let siteTool = null;
  let cruise = null;
  let phone = null;
  function emit(type, data) {
    // A turn that begins in a work tile: the action system notes the project's state (lib/actiontool.js).
    if (actions) actions.onEvent(type, data);
    // A userscript Flaude gave LocalMonkey changed on disk: LocalMonkey gets it, then its site tile reloads.
    if (type === 'file' && siteTool) siteTool.changed(data.path).catch(() => {});
    // The files open in tiles are watched while they are open (lib/fileroutes.js).
    if (type === 'workspace' && files) files.sync(Object.values(data.files || {}).map((one) => one.path));
    const frame = `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`;
    clients.forEach((res) => res.write(frame));
    if (today && type !== 'day') today.onEvent(type, data);
    if (tried) tried.onEvent(type, data);
    // Other programs hear of it through the door, in the door's own few events.
    if (door) door.onEvent(type, data);
    if (phone) phone.onEvent(type, data);
    // One in the summary of 巡航 was answered, opened or went to work: the summary follows.
    if (cruise && type === 'conv') cruise.changed();
  }

  // A model out of quota is saved, and the bar hears until when (public/limitbar.js).
  const others = createOthers({ emit, timeoutMs: opts.askTimeoutMs, resting: store.loadRest(),
    onRest: (resting) => { store.saveRest(resting); emit('rests', Object.fromEntries(Object.entries(resting).map(([name, rest]) => [name, rest.until]))); } });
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
  // The Site tool (lib/sitetool.js): a userscript for a site he visits, given to his LocalMonkey and looked at.
  const ownSites = createOwnSites(opts.dataDir);
  const monkey = createMonkey({ dataDir: opts.dataDir, outbound: opts.monkeyOutbound || createOutbound(opts.dataDir) });
  siteTool = createSiteTool({ monkey, ownSites,
    scriptsRoot: () => newParent(), look: (call) => lookTool.call(call), openSite: (conv, file, site) => workspace.openSite(conv, file, site),
    attach: (conv, tool, fields) => workspace.attachHtml(conv, tool, fields), convOf: htmlTool.convOf, emit, ownPort: opts.port });
  // The Sift tool (lib/sift.js): the model on this machine picks lines out of long files. A test's stand-in asks for none.
  const localModel = opts.localModel || createLocalModel();
  const sift = createSift({ model: localModel, convOf: htmlTool.convOf, folderOf: (conv) => workspace.workFolder(conv) });
  const lookLocal = opts.localModel || (!opts.spawnClaude && !opts.checkClaude) ? () => localModel.look() : () => undefined;
  lookLocal();
  const localTimer = setInterval(lookLocal, LOCAL_LOOK_MS);
  localTimer.unref();
  // The page may frame one origin besides its own: a configured LocalMonkey's proxy (never its admin), for site tiles.
  const frameSrc = () => monkey.frameOrigin();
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
    // The actions (Actions, Act, Keep) are for work in a project: a chat changes nothing, so it is not given them.
    const server = { type: 'stdio', command: process.execPath, args: [HTMLMCP],
      env: { FLAUDE_TOOL_URL: `http://127.0.0.1:${opts.port}/tool/html`, FLAUDE_LOOK_URL: `http://127.0.0.1:${opts.port}/tool/look`,
        FLAUDE_SITE_URL: `http://127.0.0.1:${opts.port}/tool/site`, FLAUDE_TOOL_KEY: key,
        ...(how.lean || !localModel.name() ? {} : { FLAUDE_SIFT_URL: `http://127.0.0.1:${opts.port}/tool/sift` }),
        ...(how.lean ? {} : { FLAUDE_ACT_URL: `http://127.0.0.1:${opts.port}/tool/act` }) } };
    fs.mkdirSync(toolDir, { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ mcpServers: { flaude: server } }), { mode: 0o600 });
    const done = () => { htmlTool.release(key); try { fs.rmSync(file, { force: true }); } catch { /* already gone */ } };
    return { how: { ...how, mcpConfig: file, onExit: (...args) => { done(); how.onExit(...args); } }, done };
  }

  // How many claude processes run on each account: one in use is not taken away under them.
  let inUseBy = {};
  const countOn = (id, by) => { inUseBy = { ...inUseBy, [id]: (inUseBy[id] || 0) + by }; };

  // Copies of a project to try something in (lib/tries.js); a claude in one gets that copy's rules.
  const tries = createTries({ dataDir: opts.dataDir });

  function startWith(how) {
    const promptFile = how.lean ? chatPrompt : WORK_PROMPT_FILE;
    const tooled = withTools(promptFile ? { ...how, promptFile } : how);
    // What an account no longer in use says of its limits is not the bar's any more.
    const account = how.account || MAIN;
    const onRow = (row) => { if (row.type !== 'rate_limit_event' || account === accounts.current()) how.onRow(row); };
    const onExit = (...args) => { countOn(account, -1); tooled.how.onExit(...args); };
    try {
      const proc = startClaude({ ...tooled.how, onRow, onExit, accountEnv: { ...accounts.ready(account), ...(how.hands ? HANDS_ENV : {}) }, ...(how.hands ? { agents: HANDS_FILE } : {}), settings: tries.settingsFor(how.cwd) || checks.selfSettings(how.cwd), effort: how.lean ? '' : checks.effortFor(how.cwd) });
      countOn(account, 1);
      return proc;
    } catch (err) { tooled.done(); throw err; }
  }

  // A terminal's claude says where its window is: the desktop's workspace and screen (Hyprland only).
  const where = opts.where || createHyprWhere();
  async function withWhere(list) {
    const pidOf = (row) => (row.kind === 'session' && row.live ? row.pid : row.outside) || 0;
    const found = await where.locate(list.rows.map(pidOf)).catch(() => ({}));
    return { ...list, rows: list.rows.map((row) => (found[pidOf(row)] ? { ...row, where: found[pidOf(row)] } : row)) };
  }

  // The person's accounts (lib/accounts.js), and the limits of each: the bar shows those of the one in use.
  const accounts = opts.accounts || createAccounts({ dataDir: opts.dataDir, onChange: () => accountsChanged(),
    // A test's stand-in for claude has no login to ask about, and shares nothing of the person's own folder.
    ...(opts.spawnClaude || opts.checkClaude ? { status: async () => null, login: () => false, mainDir: path.join(opts.dataDir, 'claude'), mainJson: path.join(opts.dataDir, 'claude', '.claude.json') } : {}) });
  const limitsKeep = createLimitsByAccount({ accounts, main: createLimitsKeep({ dataDir: opts.dataDir, claudeJson: opts.claudeJson || '', notesFile: opts.notesFile || '' }),
    other: (id) => createLimitsKeep({ dataDir: path.join(opts.dataDir, 'accountlimits', id), claudeJson: path.join(opts.dataDir, 'accounts', id, '.claude.json'), notesFile: '' }) });
  const accountRoutes = createAccountRoutes({ accounts, limits: limitsKeep.of, busy: (id) => (inUseBy[id] || 0) > 0 });
  function accountsChanged() {
    // Only that it changed: a paired phone hears this too, and the names are the desk's (GET /api/accounts).
    emit('accounts', {});
    emit('limits', limitsKeep.current());
  }
  const workspace = createWorkspace({
    // The Claude app's address of a session it opened here (lib/termsay.js): the phone offers it to answer there.
    appLinkOf,
    spawnClaude: startWith,
    beforeRound: (id) => (actions ? actions.ready(id) : undefined),
    // 存檔: an answer written into <data>/docs (lib/answerkeep.js).
    keepAnswer: (doc) => saveAnswerFile(opts.dataDir, doc),
    dropRenders: (ids) => { renders.drop(ids); shots.drop(ids); },
    emit,
    store,
    others,
    sessions: walled ? walledSessions(realSessions, (sessionId) => owns(sessionId)) : realSessions,
    running,
    takeover: walled ? NO_TAKEOVER : opts.takeover || createTakeover({ running }),
    // The subscription's limits, kept across restarts; Claude Code's own file is read by the main copy only.
    limitsKeep,
    accounts,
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
  const projects = opts.projects || createProjects({ exclude: [chatDir, tries.dir], home: homeDir, nearby: true });
  // Checks spend the chosen account and no other: its limits stop them, not those of the one the tiles went on to.
  const checkLimits = () => ({ ...(limitsKeep.of(accounts.chosen()) || { windows: [] }), rest: accounts.restOf(accounts.chosen()) });
  // 健檢 (lib/checks.js): checks ordered on projects, run a few at a time out of sight.
  const checks = createChecks({ workspace, projects, dataDir: opts.dataDir, limits: checkLimits, checkFolder: (cwd) => checkCwd({ cwd }) });
  // 全收 (lib/harvest.js): every check report done is taken, and the projects are pushed one after another.
  // The 文章牆: the blog's articles, read off its history (lib/articles.js).
  const articles = createArticles({ blogDir: opts.blogDir || BLOG_DIR });
  const harvest = createHarvest({ workspace, rowsNow: checks.rowsNow, siteDir: SITE_DIR, selfDir: __dirname, dataDir: opts.dataDir, push: opts.push, labelOf });
  // The action system (lib/actionroutes.js): a kept change run again on a project Flaude knows, and its ledger.
  actions = createActionRoutes({ dataDir: opts.dataDir, convOf: htmlTool.convOf, attach: (conv, tool, fields) => workspace.attachHtml(conv, tool, fields),
    folderOf: (id) => workspace.workFolder(id), folders: () => workspace.summaries().filter((one) => !one.chat && one.cwd).map((one) => one.cwd), projects,
    replay: { newProject: async (name) => makeProjectFolder({ parent: await newParent(), name, gate: newGate, makeParent: true }), openTile: (cwd) => workspace.newTile({ cwd }), closeTile: (id) => workspace.close(id), allows: (file) => newGate.allows(file) },
    thread: workspace.thread, ...(opts.actionStarters ? { starters: opts.actionStarters } : {}), ...(opts.actionRunner ? { runner: opts.actionRunner } : {}) });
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
  tried = createTryRoutes({ workspace, today, tries, setupError });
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
  // An account whose limit is back is used again: the bar hears of it.
  const accountTick = setInterval(() => accounts.tick(), ACCOUNT_MS);
  accountTick.unref();
  if (accounts.many()) accounts.refresh().catch(() => undefined);
  const timekeeper = setInterval(() => { if (worklog && clients.length > 0) worklog.scan(); }, TIME_SCAN_MS);
  timekeeper.unref();
  if (worklog) worklog.scan();
  heartbeat.unref();

  // The page is what its files held when this server started (lib/page.js); a tab with another stamp loads itself again.
  const page = loadPage(publicDir, PAGE_FILES);
  const snapshot = () => ({ ...workspace.snapshot(), day: today.bar(), stamp: page.stamp, about: ABOUT, update: updates.view(), cruise: cruise.view(), paired: phone.count() });

  // What is installed on this desk (lib/installed.js): its status is asked only while a page is open.
  const installed = createInstalledRoutes({ dataDir: opts.dataDir, emit, pagesOpen: () => clients.length > 0 });
  // File tiles: a test copy reads and writes only inside its own area (server.js says which), as it touches no session of his.
  // Not opts.files: that is the @ completion's file finder (lib/files.js), replaced in tests.
  const fileWall = opts.fileWall || { walled: false, roots: [] };
  const newWall = opts.newProjects || { walled: false, roots: [] };
  const newGate = createGate({ walled: newWall.walled === true, roots: newWall.roots || [] });
  // A phone paired with this desk (lib/phone.js); its own port only when <data>/remote.json turned it on (server.js read it).
  const voice = opts.voice || createVoice();
  const termSay = createTermSay({ holder: (target) => workspace.heldOutside(target) });
  phone = createPhone({ dataDir: opts.dataDir, config: opts.remote, emit, projects: () => projects.list(), dispatch, knock: opts.knock,
    page: (res, pathname) => serveStatic(res, page, pathname), bodyCap: (pathname) => BIG[pathname] });
  // Flaude's own secret files never go to the page, whatever the wall says.
  const hidden = [path.join(opts.dataDir, SECRETS), path.join(opts.dataDir, DOOR_TOKEN), ...phone.secretFiles];
  // The file manager (Alt+X): every project on the list, not just the latest few; a test copy sees only its own area.
  const manager = opts.manager || createManager({ walled: fileWall.walled === true, roots: fileWall.roots || [], dataDir: opts.dataDir,
    projects: opts.projects || createProjects({ dir: opts.transcriptsDir || undefined, exclude: [chatDir, tries.dir], home: homeDir, nearby: true, limit: 1000,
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
  // Flaude updating itself (lib/updater.js): only when server.js says this copy may, and only when nobody would notice.
  const updates = createUpdateRoutes({ update: opts.update || null, dataDir: opts.dataDir, emit, busy });
  // 巡航 (lib/cruise.js): tiles whose work is over are put away, with a summary; the small model runs on the account in use.
  cruise = createCruise({ workspace, dataDir: opts.dataDir, onChange: (view) => { workspace.setCruised(marksOf(view)); emit('cruise', view); }, drafted: updates.drafted, ...optional('now'),
    ask: opts.cruiseAsk || ((prompt, model) => askOnce({ start: startWith, cwd: chatDir, prompt, model, unkept: true, account: accounts.current() })) });
  // What it made of each before the restart is on the rows from the start.
  cruise.changed();
  // 回報問題 (lib/report.js): the draft only; the person sends it from GitHub's own page.
  const reports = createReportRoutes({ root: __dirname, dataDir: opts.dataDir, chatDir, url: sourceOf({}, require('./package.json')), start: startClaude,
    setup: () => setup, projects: () => projects.list(), issues: ABOUT.issues, ...optional('reportAsk'), ...optional('reportVersion') });
  function rest(res, body) {
    if (body.off === true) { restingUntil = 0; emit('resting', { on: false }); return sendJson(res, 200, { ok: true }); }
    const now = busy();
    if (now.convs.length > 0) return sendJson(res, 409, { ok: false, ...now });
    restingUntil = Date.now() + HOLD_MS;
    // The open pages hear it before the stop comes, so being cut off is no surprise to them.
    emit('resting', { on: true });
    return sendJson(res, 200, { ok: true });
  }

  // Sessions in a terminal are read from Claude Code's own files; with no page open, a look now and then is enough.
  let looks = 0;
  const fleet = setInterval(() => {
    looks += 1;
    if (clients.length > 0 || looks % FLEET_AWAY === 0) workspace.tick();
  }, opts.fleetMs || FLEET_MS);
  fleet.unref();

  function openEvents(req, res, said, pageId) {
    stamps = stamps.concat({ res, stamp: STAMP.test(said || '') ? said : '' });
    res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
    // A page that lost this Flaude to a restart tries again this soon (a browser's own wait is some three seconds).
    res.write(`retry: 500\nevent: snapshot\ndata: ${JSON.stringify(snapshot())}\n\n`);
    clients = clients.concat(res);
    // A page has found this Flaude: later starts no longer open the browser (lib/startup.js).
    markSeen(opts.dataDir);
    req.on('close', () => {
      clients = clients.filter((other) => other !== res);
      stamps = stamps.filter((one) => one.res !== res);
      if (PAGE_ID.test(pageId || '')) updates.pageGone(pageId);
      // With no page left, nobody is looking: answers that come in from now on are unread.
      workspace.setWatched(clients.length > 0);
    });
    installed.poll().catch(() => {});
    // Reloading the page is how a beginner says "I installed it / I logged in, look again".
    if (setup !== 'ok') refreshSetup();
  }

  /**
   * A file sent from the phone to talk about: kept in the data folder under its own name with the time in front,
   * and its path given back, for the sentence to name so Claude reads it there.
   */
  const UPLOAD_MAX = 25 * 1024 * 1024;
  function upload(res, body) {
    const name = typeof body.name === 'string' ? path.basename(body.name).replace(/[\u0000-\u001f<>:"|?*\\/]/g, '_').trim().slice(-120) : '';
    if (!name || /^\.+$/.test(name)) return sendJson(res, 400, { error: '檔名不對' });
    if (typeof body.data !== 'string' || !/^[A-Za-z0-9+/]*={0,2}$/.test(body.data)) return sendJson(res, 400, { error: '檔案內容不對' });
    const bytes = Buffer.from(body.data, 'base64');
    if (!bytes.length) return sendJson(res, 400, { error: '檔案是空的' });
    if (bytes.length > UPLOAD_MAX) return sendJson(res, 413, { error: '檔案太大（最多 25 MB）' });
    const dir = path.join(opts.dataDir, 'uploads');
    const stamp = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
    const file = path.join(dir, `${stamp}-${name}`);
    try {
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(file, bytes, { flag: 'wx' });
    } catch (err) { return sendJson(res, 500, { error: `存不下來：${err.code || err.message}` }); }
    return sendJson(res, 200, { path: file, size: bytes.length });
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
    // fromPhone: set by the phone's port only (lib/remote.js); the desk shows the sentence came from the phone.
    const sent = await workspace.send(target.value, { ...checked.value, images: images.value, ...(body.fromPhone === true ? { phone: true } : {}) });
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
    const sent = await workspace.resend(body.conv, body.item);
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
    return toProject(res, body, (to) => workspace.handoff(to.id, to.cwd, { back: to.back }));
  }

  /** A 交給 card pressed (lib/handcard.js): work in the project it names, or the one picked, begins with its words. Only on his own press. */
  async function handCard(res, body) {
    if (body.typed !== true) return sendJson(res, 403, { error: '要自己按才會開工' });
    const card = checkHandCard(body);
    if (!card.ok) return sendJson(res, 400, { error: card.error });
    if (typeof body.project !== 'string' && typeof body.cwd !== 'string') return sendJson(res, 400, { error: '沒有資料夾' });
    // Work starts there at once: of two folders with that name he says which.
    const cwd = typeof body.project === 'string' ? oneProject(await projects.list().catch(() => []), body.project) : body.cwd;
    if (!cwd) return sendJson(res, 409, { error: '這台電腦沒有這個專案，或有好幾個同名的，請從清單選', unknown: true });
    return toProject(res, { id: body.id, cwd }, (to) => workspace.handCard({ ...card.value, id: to.id, cwd: to.cwd }));
  }

  /** What is carried to a project, once the project and Claude Code are there. */
  async function toProject(res, body, go) {
    // A project by name (the button under a chat's answer): only one on this machine's list of projects.
    const named = typeof body.project === 'string' ? projectNamed(await projects.list().catch(() => []), body.project) : null;
    if (named === '') return sendJson(res, 409, { error: '這個名字不在這台電腦的專案清單裡，請從清單選', unknown: true });
    const checked = checkCarry(named ? { id: body.id, cwd: named } : body);
    if (!checked.ok) return sendJson(res, 400, { error: checked.error });
    const status = setup === 'ok' ? 'ok' : await refreshSetup();
    if (status !== 'ok') return sendJson(res, 409, { error: SETUP_HELP[status] || 'Claude Code 還沒準備好' });
    const made = await go(checked.value);
    return made.error ? sendJson(res, 409, { error: made.error }) : sendJson(res, 200, { id: made.id });
  }

  /**
   * Where 開新的 makes a project: given (a test copy's), or where most of his projects are; on a machine with
   * no project yet, a usual projects folder under home (lib/newproject.js), so a first project can be made.
   */
  const newParent = async () => newWall.parent || commonParent(await projects.list().catch(() => [])) || firstParent(homeDir);

  /**
   * 開新的: an empty folder under the name he typed, then the hand-off there. Only on his own Enter (the typed
   * proof the `!` line uses); an existing folder is not touched but offered instead.
   */
  async function carryToNew(res, body) {
    if (body.typed !== true) return sendJson(res, 403, { error: '要自己按 Enter 才會建資料夾' });
    if (!checkTarget({ id: body.id }).ok) return sendJson(res, 400, { error: '對話代號不對' });
    const made = makeProjectFolder({ parent: await newParent(), name: body.create, gate: newGate, makeParent: true });
    if (made.exists) return sendJson(res, 409, { error: made.error, exists: true, path: made.path });
    if (!made.ok) return sendJson(res, made.bad ? 400 : 409, { error: made.error, bad: made.bad === true });
    return carry(res, { id: body.id, cwd: made.path });
  }

  function newTile(res, body) {
    if (body.create !== undefined) return newFolderTile(res, body);
    if (body.cwd === undefined) return sendJson(res, 200, { id: workspace.newTile({ work: body.work === true }) });
    const checked = checkCwd(body);
    if (!checked.ok) return sendJson(res, 400, { error: checked.error });
    // A Flaude workspace (1 to 9) to put it on, chosen on the phone; none: the one on show.
    const space = body.space === undefined ? null : checkSpace({ n: body.space });
    if (space && !space.ok) return sendJson(res, 400, { error: space.error });
    return sendJson(res, 200, { id: workspace.newTile({ cwd: checked.value, space: space ? space.value : 0 }) });
  }

  /**
   * Alt+Shift+Enter's 開新專案: an empty folder under the name he typed, and a work tile in it. Only on his own
   * Enter, as 開新的 from a chat; an existing folder is not touched but offered instead.
   */
  async function newFolderTile(res, body) {
    if (body.typed !== true) return sendJson(res, 403, { error: '要自己按 Enter 才會建資料夾' });
    const made = makeProjectFolder({ parent: await newParent(), name: body.create, gate: newGate, makeParent: true });
    if (made.exists) return sendJson(res, 409, { error: made.error, exists: true, path: made.path });
    if (!made.ok) return sendJson(res, made.bad ? 400 : 409, { error: made.error, bad: made.bad === true });
    return sendJson(res, 200, { id: workspace.newTile({ cwd: made.path }) });
  }

  /** The routes that take one conversation (or session) and do one thing with it. */
  async function onTarget(res, body, act) {
    const target = checkTarget(body);
    if (!target.ok) return sendJson(res, 400, { error: target.error });
    const done = await act(target.value);
    if (done && done.error) return sendJson(res, 404, { error: done.error });
    return done === false ? sendJson(res, 404, { error: '找不到這場對話' }) : sendJson(res, 200, done === true ? { ok: true } : done);
  }

  /** 好，交給它做完 in a work tile: the work goes on in a tile beside it (lib/job.js). */
  async function handOver(res, body) {
    const target = checkTarget(body);
    const checked = checkSend(body, others.names());
    const bad = [target, checked].find((one) => !one.ok);
    if (bad) return sendJson(res, 400, { error: bad.error });
    const status = setup === 'ok' ? 'ok' : await refreshSetup();
    if (status !== 'ok') return sendJson(res, 409, { error: SETUP_HELP[status] || 'Claude Code 還沒準備好' });
    const made = await workspace.handOver(target.value, { ...checked.value, images: [] });
    return made.error ? sendJson(res, 409, { error: made.error }) : sendJson(res, 200, made);
  }

  /** 收下, 結束 or 否決 on a piece of work handed over (lib/job.js). */
  function jobAct(res, body) {
    const checked = checkJobAct(body);
    if (!checked.ok) return sendJson(res, 400, { error: checked.error });
    return onTarget(res, body, (id) => workspace.jobAct(id, checked.value.act, checked.value.index));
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
  /** What a site's page handed over (public/sitetile.js), saved into <data>/docs on his key: as text, with where it came from. */
  function keepTaken(res, body) {
    if (body.typed !== true) return sendJson(res, 403, { error: '要自己按才會存' });
    let host = '';
    try { host = new URL(String(body.url)).host; } catch { host = ''; }
    if (!host || typeof body.text !== 'string' || !body.text.trim() || body.text.length > TAKE_MAX) return sendJson(res, 400, { error: '內容不對或太大' });
    return sendJson(res, 200, { path: saveAnswerFile(opts.dataDir, { text: body.text, question: `${host} 交過來的`, project: host, at: new Date() }) });
  }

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

  /** A POST from the desk's own page: the phone's mark is never taken from it. */
  async function postLocal(req, res, pathname) {
    if (!String(req.headers['content-type'] || '').startsWith('application/json')) return sendJson(res, 415, { error: '只收 JSON' });
    const { fromPhone, ...body } = await readJson(req, BIG[pathname]);
    return post(res, pathname, body);
  }

  async function post(res, pathname, body) {
    if (pathname === '/api/rest') return rest(res, body);
    const switched = accountRoutes.post(pathname, body);
    if (switched) return sendJson(res, switched.status, switched.json);
    const paired = phone.handle('POST', pathname, body);
    if (paired) return sendJson(res, paired.status, paired.json);
    const reported = reports.post(pathname, body);
    if (reported) { const made = await reported; return sendJson(res, made.status, made.json); }
    const updated = await updates.post(pathname, body);
    if (updated) return sendJson(res, updated.status, updated.json);
    const acted = actions.post(pathname, body);
    if (acted) { const made = await acted; return sendJson(res, made.status, made.json); }
    if (pathname === '/tool/html') return toolCall(res, body);
    if (pathname === '/tool/look') return lookCall(res, body);
    if (pathname === '/tool/site') return siteCall(res, body);
    if (pathname === '/tool/sift') return siftCall(res, body);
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
    const tries = await tried.post(pathname, body);
    if (tries) return sendJson(res, tries.status, tries.json);
    if (pathname === '/api/send') return send(res, body);
    if (pathname === '/api/upload') return upload(res, body);
    // Said into the phone: the words of a recording (lib/voice.js).
    if (pathname === '/api/voice') return voice.words(body).then((done) => sendJson(res, done.ok ? 200 : 422, done.ok ? { text: done.text } : { error: done.error }));
    // A conversation running in a terminal (tmux): the words typed into it there (lib/termsay.js).
    if (pathname === '/api/termsay') return termSay.say(String(body.id || ''), body.text).then((done) => sendJson(res, done.ok ? 200 : 409, done));
    if (pathname === '/api/termstop') return termSay.stop(String(body.id || '')).then((done) => sendJson(res, done.ok ? 200 : 409, done));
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
    if (pathname === '/api/job') return jobAct(res, body);
    if (pathname === '/api/checks') return checks.order({ cwds: body.cwds, kinds: body.kinds, front: body.front === true }).then((done) => sendJson(res, done.error ? 400 : 200, done));
    if (pathname === '/api/checks/burn') return checks.setBurn({ on: body.on === true }).then((done) => sendJson(res, 200, done));
    if (pathname === '/api/checks/patrol') return checks.setPatrol({ on: body.on === true }).then((done) => sendJson(res, 200, done));
    if (pathname === '/api/checks/pin') return checks.pin({ cwd: body.cwd, on: body.on === true }).then((done) => sendJson(res, done.error ? 400 : 200, done));
    if (pathname === '/api/checks/harvest') return Promise.resolve(Number.isInteger(body.todoDone) ? harvest.doneTodo(body.todoDone) : body.watch === false ? harvest.stopWatch() : body.go === true ? harvest.run() : harvest.preview()).then((done) => sendJson(res, done.error ? 400 : 200, done));
    if (pathname === '/api/checks/cancel') return checks.cancel({ cwd: String(body.cwd || '') }).then((done) => sendJson(res, 200, done));
    if (pathname === '/api/cruise') return sendJson(res, 200, cruise.set(body.on === true));
    if (pathname === '/api/cruise/now') return cruise.go({ all: true }).then((done) => sendJson(res, done.error ? 500 : 200, done));
    if (pathname === '/api/handover') return handOver(res, body);
    if (pathname === '/api/rename') return rename(res, body);
    if (pathname === '/api/layout') return layout(res, body);
    if (pathname === '/api/motion') return motion(res, body);
    if (pathname === '/api/space') return space(res, body);
    if (pathname === '/api/move') return move(res, body);
    if (pathname === '/api/mode') return mode(res, body);
    if (pathname === '/api/sizes') return sizes(res, body);
    if (pathname === '/api/blockedit') return blockEdit(res, body);
    if (pathname === '/api/saveanswer') return saveAnswer(res, body);
    if (pathname === '/api/site/keep') return keepTaken(res, body);
    if (pathname === '/api/space/name') return spaceName(res, body);
    if (pathname === '/api/handoff') return carry(res, body);
    if (pathname === '/api/handcard') return handCard(res, body);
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

  async function peek(res, id, rounds) {
    if (!checkTarget({ id }).ok) { sendJson(res, 400, { error: '對話代號不對' }); return; }
    sendJson(res, 200, await workspace.peek(id, { rounds: Math.max(1, Math.min(20, Number(rounds) || 1)) }));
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

  /** A call of the Site tool: answered when LocalMonkey has the script and Look has seen the site with it. */
  async function siteCall(res, body) {
    const done = await siteTool.call({ key: body.key, toolUseId: body.toolUseId, args: body.args });
    return done.status === 403 ? sendJson(res, 403, { error: 'unknown key' }) : sendJson(res, 200, done.result);
  }

  /** A call of the Sift tool: answered when the local model has read the file, or as much as there was time for. */
  async function siftCall(res, body) {
    const done = await sift.call({ key: body.key, args: body.args });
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
    if (pathname === '/api/devices') { sendJson(res, 200, phone.handle('GET', pathname, {}).json); return Promise.resolve(); }
    if (pathname === '/api/list') return workspace.list().then(withWhere).then((list) => sendJson(res, 200, list));
    // The 背景 panel: the conversations that are doing something or kept going, and the rest of the machine.
    if (pathname === '/api/background') {
      return Promise.all([workspace.list(), background.list()]).then(([list, found]) => sendJson(res, 200, {
        claude: list.rows.filter((row) => row.unreadAt > 0 || ['chat', 'relay', 'pack'].includes(row.mode) || row.kept || row.live || row.outside),
        ...found }));
    }
    if (pathname === '/api/accounts') return accountRoutes.get().then((json) => sendJson(res, 200, json));
    if (pathname === '/api/checks') return checks.list().then((list) => sendJson(res, 200, { ...list, harvest: harvest.state() }));
    if (pathname === '/api/checks/harvest') return Promise.resolve(sendJson(res, 200, harvest.state()));
    if (pathname === '/api/checks/articles') return articles().then((list) => sendJson(res, 200, { articles: list }));
    if (pathname === '/api/peek') return peek(res, searchParams.get('id') || '', searchParams.get('rounds'));
    if (pathname === '/api/carries') return carries(res, searchParams.get('id') || '');
    if (pathname === '/api/newproject') return newParent().then((parent) => sendJson(res, 200, { parent, sep: path.sep, home: homeDir }));
    // A folder typed in the picker: whether it is there, before Enter goes anywhere with it.
    if (pathname === '/api/isfolder') { const checked = checkCwd({ cwd: searchParams.get('path') || '' }); sendJson(res, 200, checked.ok ? { ok: true } : { ok: false, error: checked.error }); return Promise.resolve(); }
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
    const acted = actions.get(pathname, searchParams);
    if (acted) return acted.then((made) => sendJson(res, made.status, made.json));
    const fitted = installed.get((status, json) => sendJson(res, status, json), pathname);
    if (fitted) return fitted;
    const worked = work.get(res, url);
    if (worked) return worked;
    if (pathname === '/api/day') return day.handle('GET', pathname, searchParams).then((made) => sendJson(res, made.status, made.json));
    if (pathname.startsWith('/api/time')) return time.handle(pathname, searchParams).then((made) => sendJson(res, made.status, made.json));
    if (!serveStatic(res, page, pathname, frameSrc())) sendJson(res, 404, { error: '沒有這一頁' });
    return Promise.resolve();
  }

  function handler(req, res) {
    if (!isLocalRequest(req)) { sendJson(res, 403, { error: '只收本機的請求' }); return; }
    dispatch(req, res, new URL(req.url, 'http://127.0.0.1'));
  }

  /** @param {{body?:object}} [phone] a phone's request (lib/remote.js), a POST's body already read and let through; never the door */
  function dispatch(req, res, url, phone) {
    const fail = (err) => { if (!res.headersSent) sendJson(res, 400, { error: err.message }); };
    if (req.method === 'POST' && BEGINS_WORK.test(url.pathname)) noted(res, url.pathname);
    if (req.method === 'POST' && resting() && BEGINS_WORK.test(url.pathname)) { sendJson(res, 503, { error: 'Flaude 正在重新啟動，這句話還沒送出，等它回來再送一次', restarting: true }); return; }
    if (!phone && door.handle(req, res, url)) return;
    if (req.method === 'GET' && url.pathname === '/events') { openEvents(req, res, url.searchParams.get('stamp'), url.searchParams.get('page')); return; }
    if (req.method === 'GET' && files.get(req, res, url, (status, json) => sendJson(res, status, json))) return;
    if (req.method === 'GET') { get(res, url).catch(fail); return; }
    if (req.method === 'POST') { (phone ? post(res, url.pathname, phone.body) : postLocal(req, res, url.pathname)).catch(fail); return; }
    sendJson(res, 404, { error: '沒有這一頁' });
  }

  function close() {
    clearInterval(heartbeat);
    clearInterval(timekeeper);
    clearInterval(fleet);
    clearInterval(naming);
    clearTimeout(firstNaming);
    clearInterval(accountTick);
    accounts.close();
    clearInterval(localTimer);
    cruise.stop();
    workspace.shutdown();
    checks.stop();
    harvest.stop();
    headless.stop();
    installed.close();
    files.close();
    door.close();
    updates.close();
    actions.close();
    clients.forEach((res) => res.end());
    clients = [];
  }

  return { handler, close, ready, remote: phone.handler };
}

module.exports = { create };
