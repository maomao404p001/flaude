/**
 * More than one Claude subscription: the first is the login Claude Code already has; every other one has a config
 * folder of its own (<data>/accounts/<id>, given to claude as CLAUDE_CONFIG_DIR) that holds nothing but its login.
 * Conversations, skills, plugins and settings are the first one's, shared, so a session begun on one account goes on
 * with another. When the one in use says its limit is spent, the next in line that is not takes over until it is back.
 * Flaude never reads a login: signing in is Claude Code's own `claude auth login`, in a window of its own.
 */
const { spawn } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { claudeEnv, findClaude, launch } = require('./claude');

const MAIN = 'main';
const ID = /^(main|a-[0-9a-f]{8})$/;
const MAX = 8;
const HOUR = 3600000;
const STATUS_MS = 20000;
const LOGIN_LOOK_MS = 3000;
const LOGIN_WAIT_MS = 10 * 60000;
// What the accounts share. Never .credentials.json: the login is the one thing each has of its own.
const SHARED_DIRS = ['projects', 'sessions', 'skills', 'commands', 'agents', 'rules', 'plugins', 'output-styles'];
const NEEDED = ['projects', 'sessions'];
const SHARED_FILES = ['settings.json', 'CLAUDE.md', 'keybindings.json'];

// The whole subscription's limit, not one model's (that is lib/pickers.js limitHop).
const SPENT = /(?:hit|reached) your (?:(?:weekly|session|usage|5-hour) )?limit|\b(?:weekly|session|usage|5-hour) limit reached/i;
// The login itself is what failed: expired, or taken back.
const SIGNED_OUT = /please run \/login|not logged in|oauth token (?:has )?(?:been )?(?:expired|revoked)|authentication_error/i;
const RESETS = /resets (?:at )?(?:([a-z]{3})[a-z]* (\d{1,2})(?:,| at)? )?(\d{1,2})(?::(\d{2}))?\s*(am|pm)/i;
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/** When "resets Dec 29, 7pm" or "resets 3:30am" is, in this machine's time (Claude Code says it in that); 0 when not said. */
function resetOf(text, now) {
  const said = RESETS.exec(String(text || ''));
  if (!said) return 0;
  const hour = (Number(said[3]) % 12) + (said[5].toLowerCase() === 'pm' ? 12 : 0);
  const minute = Number(said[4] || 0);
  const today = new Date(now);
  if (!said[1]) {
    const at = new Date(today.getFullYear(), today.getMonth(), today.getDate(), hour, minute).getTime();
    return at > now ? at : new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1, hour, minute).getTime();
  }
  const month = MONTHS.indexOf(said[1].toLowerCase());
  if (month === -1) return 0;
  const at = new Date(today.getFullYear(), month, Number(said[2]), hour, minute).getTime();
  // Said in December of a day in January.
  return at > now - 24 * HOUR ? at : new Date(today.getFullYear() + 1, month, Number(said[2]), hour, minute).getTime();
}

const isLink = (file) => { try { return fs.lstatSync(file).isSymbolicLink(); } catch { return false; } };
const changedAt = (file) => { try { return fs.statSync(file).mtimeMs; } catch { return 0; } };
const jsonOr = (file, fallback) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; } };

/** Makes an account's folder use the first account's conversations and settings. Done again before each start: it is cheap, and settings change. */
function share(dir, { mainDir, mainJson }) {
  fs.mkdirSync(dir, { recursive: true });
  // These two are made when missing: without them a conversation would be kept where nobody else finds it.
  NEEDED.forEach((name) => fs.mkdirSync(path.join(mainDir, name), { recursive: true }));
  SHARED_DIRS.forEach((name) => {
    const from = path.join(mainDir, name);
    const to = path.join(dir, name);
    // A junction on Windows: it needs no administrator, as a symbolic link would.
    try {
      if (!fs.existsSync(from)) return;
      const target = fs.realpathSync(from);
      // The folder it led to was moved: only the link is taken away, and made again.
      if (isLink(to) && (!fs.existsSync(to) || fs.realpathSync(to) !== target)) fs.unlinkSync(to);
      if (!fs.existsSync(to)) fs.symlinkSync(target, to, 'junction');
    } catch (err) {
      // Without the conversations it must not start (they would be kept apart); without a skill it can.
      if (NEEDED.includes(name)) throw err;
    }
  });
  SHARED_FILES.forEach((name) => {
    // Only one changed since it was last copied: what a claude on this account wrote to its own is kept until then.
    const from = path.join(mainDir, name);
    const to = path.join(dir, name);
    if (changedAt(from) > changedAt(to)) fs.copyFileSync(from, to);
  });
  // The person's MCP servers live in Claude Code's own file, beside its account: only they are taken over, once.
  const file = path.join(dir, '.claude.json');
  if (!fs.existsSync(file)) {
    const { mcpServers } = jsonOr(mainJson, {}) || {};
    fs.writeFileSync(file, JSON.stringify({ hasCompletedOnboarding: true, ...(mcpServers ? { mcpServers } : {}) }), { mode: 0o600 });
  }
}

