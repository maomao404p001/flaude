/**
 * Where a file tile or a site tile goes on the workspaces (lib/workspace.js), worked out from the workspace as it
 * is: each answer is the changed part of it, for the caller to apply. Nothing here keeps state.
 */
const Spaces = require('../public/spaces.js');

const { at, spaceOf } = Spaces;
const sameFile = (a, b) => (process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b);
/** The open tile of ws.files that `fits`, if there is one. */
const openOne = (ws, fits) => Object.keys(ws.files || {}).find((id) => fits(ws.files[id]) && spaceOf(ws.spaces, id) > 0);

/** A file he opens: beside the focused tile, and focused; a file already open in a tile is gone to instead. */
function placeFile(ws, file, { newId, at: when, from = '' }) {
  const id = openOne(ws, (meta) => !meta.site && sameFile(meta.path, file)) || newId();
  const on = spaceOf(ws.spaces, id) || ws.space;
  // from: the conversation it was opened from, where what is asked under the file goes; the last one to open it.
  const was = (ws.files || {})[id];
  const by = from || (was && was.from) || '';
  return { id, patch: { files: { ...(ws.files || {}), [id]: { path: file, at: when, ...(by ? { from: by } : {}) } }, space: on, spaces: Spaces.put(ws.spaces, on, id) } };
}

/**
 * A site Claude opens (lib/sitetool.js), not he: right after the conversation that asked, on that conversation's
 * workspace; his focus and the workspace he is looking at stay as they are. The same site again is its tile.
 */
function placeSite(ws, { conv, file, site }, { newId, at: when }) {
  const id = openOne(ws, (meta) => meta.site === site) || newId();
  const n = spaceOf(ws.spaces, id) || spaceOf(ws.spaces, conv) || ws.space;
  const space = at(ws.spaces, n);
  const after = space.tiles.includes(conv) ? space.tiles.indexOf(conv) : space.tiles.length - 1;
  const tiles = space.tiles.includes(id) ? space.tiles : space.tiles.slice(0, after + 1).concat(id, space.tiles.slice(after + 1));
  return { id, patch: { files: { ...(ws.files || {}), [id]: { path: file, site, at: when } }, spaces: { ...ws.spaces, [n]: { ...space, tiles } } } };
}

module.exports = { placeFile, placeSite };
