/**
 * The Site tool as Claude sees it (offered by lib/htmlmcp.js beside Html and Look; done by lib/sitetool.js).
 */
const SITE_DESCRIPTION = [
  'Change a website the user visits (someone else\'s site) with a userscript you write, and check it on the real site. Give `url` (the page),',
  '`name` (the script\'s name: lowercase letters, digits, dashes) and either `source` (the whole script; a ==UserScript== header with @match',
  'for the site is written when it has none) or `old_string` and `new_string` (one change to the script already there, as Edit does).',
  'Flaude gives the script to LocalMonkey, the user\'s own userscript proxy, saves it as <projects>/tampermonkey-<name>/<name>.user.js (a',
  'project folder of its own that the user can open, commit and publish), shows the site as LocalMonkey serves it in a tile beside, and opens',
  'that address with Look, whose read-back (layout, errors with file:line, failed requests, screenshot, and the text of `read` selectors)',
  'comes back with the answer: check that the script did what was asked, and call Site again with a fix before saying it is done.',
  'The script runs on the site\'s pages as the page\'s own code would; write only what was asked. To hand something from the page to the user,',
  'the script may call parent.postMessage({ flaude: "take", text }, "*") with plain text (at most 20000 characters): it shows in the tile,',
  'and the user chooses to take it into the conversation or save it. Sites behind a login, and many complex single-page apps, mostly do not',
  'work through the proxy: no cookies or passwords are carried, and Look cannot see them signed in. For those, still write the script, and',
  'say that the user installs it in Tampermonkey on the real site (LocalMonkey\'s delivery mode, the user\'s own step). If the site is the',
  'user\'s own (listed in sites.json), Site says where its project is: change the source there instead. To only read a page, use Look with',
  '`read`; no script is needed.',
].join(' ');

const SITE = {
  name: 'Site',
  title: 'Change a website with a userscript, and look at it',
  description: SITE_DESCRIPTION,
  inputSchema: {
    type: 'object',
    properties: {
      url: { type: 'string', description: 'The page of the site to change, such as https://www.ptt.cc/bbs/Gossiping/index.html.' },
      name: { type: 'string', description: 'The script\'s name, lowercase letters, digits and dashes, such as "ptt-no-ads". The same name changes the same script.' },
      source: { type: 'string', description: 'The whole script. Without a ==UserScript== header one is written: @name, @match <site>/*, @run-at document-end.' },
      old_string: { type: 'string', description: 'With new_string: the text in the script to replace; it must be there exactly once.' },
      new_string: { type: 'string', description: 'With old_string: what it becomes.' },
      viewports: { type: 'array', items: { type: 'number' }, description: 'As in Look: widths to look at the changed page at.' },
      read: { type: 'array', items: { type: 'string' }, description: 'As in Look: selectors whose text to read out after the script ran.' },
      steps: { type: 'array', maxItems: 8, description: 'As in Look: clicks and keys before reading.', items: { type: 'object' } },
      wait_for: { type: ['string', 'number'], description: 'As in Look: a selector to wait for, or milliseconds.' },
    },
    required: ['url', 'name'],
  },
  // It writes a script file and changes what LocalMonkey serves: not read-only, and the site is the open web.
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
};

const SITE_NOTE = 'To change a website the user visits (hide ads, add a button, rename things, pull data out of it), write a userscript with '
  + 'mcp__flaude__Site: it runs the script on the real site through the user\'s LocalMonkey, shows it in a tile, and returns what Look sees there.';

module.exports = { SITE, SITE_NOTE };
