/**
 * What survives a restart of Flaude. Plain JSON files under the data folder:
 *   workspace.json      which tiles are open, in what order, which is focused, names, what is unread
 *   convs/<id>.json     one conversation: which claude session to resume, the counters, the visible items
 *   batons/*.md         relay batons, readable
 *   state.json          the one conversation of the Flaude before tiles; read once, to carry it over
 */
const fs = require('fs');
const path = require('path');

const KEPT = ['cwd', 'chat', 'sessionId', 'started', 'turns', 'baggage', 'lastMsgId', 'era', 'blockedUntilTurn', 'baton', 'forkOf', 'permMode', 'planFrom', 'model', 'nextModel', 'working', 'items', 'startedWith', 'job', 'spent', 'told'];
const CONV_ID = /^c-[0-9a-z]{1,24}$/;

/** Something being put online when Flaude stopped (lib/trywork.js) can be asked for again. */
const notGoing = (item) => (item.states ? { states: Object.fromEntries(Object.entries(item.states).map(([i, state]) => [i, state.live === 'going' ? { ...state, live: 'no' } : state])) } : {});

/**
 * A saved conversation as it should be started from: nothing still "queued", no folder that is gone.
 * A sentence that was waiting, or that claude had not taken up, never arrived (`unsent`); the one whose
 * round was going when the server went away is `cut`. Both are offered again by the page.
 */
function clean(saved) {
  const kept = { ...Object.fromEntries(KEPT.filter((key) => key in saved).map((key) => [key, saved[key]])), working: '' };
  const never = (item) => Boolean(item.unsent || item.queued || item.unheard);
  const items = Array.isArray(kept.items)
    ? kept.items.map((item) => (item.kind === 'ask' ? { ...item, state: item.state === 'open' ? 'gone' : item.state }
      : { ...item, ...notGoing(item), queued: false, ...(item.unheard ? { unheard: false } : {}), unsent: never(item),
        ...(item.cut || (item.id === saved.working && !never(item)) ? { cut: true } : {}), ...(item.asked ? { asked: false } : {}) })) : [];
  // A chat does not run in its folder (that is only the work folder remembered beside it), so it needs no check.
  if (kept.chat === true || (typeof kept.cwd === 'string' && fs.existsSync(kept.cwd))) return { ...kept, items };
  // The folder is gone (an unplugged drive): keep what was said, start a new session in the default folder.
  const { cwd, sessionId, started, ...rest } = kept;
  return { ...rest, items };
}

function readJson(file) {
  try {
    const value = JSON.parse(fs.readFileSync(file, 'utf8'));
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
  } catch { return null; }
}

// Windows refuses to rename over a file another program has open just then (an antivirus, an indexer): a moment later it does not.
const HELD = ['EPERM', 'EACCES', 'EBUSY'];
const HELD_TRIES = 10;
const HELD_WAIT_MS = 20;

function replaceFile(from, to) {
  for (let tries = 1; ; tries += 1) {
    try { fs.renameSync(from, to); return; } catch (err) {
      if (!HELD.includes(err.code) || tries >= HELD_TRIES) throw err;
      // Saving is done in one go, without giving way to anything else: so is the wait.
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, HELD_WAIT_MS);
    }
  }
}

function writeJson(dir, file, value) {
  fs.mkdirSync(dir, { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value));
  replaceFile(tmp, file);
}

function createStore(dataDir) {
  const file = path.join(dataDir, 'state.json');
  const batonDir = path.join(dataDir, 'batons');
  const convDir = path.join(dataDir, 'convs');
  const workspaceFile = path.join(dataDir, 'workspace.json');
  const restFile = path.join(dataDir, 'rest.json');
  const convFile = (id) => {
    if (!CONV_ID.test(id)) throw new Error('conversation id is not valid');
    return path.join(convDir, `${id}.json`);
  };

  function load() {
    const saved = readJson(file);
    return saved ? clean(saved) : {};
  }

  function save(state) {
    writeJson(dataDir, file, Object.fromEntries(KEPT.map((key) => [key, state[key]])));
  }

  /**
   * The store of one conversation. A conversation that has never been saved starts from `initial`
   * (a new tile, a session opened from the list, a fork), taken as given.
   */
  function forConv(id, initial = {}) {
    const target = convFile(id);
    return {
      load: () => { const saved = readJson(target); return saved ? clean(saved) : initial; },
      save: (state) => writeJson(convDir, target, Object.fromEntries(KEPT.map((key) => [key, state[key]]))),
    };
  }

  function dropConv(id) {
    fs.rmSync(convFile(id), { force: true });
  }

  /** @returns {object|null} the saved workspace, or null on a first start */
  const loadWorkspace = () => readJson(workspaceFile);
  const saveWorkspace = (workspace) => writeJson(dataDir, workspaceFile, workspace);

  /** @returns {string} the path of the saved baton */
  function saveBaton(text, now = new Date()) {
    fs.mkdirSync(batonDir, { recursive: true });
    const pad = (n) => String(n).padStart(2, '0');
    const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}T${pad(now.getHours())}-${pad(now.getMinutes())}-${pad(now.getSeconds())}`;
    const target = path.join(batonDir, `${stamp}.md`);
    fs.writeFileSync(target, `${text}\n`);
    return target;
  }

  /** Until when each other model is left alone (it said it was out of quota). Anything else in the file is dropped. */
  function loadRest() {
    const saved = readJson(restFile);
    return Object.fromEntries(Object.entries(saved && typeof saved === 'object' ? saved : {})
      .filter(([, rest]) => rest && Number.isFinite(rest.until))
      .map(([name, rest]) => [name, { until: rest.until, guessed: rest.guessed === true }]));
  }
  const saveRest = (resting) => writeJson(dataDir, restFile, resting);

  /** One file a day for the outcome-driven day (lib/today.js): days/YYYY-MM-DD.json. */
  const dayDir = path.join(dataDir, 'days');
  const DAY = /^\d{4}-\d{2}-\d{2}$/;
  const dayFile = (date) => {
    if (!DAY.test(date)) throw new Error('date is not valid');
    return path.join(dayDir, `${date}.json`);
  };
  const loadDay = (date) => readJson(dayFile(date));
  const saveDay = (date, day) => writeJson(dayDir, dayFile(date), day);
  /** @returns {string[]} the days that have a file */
  function dayDates() {
    try { return fs.readdirSync(dayDir).filter((name) => name.endsWith('.json') && DAY.test(name.slice(0, -5))).map((name) => name.slice(0, -5)); } catch { return []; }
  }

  return { load, save, forConv, dropConv, loadWorkspace, saveWorkspace, saveBaton, loadRest, saveRest, loadDay, saveDay, dayDates, file, batonDir };
}

module.exports = { createStore, CONV_ID };
