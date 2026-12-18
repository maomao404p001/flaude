/**
 * A test's scratch folders, and their removal.
 *
 * Every folder a test file makes goes under one folder of its own in the system temp folder
 * (flaude-test-<pid>-…), and that one folder is removed when the test file's tests are over and again, if
 * anything is left, when its process exits (a crash or a timeout too). The suite once left a hundred thousand
 * folders, sixty gigabytes, in the temp folder of the machine it ran on.
 *
 *   const { tempDir } = require('./fixtures/tmp');
 *   const dir = tempDir('flaude-day-');   // like fs.mkdtempSync(path.join(os.tmpdir(), 'flaude-day-'))
 *
 * Whatever a test starts that writes in such a folder (a server, a stand-in claude, a browser) has to be ended
 * by the test before it ends: on Windows a file still held cannot be removed, and npm test (dev/runtests.js)
 * fails the run for every folder left behind.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const PREFIX = 'flaude-test-';
const MADE_BY = '.made-by';
let home = '';

/** This process's own folder in the temp folder, made the first time it is asked for. */
function homeDir() {
  if (!home) {
    // The test file's name is in the folder's own name: what is left may be an emptied folder a child still stands in.
    const who = path.basename(process.argv[1] || 'unknown').replace(/\.test\.js$|\.js$/, '').replace(/[^A-Za-z0-9]/g, '').slice(0, 24);
    home = fs.mkdtempSync(path.join(os.tmpdir(), `${PREFIX}${who}-${process.pid}-`));
    // Which test file this is, for the runner to name when the folder is left behind.
    fs.writeFileSync(path.join(home, MADE_BY), path.basename(process.argv[1] || 'unknown'));
  }
  return home;
}

/**
 * @param {string} prefix the start of the folder's name, as mkdtemp takes it
 * @returns {string} a new empty folder, removed with the others when this test file ends
 */
function tempDir(prefix = 'flaude-') {
  return fs.mkdtempSync(path.join(homeDir(), prefix));
}

/** Removes this process's folder; a file a just-ended child still holds gets a few more tries (Windows). */
function removeAll() {
  if (!home) return true;
  try {
    fs.rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    home = '';
    return true;
  } catch {
    return false;
  }
}

// When the file's tests are over, under node --test (a script that is not a test file starts no test run by it);
// what cannot be removed yet, a server of the file's own still closing, is tried again at exit.
if (process.env.NODE_TEST_CONTEXT) require('node:test').after(() => { removeAll(); });
process.on('exit', () => { removeAll(); });

module.exports = { tempDir, removeAll, PREFIX, MADE_BY };
