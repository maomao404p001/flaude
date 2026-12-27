/**
 * The headless browser behind the Look tool: the person's own Chrome or Edge (found as `flaude open` finds it),
 * started only when a call needs it, with no window, a scratch profile of its own and the DevTools protocol on
 * a pipe (lib/cdp.js) rather than a port. Each call gets a fresh incognito context that is thrown away after.
 * It is stopped after a minute with no call, when Flaude stops, and when Flaude dies: the pipe breaks (on a Mac, a
 * watchdog, lib/watchdog.js).
 */
const fs = require('fs');
const path = require('path');
const childProcess = require('child_process');
const { createCdp } = require('./cdp');
const { browserProgram } = require('./openapp');
const { watchBrowser } = require('./watchdog');

const IDLE_MS = 60000;
// A cold start on a busy machine can take a while; past this, Look says the browser did not answer.
const START_MS = 30000;
const QUIT_MS = 3000;

// No first-run pages, no sync, no updates, no sound: only the pages Look opens.
const FLAGS = ['--headless=new', '--remote-debugging-pipe', '--no-first-run', '--no-default-browser-check', '--disable-extensions',
  '--disable-sync', '--disable-background-networking', '--disable-component-update', '--disable-default-apps', '--mute-audio',
  '--hide-scrollbars', '--password-store=basic', '--use-mock-keychain', '--disable-features=Translate,MediaRouter,OptimizationHints'];

/** @returns {string|null} the Chrome or Edge program of this machine */
function findBrowser({ platform = process.platform, env = process.env, exists = fs.existsSync } = {}) {
  return browserProgram({ platform, env, exists });
}

/**
 * @param {{program:string|null, profileDir:string, idleMs?:number, startMs?:number, spawn?:Function, platform?:string}} opts
 */
function createHeadless({ program, profileDir, idleMs = IDLE_MS, startMs = START_MS, spawn = childProcess.spawn, platform = process.platform }) {
  let current = null;
  let users = 0;
  let idle = null;

  /** The profiles are scratch (incognito contexts keep nothing in them anyway): what earlier browsers left is cleared. */
  function clearOld() {
    let left = [];
    try { left = fs.readdirSync(profileDir); } catch { return; }
    left.forEach((name) => {
      try { fs.rmSync(path.join(profileDir, name), { recursive: true, force: true }); } catch { /* held by a browser still closing: next time */ }
    });
  }

  function launch() {
    // A folder of its own for each browser: one started on the folder of one still closing is taken for a second
    // window of it, and exits at once.
    clearOld();
    fs.mkdirSync(profileDir, { recursive: true });
    const profile = fs.mkdtempSync(path.join(profileDir, 'run-'));
    // On Windows it leaves <guid>.tmp files in the temp folder: they go in its profile, and go away with it.
    const scratch = path.join(profile, 'tmp');
    fs.mkdirSync(scratch, { recursive: true });
    const env = platform === 'win32' ? { ...process.env, TEMP: scratch, TMP: scratch } : process.env;
    const child = spawn(program, [...FLAGS, `--user-data-dir=${profile}`, 'about:blank'],
      { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'], windowsHide: true, env });
    const cdp = createCdp(child.stdio[3], child.stdio[4]);
    // A Mac keeps the browser running when the pipe breaks: there a watchdog ends it with Flaude (lib/watchdog.js).
    watchBrowser({ platform, spawn: childProcess.spawn, flaude: process.pid, browser: child.pid });
    const one = { child, cdp, exited: false };
    const onExit = () => { if (!one.exited) child.kill(); };
    process.once('exit', onExit);
    child.on('exit', () => {
      one.exited = true;
      process.removeListener('exit', onExit);
      cdp.close('the browser exited');
      if (current === one) current = null;
    });
    child.on('error', () => cdp.close('the browser could not be started'));
    let timer = null;
    one.ready = Promise.race([
      // The whole of startMs is the browser's: a command's own time-out is shorter and would cut it off.
      cdp.send('Browser.getVersion', {}, '', startMs + 1000),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`the browser did not answer within ${startMs / 1000} s`)), startMs); }),
    ]).finally(() => clearTimeout(timer)).catch((err) => { if (!one.exited) child.kill(); throw err; });
    return one;
  }

  /** A fresh incognito context with one blank page, and what is needed to drive it and throw it away. */
  async function openPage(one) {
    const { browserContextId } = await one.cdp.send('Target.createBrowserContext', { disposeOnDetach: true });
    const { targetId } = await one.cdp.send('Target.createTarget', { url: 'about:blank', browserContextId });
    const { sessionId } = await one.cdp.send('Target.attachToTarget', { targetId, flatten: true });
    const on = (fn) => one.cdp.on((e) => { if (e.sessionId === sessionId) fn(e); });
    const once = (method) => new Promise((resolve) => { const off = on((e) => { if (e.method === method) { off(); resolve(e.params); } }); });
    return {
      send: (method, params) => one.cdp.send(method, params, sessionId),
      on,
      once,
      close: () => one.cdp.send('Target.disposeBrowserContext', { browserContextId }).catch(() => {}),
    };
  }

  /**
   * Runs `fn` with a page of its own; the browser is started first when it is not running.
   * @template T @param {(page:object)=>Promise<T>} fn @returns {Promise<T>}
   */
  async function use(fn) {
    if (!program) throw new Error('No Chrome or Edge was found on this machine, so there is no browser to look with.');
    clearTimeout(idle);
    users += 1;
    let page = null;
    try {
      if (!current) current = launch();
      const one = current;
      await one.ready;
      page = await openPage(one);
      return await fn(page);
    } finally {
      if (page) await page.close();
      users -= 1;
      if (users === 0) idle = setTimeout(stop, idleMs);
    }
  }

  /** Closes the browser, and ends it outright if it has not gone in a few seconds. */
  async function stop() {
    clearTimeout(idle);
    const one = current;
    if (!one) return;
    current = null;
    if (one.exited) return;
    const gone = new Promise((resolve) => one.child.once('exit', resolve));
    one.cdp.send('Browser.close').catch(() => {});
    const timer = setTimeout(() => { if (!one.exited) one.child.kill(); }, QUIT_MS);
    await gone;
    clearTimeout(timer);
  }

  return { use, stop, running: () => Boolean(current), pid: () => (current ? current.child.pid : 0) };
}

module.exports = { createHeadless, findBrowser, FLAGS };
