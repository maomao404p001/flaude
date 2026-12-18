/**
 * A scratch Flaude for the replay tests: a data folder, a place for new projects, one open project ("bench", tile
 * c-a) and a made-up library project handed in. Nothing here is used by Flaude itself.
 */
const fs = require('fs');
const { makeRepo, drop, tempDir } = require('./actionfixture');
const { createActionRoutes } = require('../lib/actionroutes');
const { makeProjectFolder } = require('../lib/newproject');

/** @param {{dir:string}} shop the library project (not yet on the list)  @param {object} [benchFiles] the open project's files */
function setUpWith(shop, benchFiles = { 'a.txt': 'a\n' }) {
  const dataDir = tempDir('replay');
  const parent = tempDir('replaynew');
  const work = makeRepo(benchFiles, 'bench');
  let cards = [];
  let opened = [];
  let closed = [];
  const thread = {
    card: (conv, fields, tell = '') => { const id = `card${cards.length + 1}`; cards = cards.concat({ ...fields, id, conv, kind: 'act', tell }); return id; },
    patch: (conv, id, patch) => { cards = cards.map((one) => (one.id === id ? { ...one, ...patch } : one)); return true; },
    item: (conv, id) => cards.find((one) => one.id === id && one.conv === conv) || null,
  };
  const gate = { allows: (file) => file.startsWith(parent) };
  const routes = createActionRoutes({ dataDir, convOf: () => undefined, attach: () => {}, folderOf: (conv) => (conv === 'c-a' ? work : ''), folders: () => [work], projects: { list: async () => [] }, thread,
    replay: { newProject: async (name) => makeProjectFolder({ parent, name, gate }), openTile: (cwd) => { opened = opened.concat(cwd); return `c-new${opened.length}`; }, closeTile: (id) => { closed = closed.concat(id); }, allows: gate.allows } });
  const line = (text, more = {}) => routes.post('/api/actions/line', { id: 'c-a', text, typed: true, ...more });
  const undo = (item) => routes.post('/api/actions/undo', { id: 'c-a', item, typed: true });
  const done = () => { [dataDir, parent].forEach((dir) => fs.rmSync(dir, { recursive: true, force: true })); drop(shop.dir); drop(work); };
  return { dataDir, parent, shop, work, routes, line, undo, done, cards: () => cards, opened: () => opened, closed: () => closed, last: () => cards[cards.length - 1] };
}

module.exports = { setUpWith };
