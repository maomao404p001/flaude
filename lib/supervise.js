/**
 * What keeps Flaude running across its own updates: `flaude` starts the server as a child and stays beside it.
 * When the server ends with RESTART_CODE (it has just swapped itself for a new version, lib/updater.js) the
 * child is started again from the new files; when that one does not say it is up within a short time, the
 * previous version is put back and started instead, and the server that comes up says so. Any other end of the
 * server is the end of Flaude. This file is loaded once, before any update, so putting back is done by the
 * version that was known to work.
 */
const fs = require('fs');
const path = require('path');
const { RESTART_CODE, STATE } = require('./updater');
const steps = require('./update');
const { trace } = require('./updatetrace');

const PROBATION_MS = 30000;

/**
 * @param {object} deps
 * @param {()=>import('child_process').ChildProcess} deps.spawnServer a server, with an IPC channel
 * @param {()=>Promise<void>} deps.putBack the previous version back in place
 * @param {(code:number)=>void} deps.exit  @param {(line:string)=>void} deps.say
 * @param {number} [deps.probationMs]
 * @returns {{stop:()=>void}}
 */
function supervise({ spawnServer, putBack, exit, say, probationMs = PROBATION_MS }) {
  let child = null;
  let stopping = false;

  function run(trial) {
    let up = false;
    child = spawnServer();
    trace(`supervise: started ${child.pid}${trial ? ' (new version, on trial)' : ''}`);
    const timer = trial ? setTimeout(() => { if (!up) { trace('supervise: not up in time, ended'); child.kill(); } }, probationMs) : null;
    child.on('message', (message) => { if (message && message.up) { up = true; trace('supervise: up'); if (timer) clearTimeout(timer); } });
    child.on('exit', (code) => {
      trace(`supervise: server ended, code ${code}`);
      if (timer) clearTimeout(timer);
      if (stopping) { exit(code || 0); return; }
      if (code === RESTART_CODE) { say('flaude: 換成新版，重新啟動'); run(true); return; }
      if (trial && !up) {
        say('flaude: 新版起不來，換回原來的版本');
        trace('supervise: putting back');
        putBack().then(() => { trace('supervise: put back'); run(false); }, (err) => { trace(`supervise: put back failed: ${err.message}`); say(`flaude: 換不回原來的版本：${err.message}`); exit(1); });
        return;
      }
      exit(code === null ? 1 : code);
    });
  }

  run(false);
  return { stop: () => { stopping = true; if (child) child.kill(); } };
}

/** The version before the last swap back in place, and update.json saying it was put back. */
function putBackFrom(dataDir, rollback = steps.rollback) {
  return async () => {
    const file = path.join(dataDir, STATE);
    const kept = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (kept.phase !== 'swapped' && kept.phase !== 'arrived') throw new Error('沒有剛換過的版本');
    await rollback(kept);
    fs.writeFileSync(file, JSON.stringify({ ...kept, phase: 'failed', why: '新版起不來，已換回原來的版本' }));
  };
}

module.exports = { supervise, putBackFrom, PROBATION_MS };
