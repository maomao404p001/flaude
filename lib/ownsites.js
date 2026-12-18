/**
 * His own sites: <data>/sites.json, a short list he writes himself (it opens in a file tile), empty at first.
 *
 *   { "sites": [ { "host": "shop.example.com", "folder": "C:\\code\\shop", "dev": "http://localhost:3000" } ] }
 *
 * When the site a script is asked for is one of these, the change belongs in its source, not in a script laid
 * on top: the Site tool says so and where. Flaude knows nothing else of where or how his sites run.
 */
const fs = require('fs');
const path = require('path');

const FILE = 'sites.json';
const MAX_SITES = 200;
const EMPTY = `${JSON.stringify({ sites: [] }, null, 2)}\n`;

const hostOf = (raw) => { try { return new URL(/^[a-z]+:\/\//i.test(raw) ? raw : `http://${raw}`).host.toLowerCase(); } catch { return ''; } };
const webUrl = (raw) => { try { const url = new URL(raw); return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : ''; } catch { return ''; } };

/** @returns {Array<{host:string, folder:string, dev:string}>} the entries that hold together */
function tidySites(raw) {
  const list = raw && typeof raw === 'object' && Array.isArray(raw.sites) ? raw.sites.slice(0, MAX_SITES) : [];
  return list.filter((one) => one && typeof one.host === 'string' && hostOf(one.host) && typeof one.folder === 'string' && path.isAbsolute(one.folder))
    .map((one) => ({ host: hostOf(one.host), folder: one.folder, dev: typeof one.dev === 'string' ? webUrl(one.dev) : '' }));
}

/** @param {string} dataDir */
function createOwnSites(dataDir) {
  const file = path.join(dataDir, FILE);

  /** The file, made empty when it is not there yet, so it can be opened and written in. */
  function ensure() {
    if (!fs.existsSync(file)) { fs.mkdirSync(dataDir, { recursive: true }); fs.writeFileSync(file, EMPTY, { flag: 'wx' }); }
    return file;
  }

  function list() {
    try { return tidySites(JSON.parse(fs.readFileSync(file, 'utf8'))); } catch { return []; }
  }

  /**
   * The entry for an address: its host with the port when the entry names one, or the host alone.
   * @returns {{host:string, folder:string, dev:string}|null}
   */
  function find(raw) {
    let url;
    try { url = new URL(raw); } catch { return null; }
    const host = url.host.toLowerCase();
    const name = url.hostname.toLowerCase();
    return list().find((one) => one.host === host) || list().find((one) => one.host === name) || null;
  }

  return { find, list, ensure, file };
}

module.exports = { createOwnSites, tidySites, FILE };
