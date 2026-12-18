/**
 * Where on the desktop a terminal's claude is: the Hyprland workspace and the screen (left or right) of the
 * terminal window it runs in. Found by walking up from the claude process to a window Hyprland knows; a claude
 * inside tmux is followed through tmux to the terminals attached to its session. Read only: hyprctl and tmux
 * are asked, nothing is changed. Off Hyprland (no HYPRLAND_INSTANCE_SIGNATURE) it finds nothing.
 */
const fs = require('fs');
const { execFile } = require('child_process');

const LOOK_MS = 2000;
const MAX_UP = 24;

/** Each monitor's side, by where it stands from left to right: 左 and 右, 中 between; nothing with one screen. */
function sidesOf(monitors) {
  const byX = (monitors || []).slice().sort((a, b) => (a.x || 0) - (b.x || 0));
  if (byX.length < 2) return {};
  return Object.fromEntries(byX.map((one, i) => [one.id, i === 0 ? '左' : i === byX.length - 1 ? '右' : '中']));
}

/** The words for a place: 工作區 3・左, or 工作區 3 with one screen. */
const labelOf = (place) => (place && place.space ? `工作區 ${place.space}${place.side ? `・${place.side}` : ''}` : '');

const run = (program, args) => new Promise((resolve) => {
  execFile(program, args, { timeout: 1500, maxBuffer: 4 * 1024 * 1024 }, (err, out) => resolve(err ? '' : String(out)));
});
const readProc = (pid, file) => { try { return fs.readFileSync(`/proc/${pid}/${file}`, 'utf8'); } catch { return ''; } };
const ppidOf = (pid) => { const m = /^PPid:\s*(\d+)/m.exec(readProc(pid, 'status')); return m ? Number(m[1]) : 0; };
const commOf = (pid) => readProc(pid, 'comm').trim();
const argsOf = (pid) => readProc(pid, 'cmdline').split('\0').filter(Boolean);

/** How to reach a tmux server from its own command line: -L name or -S path, or the default. */
function socketArgs(args) {
  const at = args.findIndex((one) => one === '-L' || one === '-S');
  return at !== -1 && args[at + 1] ? [args[at], args[at + 1]] : [];
}

/**
 * @param {{env?:object, platform?:string, now?:()=>number, run?:Function, ppidOf?:Function, commOf?:Function, argsOf?:Function}} [deps]
 * @returns {{locate:(pids:number[])=>Promise<Object<number,{space:string,side:string}>>}}
 */
function createHyprWhere(deps = {}) {
  const env = deps.env || process.env;
  const platform = deps.platform || process.platform;
  const now = deps.now || Date.now;
  const ask = deps.run || run;
  const up = deps.ppidOf || ppidOf;
  const comm = deps.commOf || commOf;
  const args = deps.argsOf || argsOf;
  let seen = { at: -Infinity, windows: new Map(), sides: {} };

  async function look() {
    if (now() - seen.at < LOOK_MS) return seen;
    const parse = (text) => { try { return JSON.parse(text); } catch { return []; } };
    const [clients, monitors] = await Promise.all([ask('hyprctl', ['-j', 'clients']), ask('hyprctl', ['-j', 'monitors'])]);
    const windows = new Map();
    for (const one of parse(clients)) {
      if (one && one.pid > 0 && one.workspace && one.workspace.id > 0 && !windows.has(one.pid)) {
        windows.set(one.pid, { space: String(one.workspace.name || one.workspace.id), monitor: one.monitor });
      }
    }
    seen = { at: now(), windows, sides: sidesOf(parse(monitors)) };
    return seen;
  }

  /** The window a process is in, going up its parents; through tmux to a terminal attached to its session. */
  async function windowOf(pid, view, depth = 0) {
    let child = 0;
    for (let at = pid, i = 0; at > 1 && i < MAX_UP; i += 1) {
      if (view.windows.has(at)) return view.windows.get(at);
      if (comm(at).startsWith('tmux') && child && depth === 0) {
        const socket = socketArgs(args(at));
        const panes = await ask('tmux', [...socket, 'list-panes', '-a', '-F', '#{pane_pid} #{session_name}']);
        const line = panes.split('\n').find((one) => one.split(' ')[0] === String(child));
        if (!line) return null;
        const session = line.slice(line.indexOf(' ') + 1);
        const clients = await ask('tmux', [...socket, 'list-clients', '-F', '#{client_pid} #{session_name}']);
        for (const one of clients.split('\n')) {
          const cut = one.indexOf(' ');
          if (cut === -1 || one.slice(cut + 1) !== session) continue;
          const found = await windowOf(Number(one.slice(0, cut)), view, depth + 1);
          if (found) return found;
        }
        return null;
      }
      child = at;
      at = up(at);
    }
    return null;
  }

  async function locate(pids) {
    const wanted = [...new Set((pids || []).filter((pid) => Number.isInteger(pid) && pid > 1))];
    if (!wanted.length || platform !== 'linux' || !env.HYPRLAND_INSTANCE_SIGNATURE) return {};
    const view = await look();
    const out = {};
    for (const pid of wanted) {
      const win = await windowOf(pid, view);
      if (win) out[pid] = { space: win.space, side: view.sides[win.monitor] || '' };
    }
    return out;
  }

  return { locate };
}

module.exports = { createHyprWhere, sidesOf, labelOf, socketArgs };
