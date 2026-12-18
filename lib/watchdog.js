/**
 * A browser that does not outlive the Flaude that started it, on a Mac. Elsewhere Chrome ends when the pipe to it
 * closes, which it does when Flaude ends however it ends; a Mac app keeps running without windows, so a Flaude
 * killed outright (no exit handler runs) would leave its headless Chrome behind. There a small separate process
 * watches both and ends the browser once Flaude is gone.
 */
const EVERY_MS = 1000;

// Runs as `node -e WATCH <flaude pid> <browser pid>`: it ends with whichever of the two goes first.
const WATCH = `const [flaude, browser] = process.argv.slice(1).map(Number);
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (err) { return err.code === 'EPERM'; } };
setInterval(() => {
  if (!alive(browser)) process.exit(0);
  if (!alive(flaude)) { try { process.kill(browser, 'SIGTERM'); } catch { /* already gone */ } process.exit(0); }
}, ${EVERY_MS});`;

/**
 * @param {{platform:string, spawn:Function, flaude:number, browser:number, node?:string}} what
 * @returns {object|null} the watching process, or null where none is needed
 */
function watchBrowser({ platform, spawn, flaude, browser, node = process.execPath }) {
  if (platform !== 'darwin' || !browser) return null;
  const watcher = spawn(node, ['-e', WATCH, String(flaude), String(browser)], { stdio: 'ignore', detached: true, windowsHide: true });
  watcher.on('error', () => {});
  watcher.unref();
  return watcher;
}

module.exports = { watchBrowser, WATCH };
