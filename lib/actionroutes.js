/**
 * The action system's routes (lib/actiontool.js does the work): the tool calls of a claude process's MCP server
 * (/tool/act, by its key), the library and a project's ledger to read, and the tile's line (lib/actionpage.js): a
 * sentence that is plainly one kept action is run with no turn, on the person's own Enter, and can be taken
 * back. No route takes an action's code: an action is kept by Claude's Keep tool, through its gate, or written
 * by hand into the data folder.
 */
const fs = require('fs');
const path = require('path');
const { createActions } = require('./actions');
const { createLedger } = require('./ledger');
const { createSnaps } = require('./gitsnap');
const { createRunner } = require('./actionrun');
const { createActionTool } = require('./actiontool');
const { createActionPage } = require('./actionpage');
const { createLibrary } = require('./library');
const { createReplayPage } = require('./replaypage');
const { isConvId } = require('./http');

// No folder is no folder: the real path of '' would be wherever this process was started.
const realOf = (dir) => { if (!dir) return ''; try { return fs.realpathSync(dir); } catch { return ''; } };
// With no thread to write into (some tests), a card goes nowhere.
const NO_THREAD = { card: () => '', patch: () => false, item: () => null };
const sameDir = (a, b) => Boolean(a) && Boolean(b) && (process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b);

/**
 * @param {object} deps
 * @param {string} deps.dataDir  @param {(key:string)=>string|undefined} deps.convOf  @param {Function} deps.attach
 * @param {(conv:string)=>string} deps.folderOf a work conversation's folder, '' for a chat
 * @param {()=>string[]} deps.folders the folders of the work conversations Flaude holds
 * @param {{list:()=>Promise<Array<{cwd:string, home?:boolean}>>}} deps.projects the machine's list of projects
 * @param {object} [deps.thread] the conversations' threads, for the card of a run from the line (lib/actionpage.js)
 * @param {{newProject:Function, openTile:Function, closeTile?:Function, allows?:Function}} [deps.replay] how a replayed project's folder is made, opened and removed
 * @param {string} [deps.starters] [deps.runner] replaced in tests
 */
function createActionRoutes({ dataDir, convOf, attach, folderOf, folders, projects, starters, runner = createRunner(), thread = NO_THREAD, readyMs, replay: replayDeps = null }) {
  const library = createActions({ dataDir, ...(starters ? { starters } : {}) });
  const ledger = createLedger({ dataDir });
  const snaps = createSnaps({ dataDir });

  /** A project Flaude already knows: a folder one of its work conversations is in, or one on the list of projects. */
  async function known(dir) {
    if (folders().some((one) => sameDir(realOf(one), dir))) return true;
    const rows = await projects.list().catch(() => []);
    return rows.some((row) => !row.home && sameDir(realOf(row.cwd), dir));
  }

  // The page's half (lib/actionpage.js) is made after the tool it uses; the tool's one word to it goes through here.
  let page = null;
  const tool = createActionTool({ library, ledger, snaps, runner, convOf, attach, folderOf, known, onRepeat: (conv, what) => { if (page) page.offer(conv, what); }, ...(readyMs ? { readyMs } : {}) });
  page = createActionPage({ tool, library, ledger, folderOf, thread });
  // Replay (lib/replaypage.js): only where the app says how a project folder is made and opened.
  const projectLibrary = createLibrary({ dataDir });
  const replay = replayDeps ? createReplayPage({ library: projectLibrary, ledger, thread, folderOf, tool, ...replayDeps }) : null;
  // Asked without waiting: a sentence that is no replay must reach the actions at once (its place in the folder's line is taken on the call).
  const replayed = (pathname, body) => (!replay || !replay.wants(pathname, body) ? null : pathname === '/api/actions/line' ? replay.line(body) : replay.undo(body));

  /** The library as it is listed: what each action is, and how often it was run. */
  function listed() {
    const uses = ledger.uses();
    return library.list().map(({ runFile, ...meta }) => ({ ...meta, file: runFile, used: uses[meta.name] || 0 }));
  }

  function get(pathname, searchParams) {
    if (pathname === '/api/actions') return Promise.resolve({ status: 200, json: { actions: listed() } });
    if (pathname !== '/api/ledger') return null;
    const id = searchParams.get('id') || '';
    const dir = isConvId(id) ? folderOf(id) : '';
    if (!dir) return Promise.resolve({ status: 404, json: { error: '沒有這一格，或它不是做事的格子' } });
    return Promise.resolve({ status: 200, json: { project: path.basename(dir), lines: ledger.read(dir) } });
  }

  function post(pathname, body) {
    const again = replayed(pathname, body);
    if (again) return again.then((made) => made || page.post(pathname, body));
    const typed = page.post(pathname, body);
    if (typed) return typed;
    if (pathname !== '/tool/act') return null;
    return tool.call({ key: body.key, toolUseId: body.toolUseId, tool: body.tool, args: body.args })
      .then((done) => (done.status === 403 ? { status: 403, json: { error: 'unknown key' } } : { status: 200, json: done.result }));
  }

  return { get, post, onEvent: tool.onEvent, ready: tool.ready, idle: tool.idle, library, ledger, close: () => snaps.stop() };
}

module.exports = { createActionRoutes };
