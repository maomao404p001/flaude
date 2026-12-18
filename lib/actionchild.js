#!/usr/bin/env node
/**
 * The process one action runs in (started by lib/actionrun.js, in the target folder). It is told which run.js,
 * which folder and which blanks; it gives the action its few tools, all of which stay inside that folder, and
 * answers with what was changed. The action's code gets no `require`: the tools are how it reads and writes.
 */
const fs = require('fs');
const path = require('path');
const { createCss } = require('./actioncss');

const MAX_FILE = 4 * 1024 * 1024;
const MAX_LIST = 5000;
const SKIP = ['.git', 'node_modules'];

/** The tools of one run, and the list of what they changed. */
function toolsFor(dir) {
  const root = fs.realpathSync(dir);
  let changed = [];
  const inside = (full) => full === root || full.startsWith(`${root}${path.sep}`);

  /** The real place of a path that may not exist yet: its nearest folder that does, resolved, then the rest. */
  function realOf(full) {
    let at = full;
    let rest = [];
    for (let depth = 0; depth < 200; depth += 1) {
      try { return path.join(fs.realpathSync(at), ...rest); } catch { rest = [path.basename(at)].concat(rest); at = path.dirname(at); }
    }
    return full;
  }

  function place(rel) {
    if (typeof rel !== 'string' || !rel.trim() || rel.includes('\0')) throw new Error('a path must be a non-empty string');
    if (path.isAbsolute(rel) || /^[a-zA-Z]:/.test(rel)) throw new Error(`"${rel}" is not a path inside the project`);
    const full = path.resolve(root, rel);
    if (!inside(full) || !inside(realOf(full))) throw new Error(`"${rel}" is outside the project`);
    const parts = path.relative(root, full).split(path.sep);
    if (parts[0] === '.git') throw new Error('an action does not touch .git');
    return { full, rel: parts.join('/') };
  }

  const note = (rel) => { if (!changed.includes(rel)) changed = changed.concat(rel); };

  function read(rel) {
    const { full } = place(rel);
    if (fs.statSync(full).size > MAX_FILE) throw new Error(`"${rel}" is too large to read`);
    return fs.readFileSync(full, 'utf8');
  }

  function write(rel, text) {
    const at = place(rel);
    if (typeof text !== 'string') throw new Error('write takes text');
    if (Buffer.byteLength(text) > MAX_FILE) throw new Error(`"${rel}" would be too large`);
    if (fs.existsSync(at.full) && fs.readFileSync(at.full, 'utf8') === text) return false;
    fs.mkdirSync(path.dirname(at.full), { recursive: true });
    fs.writeFileSync(at.full, text);
    note(at.rel);
    return true;
  }

  /** Every match of `from` (text, or a RegExp) in one file; the number replaced. */
  function replace(rel, from, to) {
    const before = read(rel);
    let count = 0;
    const put = (...match) => { count += 1; return typeof to === 'function' ? String(to(...match)) : String(to); };
    const after = from instanceof RegExp
      ? before.replace(from.global ? from : new RegExp(from.source, `${from.flags}g`), put)
      : before.split(String(from)).reduce((all, piece, n) => (n === 0 ? piece : all + put(String(from)) + piece), '');
    if (count > 0) write(rel, after);
    return count;
  }

  /** The files under a folder of the project (all of them by default), as paths from the project's top. */
  function list(rel = '.') {
    const start = rel === '.' || rel === '' ? { full: root, rel: '' } : place(rel);
    const found = [];
    const walk = (folder, under) => {
      fs.readdirSync(folder, { withFileTypes: true }).forEach((entry) => {
        if (found.length >= MAX_LIST || SKIP.includes(entry.name)) return;
        const name = under ? `${under}/${entry.name}` : entry.name;
        if (entry.isDirectory()) walk(path.join(folder, entry.name), name);
        else if (entry.isFile()) found.push(name);
      });
    };
    walk(start.full, start.rel);
    return found.sort();
  }

  const exists = (rel) => fs.existsSync(place(rel).full);

  function remove(rel) {
    const at = place(rel);
    if (!fs.existsSync(at.full)) return false;
    if (!fs.statSync(at.full).isFile()) throw new Error(`"${rel}" is not a file`);
    fs.rmSync(at.full);
    note(at.rel);
    return true;
  }

  // tools.css.change: the one stylesheet rule an `element` blank names (lib/actioncss.js), through the tools above.
  return { tools: { read, write, replace, list, exists, remove, css: createCss({ read, write, list }) }, changed: () => changed };
}

/** run.js as a function: its text, evaluated with `module` and `exports` only. */
function load(file) {
  const source = fs.readFileSync(file, 'utf8');
  const module = { exports: {} };
  // eslint-disable-next-line no-new-func
  new Function('module', 'exports', 'require', `${source}\n//# sourceURL=run.js`)(module, module.exports, undefined);
  const run = typeof module.exports === 'function' ? module.exports : module.exports && module.exports.run;
  if (typeof run !== 'function') throw new Error('run.js must export one function');
  return run;
}

async function runOnce({ file, dir, params }) {
  const kit = toolsFor(dir);
  try {
    const made = await load(file)({ dir: fs.realpathSync(dir), params: { ...params }, tools: kit.tools });
    const note = made && typeof made.note === 'string' ? made.note.slice(0, 500) : '';
    return { ok: true, changed: kit.changed(), note };
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err).slice(0, 500), changed: kit.changed() };
  }
}

if (require.main === module && process.send) {
  process.once('message', (ask) => {
    runOnce(ask).then((answer) => process.send(answer, () => process.exit(0)));
  });
}

module.exports = { toolsFor, runOnce };
