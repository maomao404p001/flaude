/**
 * Saying something to a conversation that is running in a terminal (a claude in tmux, started by `ct` on the
 * `claude` tmux server): the words are pasted into that terminal and Enter pressed, as if typed at the desk.
 * Only a claude that sits in a tmux pane can be reached; one in a bare terminal stays read-only.
 *
 * Nothing is typed while the terminal shows one of claude's own questions (allow this? trust this folder?):
 * Enter there would answer it. That question is the desk's (or the Claude app's) to answer.
 */
const fs = require('fs');
const { execFile } = require('child_process');

const SOCKET = 'claude';
const TEXT_MAX = 20000;
const ENTER_AFTER_MS = 150;
// What claude's own pickers end with, in the lines the terminal shows last.
const ASKING = [/Enter to confirm/, /Esc to cancel/, /^\s*❯\s*\d+\.\s/m, /Do you want to /];

const NOT_TMUX = '這個終端機不是開在 tmux 裡，手機只能看';
const ASKING_THERE = 'Claude 在終端機那邊問你問題，請在電腦或 Claude App 回答';

function run(args) {
  return new Promise((resolve, reject) => {
    execFile('tmux', ['-L', SOCKET, ...args], { timeout: 5000 }, (err, stdout) => (err ? reject(err) : resolve(String(stdout))));
  });
}

/** The parent of a process, from /proc; 0 when there is none to read. */
function parentOf(pid) {
  try {
    const stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
    return Number(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[1]) || 0;
  } catch { return 0; }
}

/**
 * @param {object} deps
 * @param {(target:string)=>({pid:number}|null)} deps.holder the terminal's process holding a conversation or session
 * @param {Function} [deps.tmux] runs tmux on the claude server (tests replace it)
 * @param {Function} [deps.parent] a process's parent pid (tests replace it)
 */
function createTermSay({ holder, tmux = run, parent = parentOf, wait = (ms) => new Promise((done) => setTimeout(done, ms)) }) {
  /** The tmux pane the process lives in, walking up from it to the pane's own shell. */
  async function paneOf(pid) {
    let panes;
    try { panes = (await tmux(['list-panes', '-a', '-F', '#{pane_id} #{pane_pid}'])).trim().split('\n').map((line) => line.split(' ')); } catch { return ''; }
    for (let at = pid, steps = 0; at > 1 && steps < 32; at = parent(at), steps += 1) {
      const found = panes.find(([, panePid]) => Number(panePid) === at);
      if (found) return found[0];
    }
    return '';
  }

  async function reach(target) {
    const on = holder(target);
    if (!on) return { error: '這場對話沒有開在終端機裡' };
    const pane = await paneOf(on.pid);
    return pane ? { pane } : { error: NOT_TMUX };
  }

  /** @returns {Promise<{ok:true}|{error:string}>} */
  async function say(target, text) {
    const words = String(text || '').trim();
    if (!words) return { error: '沒有要說的話' };
    if (words.length > TEXT_MAX) return { error: '太長了' };
    const where = await reach(target);
    if (where.error) return where;
    const screen = await tmux(['capture-pane', '-p', '-t', where.pane]).catch(() => '');
    const tail = screen.trimEnd().split('\n').slice(-20).join('\n');
    if (ASKING.some((pattern) => pattern.test(tail))) return { error: ASKING_THERE };
    // A bracketed paste: the words land as one message, new lines and all, without being sent line by line.
    await tmux(['set-buffer', '-b', 'flaude-phone', '--', words]);
    await tmux(['paste-buffer', '-p', '-d', '-b', 'flaude-phone', '-t', where.pane]);
    await wait(ENTER_AFTER_MS);
    await tmux(['send-keys', '-t', where.pane, 'Enter']);
    return { ok: true };
  }

  /** Esc in that terminal: claude stops the turn it is on. */
  async function stop(target) {
    const where = await reach(target);
    if (where.error) return where;
    await tmux(['send-keys', '-t', where.pane, 'Escape']);
    return { ok: true };
  }

  return { say, stop };
}

module.exports = { createTermSay, parentOf, ASKING_THERE, NOT_TMUX, TEXT_MAX };

/**
 * The Claude app's address of a session a Claude app opened on this computer (`claude remote-control`): its
 * process runs with --session-id cse_<x>, and the app opens it as https://claude.ai/code/session_<x>. '' for any
 * other process. There is no way to type into such a session from here; the app is where it is answered.
 */
function appLinkOf(pid, read = (file) => fs.readFileSync(file, 'utf8')) {
  let args;
  try { args = read(`/proc/${Number(pid)}/cmdline`).split('\0'); } catch { return ''; }
  const at = args.indexOf('--session-id');
  const id = at >= 0 ? String(args[at + 1] || '') : '';
  return /^cse_[A-Za-z0-9]{10,64}$/.test(id) ? `https://claude.ai/code/session_${id.slice(4)}` : '';
}

module.exports.appLinkOf = appLinkOf;
