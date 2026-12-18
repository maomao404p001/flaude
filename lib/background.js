/**
 * What runs in the background on this machine, for the 背景 panel (public/background.js): the programs
 * the person started (servers, scripts, watchers), and the services of their session (systemd --user).
 * The Claude conversations are the workspace's own (lib/workspace.js list); this module only finds the
 * window a terminal one lives in.
 *
 * Only this user's processes are read, and only something this module listed can be acted on: an action
 * names a process by its id and when it started, so a later process given the same id is never touched.
 * The desktop's own plumbing (input method, sound, portals, the bar) is never listed.
 */
const { execFile } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

/** What a program is run with: a process of one of these is a program the person started, not the desktop's. */
const RUNTIMES = new Set(['node', 'nodejs', 'bun', 'deno', 'python', 'python3', 'npm', 'npx', 'pnpm', 'yarn', 'vite', 'next', 'nuxt',
  'cargo', 'go', 'ruby', 'rails', 'php', 'java', 'uvicorn', 'gunicorn', 'flask', 'hugo', 'jekyll', 'live-server', 'http-server',
  'docker-compose', 'make', 'watchexec', 'nodemon', 'tsx', 'ts-node', 'esbuild', 'webpack', 'rollup', 'parcel', 'astro']);
/** Where the system keeps its own programs: one started from here is part of the desktop, not the person's. */
const SYSTEM_PATHS = /^(\/usr\/share\/|\/usr\/lib\/|\/usr\/libexec\/|\/opt\/|\/proc\/self\/exe)/;
/** Browsers and the like: windows, not background work. */
const NOT_PROGRAMS = /(^|\/)(chrome|chromium|google-chrome[\w-]*|firefox|electron|code|cursor)( |$)/;
/** The session's plumbing: services that keep the desktop working and are never offered to be stopped. */
const PLUMBING = /^(dbus|pipewire|wireplumber|xdg-|gvfs|at-spi|dconf|gnome-keyring|wayland-|omarchy-fcitx5|omarchy-crash-watch|omarchy-sleep-lock|bt-agent|p11-kit|gpg-agent|ssh-agent|systemd-|init|app-|run-|session-|filter-chain|obex|evolution|tracker|xdg)/;

const CMD_MAX = 300;

/** @returns {Promise<string>} what the command wrote, '' when it could not be run */
function run(cmd, args, timeout = 4000) {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout, maxBuffer: 8 * 1024 * 1024, windowsHide: true }, (err, stdout) => resolve(err && !stdout ? '' : String(stdout || '')));
  });
}

/**
 * `ps -o pid=,ppid=,stat=,etimes=,pcpu=,rss=,args=`, one process a line.
 * @returns {Array<{pid:number, ppid:number, stat:string, up:number, cpu:number, rss:number, args:string}>}
 */
function parsePs(text) {
  return String(text).split('\n').map((line) => line.trim().match(/^(\d+)\s+(\d+)\s+(\S+)\s+(\d+)\s+([\d.]+)\s+(\d+)\s+(.*)$/))
    .filter(Boolean)
    .map((m) => ({ pid: Number(m[1]), ppid: Number(m[2]), stat: m[3], up: Number(m[4]), cpu: Number(m[5]), rss: Number(m[6]), args: m[7] }));
}

/**
 * `ss -ltnpH`: which process listens on which TCP port.
 * @returns {Map<number, number[]>} pid → ports, each once, lowest first
 */
function parseSs(text) {
  const ports = new Map();
  String(text).split('\n').forEach((line) => {
    const cols = line.trim().split(/\s+/);
    if (cols.length < 5) return;
    const port = Number((cols[3].match(/:(\d+)$/) || [])[1]);
    if (!port) return;
    for (const m of line.matchAll(/pid=(\d+)/g)) {
      const pid = Number(m[1]);
      const had = ports.get(pid) || [];
      if (!had.includes(port)) ports.set(pid, had.concat(port).sort((a, b) => a - b));
    }
  });
  return ports;
}

/** The program's own name, from what it was run with: the runtime's name for a script is not what it is. */
function exeOf(args) {
  return path.basename(String(args).split(/\s+/)[0] || '');
}

/** What to call a program: its script (or its command) and the folder it works in. */
function nameOf(args, cwd) {
  const words = String(args).split(/\s+/).filter(Boolean);
  const exe = path.basename(words[0] || '');
  const plainExe = exe.replace(/-MainThread$/, '');
  // A package manager runs a script by its name (npm run dev); anything else runs a file or a module (server.js, http.server).
  const script = /^(npm|pnpm|yarn|bun)$/.test(plainExe) ? '' : words.slice(1).find((word) => !word.startsWith('-') && /[/.]/.test(word));
  const what = script ? path.basename(script) : /^(npm|pnpm|yarn|bun)$/.test(plainExe) ? words.slice(0, 3).map((w) => path.basename(w)).join(' ') : plainExe;
  const where = cwd && cwd !== os.homedir() ? path.basename(cwd) : '';
  return where && where !== what ? `${what} · ${where}` : what;
}

