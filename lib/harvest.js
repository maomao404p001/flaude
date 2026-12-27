/**
 * 全收: the reports done are taken and the projects they were done in pushed, each with the commits it sent. A project
 * with a check still at work, asking, or not yet passed by the reviewer is not pushed: what it has not finished would go with it.
 */
const fs = require('fs');
const path = require('path');
// A check row as its project's (one on Flaude works in a copy of it).
const asProject = (row) => (row && row.check && row.check.project ? { ...row, cwd: row.check.project } : row);
const { execFile } = require('child_process');
const { cardOf, owesTodo } = require('../public/checkface.js');
const { baseName } = require('./projects');

const PUSH_MS = 180000;
const LOOK_MS = 30000;
const NOTE_MAX = 160;
// How many projects are pushed at once.
const AT_ONCE = 3;
// How many of the files the remote brings are looked at against the ignored ones here.
const IGNORED_LOOK = 200;
// The commits a push shows, newest last; and how long each subject is kept.
const COMMITS_MAX = 60;
const SUBJECT_MAX = 120;

/** The project's page on GitHub, from its remote's address: '' when it is not on GitHub. */
function webOf(address) {
  const hit = String(address || '').trim().match(/github\.com[:/]+([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/i);
  return hit ? `https://github.com/${hit[1]}/${hit[2]}` : '';
}

/** What this push sends: its commits (oldest first) and where on GitHub they can be looked at. */
async function sentOf(cwd, remote, there, exists, target) {
  // Counted from the branch it goes to: commits up on GitHub already as another branch (a check's own) go into this one now.
  const range = exists ? [`${there}..HEAD`] : ['HEAD', '--not', `--remotes=${remote}`];
  const listed = await git(cwd, ['log', '--format=%h%x09%s', '-n', String(COMMITS_MAX), ...range], LOOK_MS);
  const commits = (listed.ok ? listed.out.split(/\r?\n/).filter(Boolean) : []).reverse()
    .map((line) => { const [sha, ...rest] = line.split('\t'); return { sha, subject: rest.join('\t').slice(0, SUBJECT_MAX) }; });
  const web = webOf((await git(cwd, ['remote', 'get-url', remote], LOOK_MS)).out);
  const from = exists ? (await git(cwd, ['rev-parse', '--short=12', there], LOOK_MS)).out : '';
  const to = (await git(cwd, ['rev-parse', '--short=12', 'HEAD'], LOOK_MS)).out;
  const url = !web ? '' : from && to ? `${web}/compare/${from}...${to}` : `${web}/commits/${encodeURIComponent(target)}`;
  return { commits, url };
}

const dirKey = (dir) => String(dir || '').replace(/[\\/]+$/, '').toLowerCase();
// At work in a folder: a check going or asking, or any conversation answering there now. A 官網 check holds the site's repo too.
// A check done but not yet passed by the reviewer holds its project too: its commits are on the branch a push sends.
const atWork = (row) => Boolean((row.check && row.job && (row.job.state === 'run' || row.job.state === 'wait' || (row.job.state === 'review' && row.audited === false && row.auditState !== 'fail')))
  || (row.mode && row.mode !== 'idle'));
// And the folder it commits in beside its project's (the site's, the blog's), as it was recorded when it started.
// Only for the kinds that commit in a folder of their own (a check on Flaude has its copy there, and that is never pushed).
// 寫文章 changes nothing in its project: it holds and pushes the blog alone.
const heldBy = (row, siteDir) => {
  const kind = row.check && row.check.kind;
  if (kind === 'post') return row.check.dir ? [row.check.dir] : [];
  return [row.cwd].concat(kind === 'site' && (row.check.dir || siteDir) ? [row.check.dir || siteDir] : []);
};

function git(cwd, args, timeout) {
  return new Promise((resolve) => {
    execFile('git', args, { cwd, timeout, windowsHide: true, encoding: 'utf8', env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } },
      (err, out, errOut) => resolve({ ok: !err, out: String(out || '').trim(), err: String(errOut || (err && err.message) || '').trim() }));
  });
}

// What git said, without an address's password in it, in one short line: the refusal itself, not the hints after it.
const noteOf = (text) => String(text).replace(/\/\/[^/@\s]+@/g, '//').split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
  .filter((line) => !/^(To |remote: *$|hint:)/.test(line)).slice(-1)[0] || '';

const fail = (note) => ({ state: 'fail', note: String(note).slice(0, NOTE_MAX) });

/** The remote branch everyone sees (origin/HEAD): the line a push to it goes live on. '' when it cannot be told. */
async function defaultOf(cwd, remote) {
  const known = await git(cwd, ['symbolic-ref', '-q', '--short', `refs/remotes/${remote}/HEAD`], LOOK_MS);
  if (known.ok && known.out.startsWith(`${remote}/`)) return known.out.slice(remote.length + 1);
  const asked = await git(cwd, ['ls-remote', '--symref', remote, 'HEAD'], LOOK_MS);
  const hit = asked.ok && asked.out.match(/^ref: refs\/heads\/(\S+)\s+HEAD/m);
  return hit ? hit[1] : '';
}

/**
 * Why what is new here may not be put on top of the remote now: '' when it may. Not over the person's work not yet
 * committed, nor a merge or rebase of theirs halfway, nor a history the remote rewrote (its dropped commits would come
 * back), nor over a file of theirs that git ignores and the remote now has.
 */
async function notToMove(cwd, there, before) {
  const dirty = await git(cwd, ['status', '--porcelain', '--untracked-files=no'], LOOK_MS);
  if (!dirty.ok || dirty.out) return 'GitHub 上有新的 commit，這裡又有還沒 commit 的改動，先不動';
  for (const name of ['rebase-apply', 'rebase-merge', 'MERGE_HEAD', 'CHERRY_PICK_HEAD']) {
    const at = await git(cwd, ['rev-parse', '--git-path', name], LOOK_MS);
    if (at.ok && fs.existsSync(path.resolve(cwd, at.out))) return '這裡有做到一半的 merge 或 rebase，先不動';
  }
  if (before && !(await git(cwd, ['merge-base', '--is-ancestor', before, there], LOOK_MS)).ok) return 'GitHub 上的歷史被改寫過，要手動合';
  const coming = (await git(cwd, ['diff', '--name-only', 'HEAD', there], LOOK_MS)).out.split(/\r?\n/).filter(Boolean).slice(0, IGNORED_LOOK);
  const mine = coming.length ? await git(cwd, ['ls-files', '--others', '--ignored', '--exclude-standard', '--', ...coming], LOOK_MS) : { out: '' };
  return mine.out ? `GitHub 上新加的檔會蓋掉這裡被忽略的 ${mine.out.split(/\r?\n/)[0]}，先不動` : '';
}

/**
 * One project pushed: its branch goes up to the branch it follows, or to one of the same name. Behind the remote,
 * it is put on top of what is there first (a conflict is left for the person, nothing is forced).
 * @returns {Promise<{state:string, note:string}>}
 */
async function pushOne(cwd) {
  const branch = await git(cwd, ['symbolic-ref', '-q', '--short', 'HEAD'], LOOK_MS);
  if (!branch.ok) return fail(noteOf(branch.err) || '不在任何分支上（detached HEAD），沒推');
  const upstream = await git(cwd, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}'], LOOK_MS);
  const remotes = (await git(cwd, ['remote'], LOOK_MS)).out.split(/\r?\n/).filter(Boolean);
  // Not to be tried again by itself: nothing changes it but the person making the repository.
  if (!remotes.includes('origin')) return { ...fail('沒有設定遠端 origin（GitHub），沒推'), stuck: true };
  const [named, ...rest] = upstream.ok ? upstream.out.split('/') : [];
  // Only ever to origin: one that follows another remote (a fork's upstream) is someone else's.
  if (named && remotes.includes(named) && named !== 'origin') return fail(`${branch.out} 跟的是遠端 ${named}，不是 origin，沒推`);
  const remote = 'origin';
  const target = named === 'origin' && rest.length ? rest.join('/') : branch.out;
  const there = `refs/remotes/${remote}/${target}`;
  const before = await git(cwd, ['rev-parse', '-q', '--verify', there], LOOK_MS);
  const fetched = await git(cwd, ['fetch', '-q', remote], PUSH_MS);
  if (!fetched.ok) return fail(noteOf(fetched.err) || '抓不到遠端');
  const exists = (await git(cwd, ['rev-parse', '-q', '--verify', there], LOOK_MS)).ok;
  if (exists && !(await git(cwd, ['merge-base', '--is-ancestor', there, 'HEAD'], LOOK_MS)).ok) {
    const why = await notToMove(cwd, there, before.ok ? before.out : '');
    if (why) return fail(`${why}（${target}）`);
    const moved = await git(cwd, ['rebase', there], PUSH_MS);
    if (!moved.ok) { await git(cwd, ['rebase', '--abort'], LOOK_MS); return fail(`跟 GitHub 上新的 commit 衝突，要手動合（${target}）`); }
  }
  const ahead = exists ? await git(cwd, ['rev-list', '--count', `${there}..HEAD`], LOOK_MS) : { ok: true, out: '' };
  const count = Number(ahead.out) || 0;
  if (exists && count === 0) return { state: 'ok', note: '沒有新的 commit，不用推' };
  const sent = await sentOf(cwd, remote, there, exists, target);
  // Only this branch, whatever push.default says; a new one is followed from now on.
  const pushed = await git(cwd, ['push', ...(upstream.ok ? [] : ['-u']), remote, `HEAD:refs/heads/${target}`], PUSH_MS);
  if (!pushed.ok) return fail(noteOf(pushed.err) || 'push 失敗');
  const live = await defaultOf(cwd, remote);
  const what = exists ? `推了 ${count} 個 commit` : `推上分支 ${target}`;
  return live && live !== target ? { state: 'branch', note: `${what}，在分支 ${target}，還沒進主線 ${live}`, ...sent } : { state: 'ok', note: what, ...sent };
}

/** Where 全收 would push, from the conversations as they are: the reports to take, the folders, which wait. */
/** What holds a folder, in a few words: the check at work there and how it stands, or a conversation answering. */
function whyOf(row, labelOf) {
  if (!row.check) return '有對話在跑';
  const label = labelOf(row.check.kind);
  return row.job.state === 'wait' ? `${label}在等你回答` : row.job.state === 'review' ? `${label}審查中` : `${label}在跑`;
}

function planOf(given, siteDir, selfDir = '', labelOf = (kind) => kind) {
  const rows = given.map(asProject);
  // Looked over and passed (lib/audit.js); one still being looked over, or not passed, holds its project back.
  const reports = rows.filter((row) => row.check && row.job && row.job.state === 'review' && row.audited !== false);
  const busy = new Set(rows.filter(atWork).flatMap((row) => heldBy(row, siteDir)).map(dirKey));
  const dirs = reports.flatMap((row) => heldBy(row, siteDir));
  const seen = new Set();
  const targets = dirs.filter((dir) => { const key = dirKey(dir); if (!dir || seen.has(key)) return false; seen.add(key); return true; })
    .map((cwd) => ({ cwd, name: baseName(cwd), busy: busy.has(dirKey(cwd)), own: Boolean(selfDir) && dirKey(cwd) === dirKey(selfDir) }));
  // Why each folder waits: what the person is asked first, else what is at work.
  const why = new Map();
  rows.filter(atWork).sort((a, b) => Number(Boolean(b.job && b.job.state === 'wait')) - Number(Boolean(a.job && a.job.state === 'wait')))
    .forEach((row) => heldBy(row, siteDir).forEach((dir) => { if (!why.has(dirKey(dir))) why.set(dirKey(dir), whyOf(row, labelOf)); }));
  return { reports, targets, busy, why };
}

// How many lines of the feed are kept: the screen shows the last of them.
const FEED_MAX = 400;
// 全收 left on looks again this often: a check passed since goes up by itself.
const WATCH_MS = 15000;
// A project pushed is left on the screen's chips this long.
const SHOWN_MS = 24 * 3600 * 1000;
// Things asked of the person kept at most.
const TODOS_MAX = 50;

/**
 * 全收. Typed once, it is left on: every report done and passed is taken, and its project pushed as soon as nothing else
 * is at work there; a night of checks goes up one project after another. What it does is a feed of lines (taken, each
 * commit sent, pushed) the 全收 screen plays out (public/harvestscreen.js). Kept in the data folder, on across restarts.
 */
function createHarvest({ workspace, rowsNow, siteDir = '', selfDir = '', dataDir = '', push = pushOne, now = Date.now, labelOf = (kind) => kind, watchMs = WATCH_MS }) {
  const file = dataDir ? path.join(dataDir, 'harvest.json') : '';
  const read = () => { try { const got = JSON.parse(fs.readFileSync(file, 'utf8')); return Array.isArray(got.items) ? got : null; } catch { return null; } };
  // todos: what the cards of reports taken ask the person to do by hand, kept until they say it is done.
  const blank = { at: 0, going: false, watch: false, taken: 0, items: [], feed: [], seq: 0, total: { projects: 0, commits: 0 }, todos: [] };
  // A push cut off by a restart goes again.
  const was = (file && read()) || {};
  let state = { ...blank, ...was, going: false, items: (was.items || []).map((one) => (one.state === 'run' ? { ...one, state: 'queued' } : one)) };
  const keep = () => { if (file) try { fs.writeFileSync(file, JSON.stringify(state)); } catch { /* kept for this run */ } };
  let finishing = Promise.resolve();
  let busyRound = false;
  let retryNext = false;

  const set = (cwd, change) => { state = { ...state, items: state.items.map((one) => (dirKey(one.cwd) === dirKey(cwd) ? { ...one, ...change } : one)) }; keep(); };
  const say = (lines) => {
    const added = lines.map((line, i) => ({ n: state.seq + i + 1, at: now(), ...line }));
    state = { ...state, seq: state.seq + added.length, feed: state.feed.concat(added).slice(-FEED_MAX) };
    keep();
  };
  const upsert = (one, change) => {
    const there = state.items.some((item) => dirKey(item.cwd) === dirKey(one.cwd));
    state = { ...state, items: there ? state.items : state.items.concat({ cwd: one.cwd, name: one.name, state: 'queued', note: '' }) };
    set(one.cwd, change);
  };

  /** What 全收 would do now. */
  async function preview() {
    const { reports, targets } = planOf(await rowsNow(), siteDir, selfDir);
    return { ids: reports.map((row) => row.id), take: reports.length, push: targets.filter((one) => !one.busy && !one.own).map((one) => one.name), wait: targets.filter((one) => one.busy && !one.own).map((one) => one.name) };
  }

  async function pushOneOf(one) {
    // Looked at again just before: a check may have begun there since.
    let held;
    try { held = planOf(await rowsNow(), siteDir, selfDir).busy; } catch { set(one.cwd, { state: 'skip', note: '看不出那裡有沒有事在做，先不推' }); return; }
    if (held.has(dirKey(one.cwd))) { set(one.cwd, { state: 'skip', note: '又有事在這裡做，等它做完再推' }); return; }
    set(one.cwd, { state: 'run', note: '' });
    say([{ name: one.name, kind: 'push', text: '推送中' }]);
    let done;
    try { done = await push(one.cwd); } catch (err) { done = { state: 'fail', note: noteOf(err.message) }; }
    const commits = Array.isArray(done.commits) ? done.commits : [];
    const up = done.state === 'ok' || done.state === 'branch';
    set(one.cwd, { state: done.state, note: done.note, url: done.url || '', commits: commits.length, owed: !up, doneAt: now(), stuck: Boolean(done.stuck) });
    // Nothing new to send is said quietly: not a project pushed.
    const kind = !up ? 'fail' : !commits.length ? 'noop' : done.state === 'branch' ? 'branch' : 'done';
    say(commits.filter(() => up).map((one_) => ({ name: one.name, kind: 'commit', text: one_.subject, sha: one_.sha }))
      .concat({ name: one.name, kind, text: done.note, url: kind === 'noop' ? '' : done.url || '' }));
    if (up && commits.length) state = { ...state, total: { projects: state.total.projects + 1, commits: state.total.commits + commits.length } };
    keep();
  }

  async function pushAll(list) {
    let waiting = list;
    const lane = async () => {
      while (waiting.length) {
        const [one, ...rest] = waiting;
        waiting = rest;
        await pushOneOf(one);
      }
    };
    await Promise.all(Array.from({ length: AT_ONCE }, lane));
  }

  /**
   * One look: the reports done whose project nothing else is at work in are taken, and those projects pushed.
   * retry: what did not go up before (refused, or left for later) is tried again too: the person typed 全收.
   */
  async function round(asked) {
    if (busyRound) return { ok: true, taken: 0, pushing: 0 };
    busyRound = true;
    const retry = asked || retryNext;
    retryNext = false;
    state = { ...state, going: true };
    try {
      const { reports, busy, why } = planOf(await rowsNow(), siteDir, selfDir, labelOf);
      // What waits says, each look, what it waits on now.
      state = { ...state, items: state.items.map((one) => (one.state === 'skip' && !one.own ? { ...one, note: why.get(dirKey(one.cwd)) || '沒事在做了，下次全收就推' } : one)) };
      const free = reports.filter((row) => heldBy(row, siteDir).every((dir) => !busy.has(dirKey(dir))));
      const took = [];
      for (const row of free) {
        // Read before it is taken: taken, its tile goes.
        const card = cardOf(((workspace.row && workspace.row(row.id)) || {}).answer || row.reply || '');
        const done = await workspace.jobAct(row.id, 'take');
        if (!done || done.error) continue;
        took.push(row);
        const name = baseName(row.cwd);
        const label = `${labelOf(row.check.kind)}健檢`;
        say([{ name, kind: 'card', text: label, card }]);
        if (owesTodo(card)) state = { ...state, todos: (state.todos || []).concat({ n: state.seq, name, label, todo: card.todo, at: now() }).slice(-TODOS_MAX) };
      }
      const taken = took.length;
      const seen = new Set();
      // Only where a report was taken: its work was looked over.
      const targets = took.flatMap((row) => heldBy(row, siteDir)).filter((dir) => { const key = dirKey(dir); if (seen.has(key)) return false; seen.add(key); return true; })
        .map((cwd) => ({ cwd, name: baseName(cwd) }));
      // Again by itself: only what a report taken was owed and did not get (another check began there, a restart cut it).
      // What failed, was left for later, or went up only as a branch (merged since, maybe) goes again when the person types 全收.
      const again = state.items.filter((one) => !one.own && !seen.has(dirKey(one.cwd)) && !busy.has(dirKey(one.cwd))
        && ((one.owed && ['skip', 'queued'].includes(one.state)) || (retry && !one.stuck && ['skip', 'queued', 'fail', 'branch'].includes(one.state))));
      const own = targets.filter((one) => selfDir && dirKey(one.cwd) === dirKey(selfDir));
      // Flaude itself is published from its release branch, never by pushing what it runs from.
      own.forEach((one) => upsert(one, { state: 'skip', own: true, note: 'Flaude 自己走 release 發版，這裡不推' }));
      const go = targets.filter((one) => !own.includes(one)).concat(again);
      go.forEach((one) => upsert(one, { state: 'queued', note: '', owed: true }));
      // Pushed a day ago and not since: off the chips. One up only as a branch stays: it is not live yet.
      state = { ...state, at: now(), taken: state.taken + taken,
        items: state.items.filter((one) => !(one.state === 'ok' && one.doneAt && now() - one.doneAt > SHOWN_MS)) };
      keep();
      await pushAll(go);
      return { ok: true, taken, pushing: go.length };
    } finally {
      busyRound = false;
      state = { ...state, going: false };
      keep();
    }
  }

  /** The person typed 全收: it is left on from now, and goes now, with what did not go up before. */
  async function run() {
    const was = state.watch;
    // Turned on afresh: counted from zero, and what went up before is off the chips.
    state = { ...state, watch: true, ...(was ? {} : { taken: 0, total: { projects: 0, commits: 0 }, items: state.items.filter((one) => one.state !== 'ok') }) };
    if (!was) say([{ name: '', kind: 'start', text: '全收開著：做完、審過的專案，一個一個推上去' }]);
    keep();
    // A press while a look is under way: that look goes on, and the next one (soon) has what this press would.
    if (!busyRound) finishing = round(true).catch(() => undefined);
    else retryNext = true;
    return { ok: true, watch: true };
  }

  /** A thing the person was asked to do by hand, done: off the list. */
  function doneTodo(n) {
    state = { ...state, todos: (state.todos || []).filter((one) => one.n !== n) };
    keep();
    return { ok: true };
  }

  /** Off: what is being pushed finishes, nothing new starts. */
  function stopWatch() {
    if (state.watch) say([{ name: '', kind: 'stop', text: '全收關了' }]);
    state = { ...state, watch: false };
    keep();
    return { ok: true };
  }

  const timer = watchMs ? setInterval(() => { if (state.watch && !busyRound) finishing = round(false).catch(() => undefined); }, watchMs) : null;
  if (timer && timer.unref) timer.unref();

  return { preview, run, stopWatch, doneTodo, round, state: () => state, settled: () => finishing, stop: () => timer && clearInterval(timer) };
}

module.exports = { createHarvest, planOf, pushOne, noteOf, webOf };
