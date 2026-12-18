/**
 * The browser watchdog (lib/watchdog.js). Its script runs for real here on any machine, with a stand-in browser
 * (a node process that would run forever); only the choice to use it is a Mac's alone.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { watchBrowser, WATCH } = require('../lib/watchdog');

const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (err) { return err.code === 'EPERM'; } };
async function until(check, ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (check()) return true; await new Promise((resolve) => setTimeout(resolve, 100)); }
  return check();
}

test('watchdog: only a Mac gets one, as its own process that Flaude does not wait for', () => {
  const calls = [];
  const fake = (program, args, options) => { calls.push({ program, args, options }); return { on() {}, unref() { calls.push('unref'); } }; };
  assert.equal(watchBrowser({ platform: 'win32', spawn: fake, flaude: 1, browser: 2 }), null);
  assert.equal(watchBrowser({ platform: 'linux', spawn: fake, flaude: 1, browser: 2 }), null);
  assert.equal(watchBrowser({ platform: 'darwin', spawn: fake, flaude: 1, browser: 0 }), null, 'no browser, nothing to watch');
  assert.deepEqual(calls, []);
  assert.ok(watchBrowser({ platform: 'darwin', spawn: fake, flaude: 11, browser: 22, node: '/usr/local/bin/node' }));
  assert.deepEqual(calls[0], { program: '/usr/local/bin/node', args: ['-e', WATCH, '11', '22'], options: { stdio: 'ignore', detached: true, windowsHide: true } });
  assert.equal(calls[1], 'unref');
});

test('watchdog: when the process that started the browser is killed outright, the browser goes too', async () => {
  // The stand-in Flaude starts a stand-in browser and its watchdog, says the browser's pid, and waits forever.
  const code = `const { spawn } = require('child_process');
    const { WATCH } = require(${JSON.stringify(require.resolve('../lib/watchdog'))});
    const browser = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore', detached: true });
    browser.unref();
    spawn(process.execPath, ['-e', WATCH, String(process.pid), String(browser.pid)], { stdio: 'ignore', detached: true }).unref();
    process.stdout.write(String(browser.pid) + '\\n');
    setInterval(() => {}, 1000);`;
  const flaude = spawn(process.execPath, ['-e', code], { stdio: ['ignore', 'pipe', 'inherit'] });
  const browser = await new Promise((resolve) => flaude.stdout.once('data', (d) => resolve(Number(String(d).trim()))));
  assert.ok(alive(browser));
  await new Promise((resolve) => setTimeout(resolve, 1500));
  assert.ok(alive(browser), 'left alone while its Flaude runs');
  flaude.kill('SIGKILL');
  assert.ok(await until(() => !alive(browser), 20000), 'gone within a few seconds of its Flaude (a busy machine allowed for)');
});
