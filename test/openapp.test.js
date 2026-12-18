const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { appCommand } = require('../lib/openapp');

const URL = 'http://127.0.0.1:4497';
/**
 * A machine with these files on it: exists() and readdir() as lib/openapp.js asks them. Its paths are of its own
 * kind (C:\ is Windows), whatever machine the test runs on.
 */
function machine(files) {
  const { normalize, dirname, basename } = files.some((file) => /^[A-Za-z]:\\/.test(file)) ? path.win32 : path.posix;
  const all = files.map((file) => normalize(file));
  return {
    exists: (file) => all.includes(normalize(file)),
    readdir: (dir) => {
      const inside = all.filter((file) => dirname(file) === normalize(dir)).map((file) => basename(file));
      const folders = all.filter((file) => dirname(dirname(file)) === normalize(dir)).map((file) => basename(dirname(file)));
      return [...new Set([...inside, ...folders])];
    },
  };
}
const WIN_ENV = { APPDATA: 'C:\\Users\\a\\AppData\\Roaming', LOCALAPPDATA: 'C:\\Users\\a\\AppData\\Local', ProgramFiles: 'C:\\Program Files', 'ProgramFiles(x86)': 'C:\\Program Files (x86)' };
const START = 'C:\\Users\\a\\AppData\\Roaming\\Microsoft\\Windows\\Start Menu\\Programs';

test('Windows: the installed app is opened by its Start menu shortcut, wherever the browser filed it', () => {
  const lnk = `${START}\\Chrome 應用程式\\Flaude.lnk`;
  const made = appCommand({ platform: 'win32', env: WIN_ENV, url: URL, ...machine([lnk, 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe']) });
  assert.deepStrictEqual(made, { program: 'rundll32', args: ['url.dll,FileProtocolHandler', lnk], installed: true });
});

test('Windows: with no app installed, Chrome (or else Edge) opens the page as an app window', () => {
  const chrome = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
  const edge = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
  assert.deepStrictEqual(appCommand({ platform: 'win32', env: WIN_ENV, url: URL, ...machine([chrome, edge]) }),
    { program: chrome, args: [`--app=${URL}`], installed: false });
  assert.deepStrictEqual(appCommand({ platform: 'win32', env: WIN_ENV, url: URL, ...machine([edge]) }),
    { program: edge, args: [`--app=${URL}`], installed: false });
});

test('macOS: the installed app by name, else Chrome or Edge with --app', () => {
  const env = { HOME: '/Users/a' };
  const app = '/Users/a/Applications/Chrome Apps.localized/Flaude.app';
  assert.deepStrictEqual(appCommand({ platform: 'darwin', env, url: URL, ...machine([app]) }), { program: 'open', args: [app], installed: true });
  assert.deepStrictEqual(appCommand({ platform: 'darwin', env, url: URL, ...machine(['/Applications/Google Chrome.app']) }),
    { program: 'open', args: ['-na', 'Google Chrome', '--args', `--app=${URL}`], installed: false });
});

test('Linux: a Chromium-family browser on the PATH with --app', () => {
  const env = { PATH: '/usr/local/bin:/usr/bin' };
  assert.deepStrictEqual(appCommand({ platform: 'linux', env, url: URL, ...machine(['/usr/bin/chromium']) }),
    { program: '/usr/bin/chromium', args: [`--app=${URL}`], installed: false });
});

test('no browser that makes app windows: nothing, and the caller opens the page as usual', () => {
  assert.strictEqual(appCommand({ platform: 'win32', env: WIN_ENV, url: URL, ...machine([]) }), null);
  assert.strictEqual(appCommand({ platform: 'linux', env: { PATH: '/usr/bin' }, url: URL, ...machine([]) }), null);
});

test('a folder the browser cannot be asked about does not stop the search', () => {
  const chrome = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
  const files = machine([chrome]);
  const made = appCommand({ platform: 'win32', env: WIN_ENV, url: URL, exists: files.exists, readdir: () => { throw new Error('EACCES'); } });
  assert.strictEqual(made.program, chrome);
});

const { browserProgram } = require('../lib/openapp');

test('the browser program itself (for the Look tool): Chrome first, then Edge, on each system; null with none', () => {
  const chrome = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
  const edge = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
  assert.strictEqual(browserProgram({ platform: 'win32', env: WIN_ENV, ...machine([edge, chrome]) }), chrome);
  assert.strictEqual(browserProgram({ platform: 'win32', env: WIN_ENV, ...machine([edge]) }), edge);
  assert.strictEqual(browserProgram({ platform: 'win32', env: WIN_ENV, ...machine([]) }), null);
  const macEdge = '/Applications/Microsoft Edge.app';
  assert.strictEqual(browserProgram({ platform: 'darwin', env: {}, ...machine([macEdge]) }), '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge');
  assert.strictEqual(browserProgram({ platform: 'linux', env: { PATH: '/usr/bin:/bin' }, ...machine(['/usr/bin/chromium']) }), '/usr/bin/chromium');
});
