/**
 * The Site tool: Claude changes a site he visits by writing a userscript for it, and checks it on the real site.
 *
 *   {url, name, source}                  a script, whole (a userscript header is written when it has none)
 *   {url, name, old_string, new_string}  a change to the script already there, as Edit makes one
 *
 * One call: the address is looked up in his own sites first (lib/ownsites.js; then the answer is "change the
 * source there", and nothing is written); otherwise LocalMonkey is given the script (lib/monkey.js), the script
 * is written as a file of a project folder of its own, <projects>/tampermonkey-<name>/<name>.user.js (his way:
 * one public repository per script, which he makes himself), a tile beside shows the site as LocalMonkey serves
 * it, and Look opens that address to say what the page does now. The tool writes nowhere else.
 */
const fs = require('fs');
const path = require('path');

const NAME = /^[a-z0-9][a-z0-9-]{0,40}$/;
const SOURCE_MAX = 512 * 1024;
const LOOK_KEYS = ['viewports', 'height', 'measure', 'read', 'steps', 'wait_for'];

const failed = (text) => ({ status: 200, result: { content: [{ type: 'text', text }], isError: true } });

/** A header for a script that came without one: its name, the site's every page, after the page is read. */
function headerFor(name, origin) {
  return ['// ==UserScript==', `// @name         ${name}`, '// @version      0.1.0', `// @match        ${origin}/*`, '// @run-at       document-end', '// @grant        none', '// ==/UserScript==', ''].join('\n');
}

const VERSION = /^(\/\/\s*@version\s+)(\S*?)(\d+)(\s*)$/m;
/**
 * A changed script with its @version raised by one in its last number, when the change left it as it was:
 * Tampermonkey takes a new version only when @version goes up (LocalMonkey's delivery mode). A version the new
 * text sets itself, a new script, and an unchanged one are kept as they are.
 */
function bumped(before, after) {
  if (before === null || before === after) return after;
  const was = VERSION.exec(before);
  const is = VERSION.exec(after);
  if (!was || !is || was[2] + was[3] !== is[2] + is[3]) return after;
  return after.replace(VERSION, (all, lead, head, last, tail) => `${lead}${head}${Number(last) + 1}${tail}`);
}

const hasHeader = (source) => /\/\/\s*==UserScript==/.test(source) && /\/\/\s*==\/UserScript==/.test(source);