/** Deletes an account's folder: the links first, on their own, so nothing they lead to is ever reached. */
function dropFolder(dir) {
  let names = [];
  try { names = fs.readdirSync(dir); } catch { return; }
  names.map((name) => path.join(dir, name)).filter(isLink).forEach((link) => fs.unlinkSync(link));
  fs.rmSync(dir, { recursive: true, force: true });
}

/** Who is logged in, as `claude auth status` says; null when it did not answer. */
function askStatus(extra) {
  const exe = findClaude(process.env);
  if (!exe) return Promise.resolve(null);
  return new Promise((resolve) => {
    const { file, shell } = launch(exe);
    const child = spawn(file, ['auth', 'status'], { env: { ...claudeEnv(process.env), ...extra }, shell, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
    const chunks = [];
    const timer = setTimeout(() => resolve(null), STATUS_MS);
    if (timer.unref) timer.unref();
    child.stdout.on('data', (chunk) => chunks.push(chunk));
    child.on('error', () => { clearTimeout(timer); resolve(null); });
    child.on('close', () => {
      clearTimeout(timer);
      try {
        const said = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        resolve({ loggedIn: said.loggedIn === true, email: String(said.email || ''), plan: String(said.subscriptionType || '') });
      } catch { resolve(null); }
    });
  });
}

/** Opens a window with Claude Code's own login in it. @returns {boolean} false where Flaude cannot open one */
function openLogin(extra) {
  const exe = findClaude(process.env);
  if (!exe || process.platform !== 'win32') return false;
  // `start` gives it a console of its own, where a code can be pasted when the browser asks for that.
  const child = spawn('cmd.exe', ['/d', '/c', `start "Claude" cmd /d /c ""${exe}" auth login"`],
    { env: { ...claudeEnv(process.env), ...extra }, windowsVerbatimArguments: true, windowsHide: true, stdio: 'ignore' });
  child.on('error', () => undefined);
  return true;
}

/**
 * @param {object} deps
 * @param {string} deps.dataDir  @param {string} [deps.mainDir] the first account's config folder  @param {string} [deps.mainJson] its .claude.json
 * @param {()=>void} [deps.onChange] the list, or the account in use, is not what it was
 * @param {(env:object)=>Promise<object|null>} [deps.status] @param {(env:object)=>boolean} [deps.login] replaced in tests
 */
function createAccounts({ dataDir, mainDir = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'),
  mainJson = path.join(process.env.CLAUDE_CONFIG_DIR || os.homedir(), '.claude.json'), onChange = () => {}, now = Date.now,
  status = askStatus, login = openLogin, lookMs = LOGIN_LOOK_MS }) {
  const file = path.join(dataDir, 'accounts.json');
  const read = jsonOr(file, null) || {};
  const others = (Array.isArray(read.list) ? read.list : []).filter((one) => one && ID.test(one.id) && one.id !== MAIN);
  const first = (Array.isArray(read.list) ? read.list : []).find((one) => one && one.id === MAIN) || {};
  let state = { auto: read.auto !== false, prefer: ID.test(read.prefer) ? read.prefer : MAIN, list: [{ loggedIn: true, ...first, id: MAIN }, ...others] };
  if (!state.list.some((one) => one.id === state.prefer)) state = { ...state, prefer: MAIN };
  let watching = {};
  let inUse = '';
  let closed = false;

  const newId = () => `a-${crypto.randomBytes(4).toString('hex')}`;
  const find = (id) => state.list.find((one) => one.id === id);
  const folder = (id) => path.join(dataDir, 'accounts', id);
  const spentNow = (one) => (one.spentUntil || 0) > now();
  /** The same subscription logged in twice is one subscription: the later of the two is of no use. */
  const twinOf = (one) => (one.email ? state.list.slice(0, state.list.indexOf(one)).find((other) => other.email === one.email) : undefined);
  const usable = (one) => one.loggedIn && !spentNow(one) && !twinOf(one);

  /** The account a claude started now runs on: the chosen one, or while it is spent the first in line that is not. */
  function current() {
    const chosen = find(state.prefer);
    if (!state.auto || state.list.length === 1 || (chosen.loggedIn && !spentNow(chosen))) return chosen.id;
    return (state.list.find(usable) || chosen).id;
  }

  function set(patch) {
    state = { ...state, ...patch };
    // Which account is chosen is a convenience for the next start; a disk that is full must not stop a conversation.
    try { fs.mkdirSync(dataDir, { recursive: true }); fs.writeFileSync(file, JSON.stringify(state)); } catch { /* kept for this run */ }
    inUse = current();
    onChange();
  }
  const patch = (id, fields) => set({ list: state.list.map((one) => (one.id === id ? { ...one, ...fields } : one)) });

  /** What is added to a claude's environment to run it on this account; nothing for the first. */
  const envOf = (id) => (id === MAIN || !find(id) ? {} : { CLAUDE_CONFIG_DIR: folder(id) });
  function ready(id) {
    if (id !== MAIN && find(id)) share(folder(id), { mainDir, mainJson });
    return envOf(id);
  }

  const numberOf = (id) => state.list.findIndex((one) => one.id === id) + 1;
  function nameOf(id) {
    const one = find(id);
    return `帳號 ${numberOf(id)}${one && one.email ? `（${one.email.split('@')[0]}）` : ''}`;
  }
  const clock = (at) => { const d = new Date(at); return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };

  /** Its login does not work any more: it is passed over until the person signs in again. */
  function signOut(id) {
    if (state.list.length === 1) return null;
    patch(id, { loggedIn: false });
    const over = `${nameOf(id)}的登入失效了`;
    const to = current();
    return state.auto && to !== id && usable(find(to)) ? { to, says: `${over}，改用${nameOf(to)}` } : { stuck: `${over}，點右上角的額度重新登入。` };
  }

  /**
   * A round on this account ended in an error: if it is the subscription's limit, the account rests until it is back.
   * @returns {null|{to:string, says:string}|{stuck:string}} null: not that, or nobody to hand over to because there is one account
   */
  function spend(id, text) {
    const signedOut = SIGNED_OUT.test(String(text || ''));
    if ((!signedOut && !SPENT.test(String(text || ''))) || !find(id)) return null;
    if (signedOut) return signOut(id);
    const until = Math.max(resetOf(text, now()) || now() + HOUR, now() + 60000);
    patch(id, { spentUntil: until });
    if (state.list.length === 1) return null;
    const over = `${nameOf(id)}的額度用完了（${clock(until)} 恢復）`;
    if (!state.auto) return { stuck: `${over}。自動換帳號關著：點右上角的額度可以換。` };
    const to = current();
    if (to !== id && usable(find(to))) return { to, says: `${over}，改用${nameOf(to)}` };
    const back = state.list.filter((one) => one.loggedIn && spentNow(one)).map((one) => one.spentUntil).sort((a, b) => a - b)[0];
    return { stuck: `沒有還有額度的帳號可以換了${back ? `，最早 ${clock(back)} 恢復` : ''}。` };
  }

  /** Why nothing runs on this account now: its limit is spent, or its login is gone; '' when it can. */
  function restOf(id) {
    const one = find(id);
    if (!one) return '';
    if (!one.loggedIn) return `${nameOf(id)}要重新登入`;
    return spentNow(one) ? `${nameOf(id)}的額度用完了（${clock(one.spentUntil)} 恢復）` : '';
  }

  /**
   * The accounts as a conversation has them that stays on the chosen one while `stays()`: work nobody waits for (健檢)
   * may spend one account, not every one after it.
   */
  const staying = (stays) => ({
    current: () => (stays() ? state.prefer : current()),
    spend: (id, text) => {
      const got = spend(id, text);
      const rest = stays() ? restOf(id) : '';
      return rest ? { stuck: `${rest}。健檢不換帳號，等它好了再接著做。`, waits: true } : got;
    },
  });

  /**
   * Someone else logged in where this account was, and its login is gone. It keeps a line of its own, to be signed in
   * again in a folder of its own, unless it has one already.
   */
  function keepLine(one) {
    if (state.list.some((other) => other.email === one.email)) return;
    set({ list: state.list.concat({ id: newId(), loggedIn: false, email: one.email, plan: one.plan || '', spentUntil: one.spentUntil || 0 }) });
  }

  /** Asks Claude Code who each account is; what it does not answer stays as it was. */
  async function refresh(ids = state.list.map((one) => one.id)) {
    await Promise.all(ids.map(async (id) => {
      const said = await status(envOf(id));
      const one = find(id);
      if (closed || !said || !one) return;
      const fresh = { loggedIn: said.loggedIn, email: said.loggedIn ? said.email : one.email || '', plan: said.plan || one.plan || '' };
      // Someone else logged in here: what was spent, and what is known of the limits until now, was the other one's.
      const swapped = Boolean(one.email) && fresh.email !== one.email;
      const other = swapped ? { spentUntil: 0, since: now() } : {};
      if (Object.entries({ ...fresh, ...other }).some(([key, value]) => one[key] !== value)) patch(id, { ...fresh, ...other });
      if (swapped) keepLine(one);
    }));
  }

  /** Looks every few seconds whether the login in the window is done. */
  function watch(id) {
    clearTimeout(watching[id]);
    const end = now() + LOGIN_WAIT_MS;
    const before = JSON.stringify([find(id).loggedIn, find(id).email]);
    const look = async () => {
      await refresh([id]);
      const one = find(id);
      if (closed || !one || now() > end || (one.loggedIn && JSON.stringify([one.loggedIn, one.email]) !== before)) { delete watching[id]; return; }
      watching[id] = setTimeout(look, lookMs);
      if (watching[id].unref) watching[id].unref();
    };
    watching[id] = setTimeout(look, lookMs);
    if (watching[id].unref) watching[id].unref();
  }

  function signIn(id) {
    if (id === MAIN) return { error: '帳號 1 是 Claude Code 原本的登入，要換就在終端機執行 claude auth login' };
    if (!find(id)) return { error: '沒有這個帳號' };
    const env = ready(id);
    const opened = login(env);
    watch(id);
    return { ok: true, id, opened, command: opened ? '' : `CLAUDE_CONFIG_DIR='${env.CLAUDE_CONFIG_DIR}' claude auth login` };
  }

  function add() {
    // One begun and never logged in is taken up again, not left lying beside a new one.
    const begun = state.list.find((one) => !one.loggedIn && !one.email);
    if (begun) return signIn(begun.id);
    if (state.list.length >= MAX) return { error: `最多 ${MAX} 個帳號` };
    const id = newId();
    set({ list: state.list.concat({ id, loggedIn: false, email: '', plan: '' }) });
    return signIn(id);
  }

  /** Chosen by the person: it is used at once, also one thought spent (they may know better). */
  function use(id) {
    const one = find(id);
    if (!one) return { error: '沒有這個帳號' };
    if (!one.loggedIn) return { error: '這個帳號還沒登入' };
    if (twinOf(one)) return { error: `它跟${nameOf(twinOf(one).id)}是同一個帳號` };
    set({ prefer: id, list: state.list.map((each) => (each.id === id ? { ...each, spentUntil: 0 } : each)) });
    return { ok: true };
  }

  /** @param {(id:string)=>boolean} [busy] whether a claude still runs on it */
  function remove(id, busy = () => false) {
    if (id === MAIN) return { error: '帳號 1 是 Claude Code 原本的登入，不能移除' };
    if (!find(id)) return { error: '沒有這個帳號' };
    if (busy(id)) return { error: '還有對話正在用這個帳號，等它做完再移除' };
    clearTimeout(watching[id]);
    dropFolder(folder(id));
    set({ list: state.list.filter((one) => one.id !== id), prefer: state.prefer === id ? MAIN : state.prefer });
    return { ok: true };
  }

  /** Since when the one logged in here is who it is; what was said of the limits before that is somebody else's. */
  const sinceOf = (id) => (find(id) || {}).since || 0;

  const list = () => ({ auto: state.auto, accounts: state.list.map((one, i) => ({ id: one.id, n: i + 1, email: one.email || '', plan: one.plan || '',
    loggedIn: Boolean(one.loggedIn), spentUntil: spentNow(one) ? one.spentUntil : 0, twin: twinOf(one) ? numberOf(twinOf(one).id) : 0,
    current: one.id === current(), chosen: one.id === state.prefer })) });

  /** An account that rested may be back: the page hears of it without anyone asking. */
  function tick() { if (inUse !== current()) { inUse = current(); onChange(); } }

  inUse = current();
  return { current, chosen: () => state.prefer, staying, restOf, ready, envOf, spend, refresh, add, signIn, use, remove, list, sinceOf, nameOf, numberOf, tick,
    many: () => state.list.length > 1, setAuto: (on) => { set({ auto: on === true }); return { ok: true }; },
    close: () => { closed = true; Object.values(watching).forEach(clearTimeout); watching = {}; } };
}

module.exports = { createAccounts, resetOf, share, dropFolder, MAIN, ID, SPENT };
