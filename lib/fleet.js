/**
 * The sessions that run outside this Flaude (a terminal, another Flaude): which are alive, which
 * are at work, and whose turn ended unseen. Read from Claude Code's own files through lib/running.js;
 * nothing here starts, ends or writes to another process. State lives inside createFleet().
 */
const Unread = require('../public/unread.js');

/**
 * @param {{running:{list:()=>Array}, now:()=>number, ownPids:()=>number[], holds:(sessionId:string)=>number}} deps
 *   ownPids: the claude processes this Flaude started, those it let go of too; holds: how many of them are on a session right now
 */
function createFleet({ running, now, ownPids, holds }) {
  let working = {};

  /** Every process on a session that is not one of Flaude's own. */
  function holders(sessionId) {
    if (!sessionId) return [];
    const all = running.list().filter((one) => one.id === sessionId);
    const pids = ownPids();
    const others = all.filter((one) => !pids.includes(one.pid));
    // A claude started through a shell shim has another pid than the one Flaude knows: as many as it has there and were not known are its own.
    return others.slice(Math.max(0, holds(sessionId) - (all.length - others.length)));
  }

  /** Flaude's own processes on a session: the ones holders() leaves out. */
  function own(sessionId) {
    const others = holders(sessionId).map((one) => one.pid);
    return running.list().filter((one) => one.id === sessionId && !others.includes(one.pid));
  }

  /** The sessions alive outside, one entry a session: at work when any process on it is. */
  function outside() {
    const pids = ownPids();
    const seen = running.list().filter((one) => !pids.includes(one.pid));
    const ids = seen.map((one) => one.id).filter((id, i, all) => all.indexOf(id) === i);
    return ids.map((id) => ({ id, of: holders(id) })).filter((one) => one.of.length > 0).map(({ id, of }) => ({
      id, pid: of[0].pid, name: of[0].name, cwd: of[0].cwd, busy: of.some((one) => one.status === 'busy') }));
  }

  /**
   * One look: whose turn ended since the last one.
   * @param {Object<string, number>} unread as it was  @param {(id:string)=>boolean} lookedAt
   * @returns {{unread:Object<string, number>, alive:Array}} what is unread now, of the sessions still alive
   */
  function step(unread, lookedAt) {
    const alive = outside();
    const next = Unread.step(working, unread, alive, now(), (one) => lookedAt(one.id));
    working = next.working;
    return { unread: Unread.prune(next.unread, alive.map((one) => one.id)), alive };
  }

  return { holders, own, outside, step };
}

/** What is said when a conversation is alive somewhere else. */
function heldNote(pid) {
  return `它正開在終端機裡（PID ${pid}），同一場對話不能兩邊同時跑。在清單選它按 Enter 接過來在這裡聊，或按 Alt+B 分一場出來。`;
}

module.exports = { createFleet, heldNote };