/** @returns {{ok:true, value:object}|{ok:false, error:string}} */
function checkSite(args, ownPort) {
  const a = args && typeof args === 'object' ? args : {};
  let url;
  try { url = new URL(String(a.url || '').trim()); } catch { return { ok: false, error: 'Site needs `url`: the address of the site to change, such as https://news.example.com/.' }; }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return { ok: false, error: 'Site changes http or https sites only.' };
  if (url.username || url.password) return { ok: false, error: 'Give the address without a name or password in it: Site carries no logins.' };
  if (['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) && Number(url.port || 80) === Number(ownPort)) return { ok: false, error: 'That is Flaude itself.' };
  if (typeof a.name !== 'string' || !NAME.test(a.name)) return { ok: false, error: '`name` is the script\'s name: lowercase letters, digits and dashes, such as "ptt-no-ads". Its folder is tampermonkey-<name>.' };
  const whole = typeof a.source === 'string';
  const edit = typeof a.old_string === 'string' && typeof a.new_string === 'string';
  if (whole === edit) return { ok: false, error: 'Give either `source` (the whole script) or `old_string` and `new_string` (a change to the script already there).' };
  if ((whole ? a.source : a.new_string).length > SOURCE_MAX) return { ok: false, error: `A script is at most ${SOURCE_MAX / 1024} KB.` };
  if (edit && !a.old_string) return { ok: false, error: '`old_string` is empty: say what to replace.' };
  const look = Object.fromEntries(LOOK_KEYS.filter((key) => a[key] !== undefined).map((key) => [key, a[key]]));
  return { ok: true, value: { url: url.href, origin: url.origin, name: a.name, source: whole ? a.source : null, edit: edit ? { from: a.old_string, to: a.new_string } : null, look } };
}

/**
 * @param {{monkey:object, ownSites:object, scriptsRoot:()=>Promise<string>, look:(call:object)=>Promise<object>, openSite:(conv:string, file:string, site:string)=>void,
 *   attach:(conv:string, tool:string, fields:object)=>void, convOf:(key:string)=>string|undefined, emit:(type:string, data:object)=>void, ownPort:number}} deps
 */
function createSiteTool({ monkey, ownSites, scriptsRoot, look, openSite, attach, convOf, emit, ownPort }) {
  // What LocalMonkey was last given for each script file, so the file's own change on disk is not sent twice.
  let sent = {};

  const fileOf = (root, name) => path.join(root, `tampermonkey-${name}`, `${name}.user.js`);
  const read = (file) => { try { return fs.readFileSync(file, 'utf8'); } catch { return null; } };

  /** The script as it will be: whole, or the one change made to what is on disk. */
  function next(ask, file) {
    if (ask.source !== null) return { ok: true, text: bumped(read(file), hasHeader(ask.source) ? ask.source : headerFor(ask.name, ask.origin) + ask.source) };
    const now = read(file);
    if (now === null) return { ok: false, error: `There is no script ${ask.name} yet (${file}). Give the whole script as \`source\` first.` };
    const at = now.indexOf(ask.edit.from);
    if (at < 0) return { ok: false, error: '`old_string` is not in the script. Nothing was changed.' };
    if (now.indexOf(ask.edit.from, at + 1) >= 0) return { ok: false, error: '`old_string` is in the script more than once: give more of the lines around it. Nothing was changed.' };
    return { ok: true, text: bumped(now, now.slice(0, at) + ask.edit.to + now.slice(at + ask.edit.from.length)) };
  }

  // No tile for it: the page frames one origin besides its own, LocalMonkey's (lib/http.js), so his development
  // address is looked at with Look rather than framed.
  function ownAnswer(ask, own) {
    return { status: 200, result: { isError: false, content: [{ type: 'text', text: `${new URL(ask.url).host} is his own site: its project is at ${own.folder}. Change the source there rather than laying a userscript on top`
      + `${own.dev ? `, and check it with Look at its development address ${own.dev}.` : '. sites.json gives no development address for it.'} Nothing was written.` }] } };
  }

  /** @returns {Promise<{status:403}|{status:200, result:object}>} */
  async function call({ key, toolUseId, args }) {
    const conv = typeof key === 'string' ? convOf(key) : undefined;
    if (!conv) return { status: 403 };
    const checked = checkSite(args, ownPort);
    if (!checked.ok) return failed(checked.error);
    const ask = checked.value;
    const tool = typeof toolUseId === 'string' ? toolUseId : '';
    const own = ownSites.find(ask.url);
    if (own) return ownAnswer(ask, own);
    const file = fileOf(await scriptsRoot(), ask.name);
    const made = next(ask, file);
    if (!made.ok) return failed(made.error);
    attach(conv, tool, { site: { file, url: ask.url } });
    // LocalMonkey first: a script it refuses is not left on disk as if it were in use.
    const given = await monkey.deploy(file, made.text);
    if (!given.ok) return failed(`${given.error} Nothing was written.`);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, made.text);
    sent = { ...sent, [file]: made.text };
    const target = given.targets.find((one) => one.origin === ask.origin);
    if (!target) {
      return failed(`LocalMonkey took the script (saved at ${file}), but its @match does not cover ${ask.origin}, so it runs on none of that site's pages: LocalMonkey serves it for ${given.targets.map((one) => one.origin).join(', ') || 'no site'}. Fix the @match line.`);
    }
    const address = monkey.proxied(given.origin, target.siteId, ask.url);
    openSite(conv, file, address);
    emit('site', { path: file });
    const said = [
      `Saved ${file} (a project folder of its own) and gave it to LocalMonkey, which serves ${ask.url} with it at ${address}.`,
      'The tile beside shows that address and reloads each time the file changes. Below is what Look saw there now, with the script in.',
      ...given.warnings.map((one) => `LocalMonkey says: ${one}`),
    ].join(' ');
    const seen = await look({ key, toolUseId, args: { ...ask.look, url: address } });
    const content = seen.status === 200 ? seen.result.content : [{ type: 'text', text: 'Look could not open it.' }];
    return { status: 200, result: { isError: false, content: [{ type: 'text', text: said }].concat(content) } };
  }

  /** A script file changed on disk (his save in a file tile, or an Edit): LocalMonkey gets it, then the tile reloads. */
  async function changed(file) {
    if (!monkey.knows(file)) return;
    const text = read(file);
    if (text === null || sent[file] === text) return;
    const given = await monkey.deploy(file, text);
    if (!given.ok) { emit('site', { path: file, error: given.error }); return; }
    sent = { ...sent, [file]: text };
    emit('site', { path: file });
  }

  return { call, changed };
}

module.exports = { createSiteTool, checkSite, headerFor, bumped, NAME };
