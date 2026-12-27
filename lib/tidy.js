/**
 * The workspace file as it is taken in at start: anything that does not hold together is left out.
 */
const { isUuid } = require('./claude');
const { CONV_ID } = require('./store');
const Spaces = require('../public/spaces.js');

const { allTiles } = Spaces;
const KEEP_CLOSED = 60;
const MAX_MENU = 400;
const EMPTY = { space: 1, spaces: {}, modes: {}, sizes: {}, names: {}, workDir: '', convs: {}, files: {}, outside: {}, menu: [] };
const FILE_ID = /^f-[0-9a-f]{12}$/;

/** A site tile's address (lib/sitetool.js): http or https, nothing else. */
const siteOf = (raw) => { try { const url = new URL(raw); return (url.protocol === 'http:' || url.protocol === 'https:') && raw.length <= 2000 ? url.href : ''; } catch { return ''; } };

/**
 * The file tiles (lib/filedoc.js): an id of that shape with a full path; only open ones are kept. A site tile is
 * one too, with its address beside the path of the script that changes it (none for a site of his own).
 */
function tidyFiles(saved) {
  const all = saved && typeof saved === 'object' ? saved : {};
  const pathOk = (meta) => typeof meta.path === 'string' && meta.path.length <= 1000 && (meta.path.length > 2 || (meta.path === '' && (siteOf(meta.site))));
  return Object.fromEntries(Object.entries(all).filter(([id, meta]) => FILE_ID.test(id) && meta && pathOk(meta) && (meta.site === undefined || siteOf(meta.site)))
    .map(([id, meta]) => [id, { path: meta.path, at: Number.isFinite(meta.at) ? meta.at : 0, ...(meta.site ? { site: siteOf(meta.site) } : {}),
      ...(typeof meta.from === 'string' && /^[\w-]{1,80}$/.test(meta.from) ? { from: meta.from } : {}) }]));
}

/** The / commands as a claude process last listed them, so the menu is there before one has been started. */
function tidyMenu(saved) {
  const short = (value, max) => (typeof value === 'string' ? value.slice(0, max) : '');
  return (Array.isArray(saved) ? saved : []).filter((one) => one && typeof one.name === 'string' && one.name).slice(0, MAX_MENU)
    .map((one) => ({ name: short(one.name, 80), description: short(one.description, 200), hint: short(one.hint, 80), ...(one.builtin === true ? { builtin: true } : {}) }));
}

/** Which sessions in a terminal have an answer not yet read: session id → when its turn ended. */
function tidyOutside(saved) {
  const kept = saved && typeof saved === 'object' ? saved : {};
  return Object.fromEntries(Object.entries(kept).filter(([id, at]) => isUuid(id) && Number.isFinite(at) && at > 0));
}

/** The workspace as saved, with anything that does not hold together left out. */
function tidy(saved, homeDir) {
  const all = saved && saved.convs && typeof saved.convs === 'object' ? saved.convs : {};
  // An id names a file: one that is not Flaude's own shape is not followed.
  const convs = Object.fromEntries(Object.entries(all).filter(([id, meta]) => CONV_ID.test(id) && meta && typeof meta === 'object'));
  const files = tidyFiles(saved && saved.files);
  const { space, spaces } = Spaces.tidy(saved, (id) => Boolean(convs[id] || files[id]));
  const tiles = allTiles(spaces);
  // Closed conversations are kept for the list, the most recent ones. One holding a piece of work (a 健檢 at work,
  // or done and not yet taken) is kept whatever its age: what it came to is there only.
  const holds = (id) => Boolean(convs[id].summary && convs[id].summary.job);
  const closed = Object.keys(convs).filter((id) => !tiles.includes(id) && !holds(id)).sort((a, b) => (convs[b].at || 0) - (convs[a].at || 0));
  const kept = tiles.concat(Object.keys(convs).filter((id) => !tiles.includes(id) && holds(id)), closed.slice(0, KEEP_CLOSED));
  return {
    space,
    spaces,
    modes: Spaces.tidyModes(saved && saved.modes),
    sizes: Spaces.tidySizes(saved && saved.sizes, spaces),
    names: Spaces.tidyNames(saved && saved.names),
    workDir: saved && typeof saved.workDir === 'string' && saved.workDir ? saved.workDir : homeDir,
    // Flaude moves unless the person switched it off here; what the system says about motion does not decide.
    motion: !(saved && saved.motion === false),
    files: Object.fromEntries(Object.entries(files).filter(([id]) => tiles.includes(id))),
    convs: Object.fromEntries(kept.filter((id) => convs[id]).map((id) => [id, { name: '', title: '', slot: 0, at: 0, unreadAt: 0, sessionIds: [], summary: {}, ...convs[id] }])),
    outside: tidyOutside(saved && saved.outside),
    menu: tidyMenu(saved && saved.menu),
    dropped: closed.slice(KEEP_CLOSED),
  };
}

module.exports = { tidy, EMPTY, KEEP_CLOSED, FILE_ID };