/**
 * The programs among this user's processes: a runtime, or something listening on a port, that is not the desktop's,
 * not a browser, not a service's (those are listed as services), and not inside a Claude conversation (its tools and
 * MCP servers belong to it). A program and the processes it started are one row, the one at the top.
 * @param {{procs:object[], ports:Map<number,number[]>, cgroupOf:(pid:number)=>string, cwdOf:(pid:number)=>string,
 *   startedOf:(pid:number)=>number, comms:Map<number,string>, self:number}} seen  self: Flaude's own pid
 */
function programsOf({ procs, ports, cgroupOf, cwdOf, startedOf, comms, self }) {
  const byPid = new Map(procs.map((one) => [one.pid, one]));
  const commOf = (pid) => comms.get(pid) || exeOf((byPid.get(pid) || {}).args);
  const ancestors = (pid) => { const out = []; let at = byPid.get(pid); while (at && at.ppid > 1 && out.length < 64) { out.push(at.ppid); at = byPid.get(at.ppid); } return out; };
  const isClaude = (pid) => commOf(pid) === 'claude';
  const wanted = (one) => {
    if (one.pid === self) return true;
    if (isClaude(one.pid)) return false;
    // Started from a conversation: its tools and MCP servers are the conversation's; a server it started for the person
    // (one listening on a port) is theirs.
    if (ancestors(one.pid).some((pid) => isClaude(pid) || pid === self)) return ports.has(one.pid) && !SYSTEM_PATHS.test(one.args);
    // The system's own, whether run straight or as a script (python3 /usr/share/…).
    if (one.args.split(/\s+/).slice(0, 3).some((word) => SYSTEM_PATHS.test(word)) || NOT_PROGRAMS.test(one.args)) return false;
    if (/\.service$/.test(cgroupOf(one.pid))) return false;
    const exe = exeOf(one.args).replace(/-MainThread$/, '');
    return ports.has(one.pid) || RUNTIMES.has(exe) || /^python\d/.test(exe);
  };
  const picked = procs.filter(wanted);
  const pickedIds = new Set(picked.map((one) => one.pid));
  // A program and what it started are one row; a conversation in between keeps them apart (its server is not Flaude's).
  const upToClaude = (pid) => { const all = ancestors(pid); const at = all.findIndex(isClaude); return at === -1 ? all : all.slice(0, at); };
  const tops = picked.filter((one) => !upToClaude(one.pid).some((pid) => pickedIds.has(pid)));
  return tops.map((top) => {
    // Its own processes count with it: a dev server's workers, a watcher's children.
    const family = procs.filter((one) => one.pid === top.pid || (upToClaude(one.pid).includes(top.pid) && !isClaude(one.pid)));
    const cwd = cwdOf(top.pid);
    return { kind: 'program', key: `p${top.pid}`, pid: top.pid, started: startedOf(top.pid), self: top.pid === self,
      name: top.pid === self ? 'Flaude' : nameOf(top.args, cwd), cmd: top.args.slice(0, CMD_MAX), cwd,
      ports: [...new Set(family.flatMap((one) => ports.get(one.pid) || []))].sort((a, b) => a - b),
      cpu: Math.round(family.reduce((sum, one) => sum + one.cpu, 0) * 10) / 10, mem: family.reduce((sum, one) => sum + one.rss, 0) * 1024,
      up: top.up, paused: top.stat.startsWith('T'), count: family.length };
  }).sort((a, b) => (b.self - a.self) || (a.up - b.up));
}

/** `systemctl --user show -p …` for several units: blocks of Key=Value, a blank line between them. */
function parseShow(text) {
  return String(text).split(/\n\s*\n/).map((block) => Object.fromEntries(block.split('\n')
    .map((line) => line.match(/^(\w+)=(.*)$/)).filter(Boolean).map((m) => [m[1], m[2]]))).filter((one) => one.Id);
}

/**
 * The services worth showing: every one the person wrote (in their own systemd folder), running or not, and the
 * others that run now, the session's plumbing left out.
 * @param {object[]} shown parsed `systemctl show`  @param {string} ownDir where the person's own unit files are
 */
