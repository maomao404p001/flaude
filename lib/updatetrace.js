/**
 * One line per step of an update (fetch, check, swap, restart, the new server up or not, put back), with the
 * time and the process, appended to the file FLAUDE_UPDATE_TRACE names. Off unless that is set: it is for
 * finding which step of an update or a rollback stood still (test/selfupdate.test.js sets it).
 */
const fs = require('fs');

/** @param {string} what */
function trace(what) {
  const file = process.env.FLAUDE_UPDATE_TRACE;
  if (!file) return;
  try { fs.appendFileSync(file, `${new Date().toISOString()} ${process.pid} ${what}\n`); } catch { /* a trace never stops an update */ }
}

module.exports = { trace };
