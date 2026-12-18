/**
 * What the terminal says when Flaude starts, and whether it opens the browser. A first run opens it (no page
 * has ever connected to this data folder); later runs do not, since he already knows where it is. The mark
 * that a page has connected is a file in the data folder, written once.
 */
const fs = require('fs');
const path = require('path');

const SEEN = 'page-seen';

/** @param {{port:number, pid:number}} where */
function startLines({ port, pid }) {
  return [
    `flaude: http://127.0.0.1:${port} (pid ${pid})`,
    '  用瀏覽器打開這個網址就能用。這個視窗關掉，Flaude 就停了；按 Ctrl+C 也是停。',
    '',
  ].join('\n');
}

/**
 * @param {{argv:string[], env:object, seen:boolean}} how the command line, the environment, and whether a page has connected before
 */
function shouldOpen({ argv, env, seen }) {
  if (seen || argv.includes('--no-open')) return false;
  return !env.FLAUDE_NO_BROWSER && !env.KE_NO_BROWSER;
}

const seenFile = (dataDir) => path.join(dataDir, SEEN);
// A data folder from before the marker existed has a workspace already: that machine has seen its page.
const pageSeen = (dataDir) => fs.existsSync(seenFile(dataDir)) || fs.existsSync(path.join(dataDir, 'workspace.json'));

/** A page has connected: written once; failing to write only means the browser opens once more next time. */
function markSeen(dataDir) {
  if (pageSeen(dataDir)) return;
  try { fs.writeFileSync(seenFile(dataDir), `${new Date().toISOString()}\n`); } catch { /* opened again next start */ }
}

module.exports = { startLines, shouldOpen, pageSeen, markSeen, SEEN };