function servicesOf(shown, ownDir, procs) {
  const byPid = new Map(procs.map((one) => [one.pid, one]));
  return shown.filter((one) => /\.service$/.test(one.Id) && !one.Id.includes('@'))
    .map((one) => ({ ...one, mine: String(one.FragmentPath || '').startsWith(ownDir + path.sep) }))
    .filter((one) => one.mine || (one.ActiveState === 'active' && !PLUMBING.test(one.Id)))
    .map((one) => {
      const pid = Number(one.MainPID) || 0;
      const proc = byPid.get(pid);
      const family = pid ? procs.filter((p) => p.pid === pid || p.ppid === pid) : [];
      return { kind: 'service', key: `s${one.Id}`, unit: one.Id, name: one.Id.replace(/\.service$/, ''), what: one.Description || '',
        mine: one.mine, active: one.ActiveState === 'active', state: one.SubState || one.ActiveState || '', failed: one.ActiveState === 'failed',
        pid, up: proc ? proc.up : 0, paused: Boolean(proc && proc.stat.startsWith('T')),
        cpu: Math.round(family.reduce((sum, p) => sum + p.cpu, 0) * 10) / 10, mem: family.reduce((sum, p) => sum + p.rss, 0) * 1024 };
    })
    .sort((a, b) => (b.active - a.active) || (b.mine - a.mine) || a.name.localeCompare(b.name));
}

/** The pid's start, in clock ticks since boot (/proc/<pid>/stat, field 22): with the pid, it names one process. */
function startedOf(pid) {
  try {
    const stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
    return Number(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[19]) || 0;
  } catch { return 0; }
}
const cgroupOf = (pid) => { try { return fs.readFileSync(`/proc/${pid}/cgroup`, 'utf8').trim().split('/').pop(); } catch { return ''; } };
const cwdOf = (pid) => { try { return fs.readlinkSync(`/proc/${pid}/cwd`); } catch { return ''; } };
const commOf = (pid) => { try { return fs.readFileSync(`/proc/${pid}/comm`, 'utf8').trim(); } catch { return ''; } };

/**
 * @param {{self?:number, ownDir?:string, run?:Function, signal?:(pid:number, sig:string)=>void}} [opts] run and signal are replaced in tests
 */
