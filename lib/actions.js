/**
 * The library of actions: <data>/actions/<name>/ holds action.json (its name, the one line a person would say
 * for it, its blanks) and run.js (what it does, lib/actionchild.js runs it). An action is only ever read from
 * this folder; the ones Flaude comes with (the repo's actions/) are copied in once, when there is no library yet.
 * Nothing here fetches or installs anything.
 */
const fs = require('fs');
const path = require('path');

const NAME = /^[a-z0-9](?:[a-z0-9-]{0,46}[a-z0-9])?$/;
const BLANK = /^[a-z][a-zA-Z0-9_]{0,30}$/;
const KINDS = ['text', 'color', 'number', 'choice', 'path', 'element'];
// An element is named by a selector as the stylesheet writes it, with or without the rule's place (`.hero h1 @ style.css:12`).
const ELEMENT = /^[^{};\r\n]{1,300}$/;
const COLOR = /^[#a-zA-Z0-9(),.%\s/-]{1,64}$/;
const MAX_SAYS = 160;
const MAX_HINT = 120;
const MAX_BLANKS = 12;
const MAX_VALUE = 2000;
const MAX_RUN = 64 * 1024;
const STARTERS = path.join(__dirname, '..', 'actions');

const isName = (value) => typeof value === 'string' && NAME.test(value);
const oneLine = (value, max) => (typeof value === 'string' && value.trim() && value.length <= max && !/[\r\n]/.test(value) ? value.trim() : '');

function checkBlank(raw) {
  if (!raw || typeof raw !== 'object' || !BLANK.test(String(raw.name)) || !KINDS.includes(raw.kind)) return null;
  const hint = raw.hint === undefined ? '' : oneLine(raw.hint, MAX_HINT);
  const options = raw.kind === 'choice' && Array.isArray(raw.options) ? raw.options.filter((one) => oneLine(one, 60)).slice(0, 12) : [];
  if (raw.kind === 'choice' && options.length < 2) return null;
  // A blank marked optional may be left empty: the action then does what it does without it.
  const base = { name: raw.name, kind: raw.kind, ...(hint ? { hint } : {}), ...(options.length ? { options } : {}), ...(raw.optional === true ? { optional: true } : {}) };
  if (raw.default === undefined) return base;
  const value = checkValue(base, raw.default);
  return value.ok ? { ...base, default: value.value } : null;
}

/** One blank's value, as its kind allows. */
function checkValue(blank, raw) {
  const bad = (why) => ({ ok: false, error: `${blank.name}: ${why}` });
  if (blank.kind === 'number') {
    const n = typeof raw === 'number' ? raw : typeof raw === 'string' && raw.trim() ? Number(raw) : NaN;
    return Number.isFinite(n) ? { ok: true, value: n } : bad('a number is needed');
  }
  if (typeof raw !== 'string' || !raw.trim() || raw.length > MAX_VALUE) return bad('a line of text is needed');
  const text = raw.trim();
  if (blank.kind === 'color' && !COLOR.test(text)) return bad('that is not a colour');
  if (blank.kind === 'element' && !ELEMENT.test(text)) return bad('a selector is needed, as the stylesheet writes it');
  if (blank.kind === 'choice' && !blank.options.includes(text)) return bad(`one of: ${blank.options.join(', ')}`);
  if (blank.kind === 'path' && (path.isAbsolute(text) || /^[a-zA-Z]:/.test(text) || text.split(/[\\/]/).includes('..'))) return bad('a path inside the project is needed');
  return { ok: true, value: text };
}

/** @returns {{ok:true, value:object}|{ok:false, error:string}} what action.json may hold */
function checkMeta(raw) {
  if (!raw || typeof raw !== 'object') return { ok: false, error: 'an action needs a name, a line and its blanks' };
  if (!isName(raw.name)) return { ok: false, error: 'the name is lowercase letters, digits and dashes (at most 48)' };
  const says = oneLine(raw.says, MAX_SAYS);
  if (!says) return { ok: false, error: `says is one plain line (at most ${MAX_SAYS} characters)` };
  const given = raw.params === undefined ? [] : raw.params;
  if (!Array.isArray(given) || given.length > MAX_BLANKS) return { ok: false, error: `params is a list of at most ${MAX_BLANKS} blanks` };
  const params = given.map(checkBlank);
  const broken = params.findIndex((one) => !one);
  if (broken !== -1) return { ok: false, error: `blank ${broken + 1} is not right: {name, kind: ${KINDS.join('|')}, hint, default?} (choice also needs options)` };
  if (new Set(params.map((one) => one.name)).size !== params.length) return { ok: false, error: 'two blanks have the same name' };
  const where = raw.where === undefined ? '' : oneLine(raw.where, MAX_SAYS);
  return { ok: true, value: { name: raw.name, says, params, ...(where ? { where } : {}) } };
}

/** The values for an action's blanks: each given one checked, each missing one filled from its default. */
function checkValues(meta, raw) {
  const given = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const unknown = Object.keys(given).find((key) => !meta.params.some((one) => one.name === key));
  if (unknown) return { ok: false, error: `${meta.name} has no blank called ${unknown}` };
  const values = {};
  for (const blank of meta.params) {
    const raw1 = given[blank.name] === undefined || given[blank.name] === '' ? blank.default : given[blank.name];
    if (raw1 === undefined && blank.optional) { values[blank.name] = ''; continue; }
    if (raw1 === undefined) return { ok: false, error: `${blank.name} is not filled in${blank.hint ? ` (${blank.hint})` : ''}` };
    const checked = checkValue(blank, raw1);
    if (!checked.ok) return checked;
    values[blank.name] = checked.value;
  }
  return { ok: true, value: values };
}

/** One action in a line, as Claude reads the list: every word of it is paid for on every use. */
function lineOf(meta) {
  const blanks = meta.params.map((one) => `${one.name}${one.optional ? '?' : ''}:${one.kind}${one.default === undefined ? '' : `=${one.default}`}`).join(', ');
  return `${meta.name} — ${meta.says}${blanks ? ` (${blanks})` : ''}`;
}

/** @param {{dataDir:string, starters?:string, now?:()=>number}} opts */
function createActions({ dataDir, starters = STARTERS, now = Date.now }) {
  const dir = path.join(dataDir, 'actions');

  let reworded = false;
  const starterOf = (name) => ({ run: fs.readFileSync(path.join(starters, name, 'run.js'), 'utf8'), meta: JSON.parse(fs.readFileSync(path.join(starters, name, 'action.json'), 'utf8')) });
  const starterNames = () => { try { return fs.readdirSync(starters).filter(isName); } catch { return []; } };

  /**
   * Once a run: a starter whose words Flaude changed gets them in a library that already has it, as long as the
   * copy is still the one Flaude put there (its program and its date are the starter's). One that was changed by
   * hand, or taken out, is left as it is.
   */
  function reword() {
    if (reworded) return;
    reworded = true;
    starterNames().forEach((name) => {
      try {
        const { run, meta } = starterOf(name);
        const held = JSON.parse(fs.readFileSync(path.join(dir, name, 'action.json'), 'utf8'));
        const same = held.made === meta.made && fs.readFileSync(path.join(dir, name, 'run.js'), 'utf8') === run;
        if (same && JSON.stringify({ ...held, name }) !== JSON.stringify({ ...checkMeta({ ...meta, name }).value, made: meta.made })) save({ meta: { ...meta, name }, run, made: meta.made });
      } catch { /* not there, or not readable: nothing to bring up to date */ }
    });
  }

  /** The first time only: the actions Flaude comes with. A library that exists, even emptied, keeps what it has. */
  function seed() {
    if (fs.existsSync(dir)) { reword(); return; }
    reworded = true;
    fs.mkdirSync(dir, { recursive: true });
    starterNames().forEach((name) => {
      try {
        const { run, meta } = starterOf(name);
        save({ meta: { ...meta, name }, run, made: meta.made });
      } catch { /* a starter that cannot be read is not copied */ }
    });
  }

  function read(name) {
    if (!isName(name)) return null;
    seed();
    try {
      const raw = JSON.parse(fs.readFileSync(path.join(dir, name, 'action.json'), 'utf8'));
      const meta = checkMeta({ ...raw, name });
      const runFile = path.join(dir, name, 'run.js');
      if (!meta.ok || !fs.statSync(runFile).isFile()) return null;
      return { ...meta.value, made: typeof raw.made === 'string' ? raw.made : '', runFile };
    } catch { return null; }
  }

  /** @returns {Array<object>} every action that can be read, by name */
  function list() {
    seed();
    let names = [];
    try { names = fs.readdirSync(dir).filter(isName).sort(); } catch { names = []; }
    return names.map(read).filter(Boolean);
  }

  /** @returns {{ok:true, value:object}|{ok:false, error:string}} written whole: action.json and run.js */
  function save({ meta: raw, run, made }) {
    const meta = checkMeta(raw);
    if (!meta.ok) return meta;
    if (typeof run !== 'string' || !run.trim() || Buffer.byteLength(run) > MAX_RUN) return { ok: false, error: 'run.js is text, at most 64 KB' };
    const folder = path.join(dir, meta.value.name);
    fs.mkdirSync(folder, { recursive: true });
    const stamp = typeof made === 'string' && made ? made : new Date(now()).toISOString();
    fs.writeFileSync(path.join(folder, 'run.js'), run);
    fs.writeFileSync(path.join(folder, 'action.json'), `${JSON.stringify({ ...meta.value, made: stamp }, null, 2)}\n`);
    return { ok: true, value: { ...meta.value, made: stamp, runFile: path.join(folder, 'run.js') } };
  }

  return { list, read, save, dir };
}

module.exports = { createActions, checkMeta, checkValues, lineOf, isName, KINDS, MAX_RUN };
