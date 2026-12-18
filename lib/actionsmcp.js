/**
 * The three tools of the action system as the MCP server offers them (lib/htmlmcp.js), and the one paragraph
 * that tells Claude when to use them. A work conversation reads these words on every turn: they are kept few.
 */
// Claude Code holds an MCP server's tools back until they are searched for (one more model round trip). These two
// ask to be there from the start: looking is the first step of every change, and a kept action that fits is run
// in the next. Keep waits to be looked up, as do the other tools. A Claude Code that does not know the key
// ignores it (`_meta` is the protocol's own place for such things).
const ALWAYS = { 'anthropic/alwaysLoad': true };

const ACTIONS = {
  name: 'Actions',
  title: 'List the kept actions',
  description: 'The changes kept on this machine that can be run again with other values, one line each: '
    + '`name — what a person says for it (blank:kind=default, …)`. Look here first, before reading the project\'s files. '
    + 'A blank of kind element takes a selector, with the rule\'s place when known (`.hero h1 @ style.css:12`, as Look reports it); '
    + 'a blank ending in ? may be left out.',
  inputSchema: { type: 'object', properties: { query: { type: 'string', description: 'A few words to narrow the list; omit to see all.' } } },
  _meta: ALWAYS,
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
};

const ACT = {
  name: 'Act',
  title: 'Run a kept action',
  description: 'Run a kept action on a project instead of writing the change again: Flaude runs its run.js in the project folder with the '
    + 'blanks given. It finds what it changes itself and refuses with the reason when the project lacks it: read nothing first. The answer is '
    + 'Flaude\'s own before/after comparison (files, +added −removed lines): check nothing after. If it fails, the files are put back.',
  inputSchema: {
    type: 'object',
    properties: {
      name: { type: 'string', description: 'The action\'s name, from Actions.' },
      params: { type: 'object', description: 'A value for each blank; one with a default may be left out.' },
      folder: { type: 'string', description: 'The project folder. Default: this conversation\'s.' },
    },
    required: ['name'],
  },
  _meta: ALWAYS,
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
};

const KEEP = {
  name: 'Keep',
  title: 'Keep a change as an action',
  description: 'Keep a change you just made by hand as an action, so it can be run again with other values. `run` is the text of run.js: '
    + '`module.exports = async ({ params, tools }) => { …; return { note }; }`. It has no require; its tools take paths inside the project: '
    + 'read(path), write(path, text), replace(path, from, to) → count (from: text or RegExp, every match), list(folder?) → paths, exists(path), '
    + 'remove(path), css.change(element, (property, value) => newValue) for one stylesheet rule. Make it throw when the project does not have what it needs. `values` are the blanks\' values for the change just made: '
    + 'Flaude replays run.js with them on the project as it was when the turn began, and keeps the action only if the result is exactly the '
    + 'project as it is now; otherwise it says which files differ.',
  inputSchema: {
    type: 'object',
    properties: {
      name: { type: 'string', description: 'Lowercase letters, digits and dashes.' },
      says: { type: 'string', description: 'One plain line: how a person would ask for it.' },
      params: {
        type: 'array',
        description: 'The blanks: what changes from one use to the next.',
        items: { type: 'object', properties: { name: { type: 'string' }, kind: { type: 'string', enum: ['text', 'color', 'number', 'choice', 'path', 'element'] },
          hint: { type: 'string' }, default: { type: ['string', 'number'] }, options: { type: 'array', items: { type: 'string' } }, optional: { type: 'boolean' } }, required: ['name', 'kind'] },
      },
      values: { type: 'object', description: 'The blanks\' values that make the change just made.' },
      run: { type: 'string', description: 'The text of run.js.' },
      where: { type: 'string', description: 'What kind of project it fits, in a few words.' },
      folder: { type: 'string', description: 'The project folder. Default: this conversation\'s.' },
    },
    required: ['name', 'says', 'run'],
  },
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
};

const ACTION_TOOLS = [ACTIONS, ACT, KEEP];

// Worded after a trial with the real Claude (2026-12-15): it did look and act, but only after reading the project
// through, and it checked the result again by hand; the two additions are there to save those steps.
const ACTIONS_NOTE = 'When asked for a change in a project, call mcp__flaude__Actions first, before reading the project\'s files; if a kept action '
  + 'fits, run it with mcp__flaude__Act right away instead of writing the change: it finds what it changes itself, and its answer is the real '
  + 'diff, so do not explore first or verify after. After making a change by hand that someone could want again with other values (a colour, '
  + 'a name, a size), keep it with mcp__flaude__Keep.';

module.exports = { ACTION_TOOLS, ACTIONS_NOTE };