function createBackground({ self = process.pid, ownDir = path.join(os.homedir(), '.config', 'systemd', 'user'), run: exec = run,
  signal = (pid, sig) => process.kill(pid, sig), readStarted = startedOf } = {}) {
  // What was listed last: only these may be acted on.
  let last = { programs: [], services: [], procs: [] };

  async function procsNow() {
    return parsePs(await exec('ps', ['-u', String(os.userInfo().uid), '-o', 'pid=,ppid=,stat=,etimes=,pcpu=,rss=,args=']));
  }

  /** @returns {Promise<{programs:object[], services:object[]}>} */
  async function list() {
    const [procs, ss, units] = await Promise.all([procsNow(), exec('ss', ['-ltnpH']),
      exec('systemctl', ['--user', 'list-units', '--type=service', '--all', '--no-legend', '--plain'])]);
    const comms = new Map(procs.map((one) => [one.pid, commOf(one.pid)]));
    const programs = programsOf({ procs, ports: parseSs(ss), cgroupOf, cwdOf, startedOf: readStarted, comms, self });
    let own = [];
    try { own = fs.readdirSync(ownDir).filter((name) => name.endsWith('.service')); } catch { /* none of their own */ }
    const names = [...new Set(String(units).split('\n').map((line) => line.trim().split(/\s+/)[0]).filter((name) => /\.service$/.test(name)).concat(own))];
    const shown = names.length ? parseShow(await exec('systemctl', ['--user', 'show', '-p', 'Id,MainPID,FragmentPath,ActiveState,SubState,Description', '--', ...names])) : [];
    const services = servicesOf(shown, ownDir, procs);
    last = { programs, services, procs };
    return { programs, services };
  }

  const descendants = (pid, procs) => {
    const out = [];
    const walk = (at) => procs.filter((one) => one.ppid === at).forEach((one) => { out.push(one.pid); walk(one.pid); });
    walk(pid);
    return out;
  };

  /** The window a process is shown in: its own or an ancestor's, or for one inside tmux, the terminal attached to its session. */
  async function findWindow(pid) {
    let clients = [];
    try { clients = JSON.parse(await exec('hyprctl', ['clients', '-j'])); } catch { return ''; }
    const byPid = new Map(clients.map((one) => [one.pid, one.address]));
    const procs = await procsNow();
    const parent = new Map(procs.map((one) => [one.pid, one.ppid]));
    const climb = (start) => { let at = start; for (let i = 0; at > 1 && i < 64; i += 1) { if (byPid.has(at)) return byPid.get(at); at = parent.get(at) || 0; } return ''; };
    const direct = climb(pid);
    if (direct) return direct;
    // Inside tmux: the pane is a child of the tmux server; the terminal showing it is a client attached to that session.
    let at = pid;
    for (let i = 0; at > 1 && i < 64; i += 1) {
      const proc = procs.find((one) => one.pid === at);
      if (proc && /^tmux\b/.test(proc.args)) {
        const socket = (proc.args.match(/\s-L\s+(\S+)/) || [])[1];
        const base = socket ? ['-L', socket] : [];
        const panes = await exec('tmux', [...base, 'list-panes', '-a', '-F', '#{pane_pid} #{session_name}']);
        const ancestorsOf = (p) => { const out = [p]; let q = p; for (let j = 0; q > 1 && j < 64; j += 1) { q = parent.get(q) || 0; out.push(q); } return out; };
        const chain = ancestorsOf(pid);
        const session = (String(panes).split('\n').map((line) => line.split(' ')).find(([panePid]) => chain.includes(Number(panePid))) || [])[1];
        if (!session) return '';
        const attached = await exec('tmux', [...base, 'list-clients', '-t', session, '-F', '#{client_pid}']);
        for (const one of String(attached).split('\n').map(Number).filter(Boolean)) { const found = climb(one); if (found) return found; }
        return '';
      }
      at = parent.get(at) || 0;
    }
    return '';
  }

  async function focus(pid) {
    const address = await findWindow(pid);
    if (!address) return { ok: false, error: '找不到它的視窗：它可能在背景執行，沒有開在哪個終端機裡' };
    // Hyprland's Lua config first; the older dispatcher where that is not understood.
    const lua = await exec('hyprctl', ['dispatch', `hl.dsp.focus({ window = "address:${address}" })`]);
    if (!/^ok/.test(lua.trim())) await exec('hyprctl', ['dispatch', 'focuswindow', `address:${address}`]);
    return { ok: true };
  }

  /** A program listed last time, the same process still (same id, same start). */
  function program(pid, started) {
    return last.programs.find((one) => one.pid === pid && one.started === started && readStarted(pid) === started) || null;
  }

  /**
   * @param {{kind:'program'|'service'|'window', act:string, pid?:number, started?:number, unit?:string}} what
   * @returns {Promise<{ok:boolean, error?:string}>}
   */
  async function act({ kind, act: doing, pid, started, unit }) {
    if (kind === 'window') return Number.isInteger(pid) && pid > 1 ? focus(pid) : { ok: false, error: '沒有這個程式' };
    if (kind === 'program') {
      const one = program(Number(pid), Number(started));
      if (!one) return { ok: false, error: '這個程式已經不在了，清單剛更新' };
      if (doing === 'focus') return focus(one.pid);
      if (one.self && doing !== 'focus') return { ok: false, error: 'Flaude 自己不能從這裡停：關掉它這一頁也就沒了。要停請在終端機打 flaude stop' };
      const family = [one.pid, ...descendants(one.pid, await procsNow())];
      const sig = { stop: 'SIGTERM', pause: 'SIGSTOP', resume: 'SIGCONT' }[doing];
      if (!sig) return { ok: false, error: '不會做這件事' };
      // Paused ones are woken first, or they would never hear the request to end.
      if (doing === 'stop' && one.paused) family.forEach((p) => { try { signal(p, 'SIGCONT'); } catch { /* gone */ } });
      family.forEach((p) => { try { signal(p, sig); } catch { /* already gone */ } });
      return { ok: true };
    }
    if (kind === 'service') {
      const one = last.services.find((s) => s.unit === unit);
      if (!one) return { ok: false, error: '沒有這個服務' };
      if (doing === 'focus') return one.pid ? focus(one.pid) : { ok: false, error: '它沒有在跑' };
      const args = { start: ['start', unit], stop: ['stop', unit], restart: ['restart', unit],
        pause: ['kill', '--signal=SIGSTOP', unit], resume: ['kill', '--signal=SIGCONT', unit] }[doing];
      if (!args) return { ok: false, error: '不會做這件事' };
      const out = await new Promise((resolve) => execFile('systemctl', ['--user', ...args], { timeout: 15000 }, (err, stdout, stderr) => resolve(err ? String(stderr || err.message).trim() : '')));
      return out ? { ok: false, error: out.split('\n')[0] } : { ok: true };
    }
    return { ok: false, error: '不會做這件事' };
  }

  return { list, act, findWindow };
}

/** Where nothing of this machine may be read or touched (a test copy): an empty background. */
const NO_BACKGROUND = { list: async () => ({ programs: [], services: [] }), act: async () => ({ ok: false, error: '這份 Flaude 看不到這台電腦的程式' }) };

module.exports = { createBackground, parsePs, parseSs, parseShow, programsOf, servicesOf, nameOf, NO_BACKGROUND, PLUMBING };
