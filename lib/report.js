/**
 * 回報問題: one sentence of the person's, made into an issue for Flaude's repository. The facts are gathered here
 * by Flaude itself (its commit, how it is installed, the machine, the versions, the last errors in its log); the
 * chat Claude (lean, no tools, one turn) only writes the words around his sentence. Everything is scrubbed before
 * the page sees it (public/reportface.js), and nothing is sent anywhere: the page shows the draft, and the
 * person opens GitHub's own form with it.
 */
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Face = require('../public/reportface.js');
const { installOf, runGit } = require('./update');

const ASK_MS = 90000;
const LOG_LINES = 400;
const LOG_KEEP = 8;
const ERRORISH = /\b(error|fail(ed|s)?|cannot|refused|EADDRINUSE|ENOENT|EACCES|EPERM|uncaught|TypeError|ReferenceError)\b/i;

/** How Flaude is installed, in words. */
function installWords(install, root) {
  if (install.kind === 'git') return install.clean ? 'git clone of main' : 'git clone (a development copy)';
  if (install.kind === 'package') return /[\\/]_npx[\\/]/.test(root) ? 'npx' : 'npm package (global install)';
  return 'other';
}

/** The last lines of <data>/flaude.log that read as errors. */
function logErrors(dataDir) {
  let text = '';
  try { text = fs.readFileSync(path.join(dataDir, 'flaude.log'), 'utf8'); } catch { return []; }
  return text.split(/\r?\n/).slice(-LOG_LINES).filter((line) => ERRORISH.test(line)).slice(-LOG_KEEP).map((line) => line.slice(0, 300));
}

/**
 * The facts block's values, scrubbed. @param {object} deps
 * @param {string} deps.root  @param {string} deps.dataDir  @param {()=>Promise<string>} deps.claudeVersion
 * @param {{browser?:string, lastError?:string}} deps.page what the page knows  @param {object} deps.who for the scrub
 */
async function gatherFacts({ root, dataDir, claudeVersion, page, who, url, git = runGit }) {
  const install = await installOf({ root, url, git }).catch(() => ({ kind: 'unknown', clean: false, current: '' }));
  const date = install.kind === 'git' ? await git(['log', '-1', '--format=%cI'], root).catch(() => '') : '';
  const version = await claudeVersion().catch(() => '');
  const facts = {
    commit: install.current ? install.current.slice(0, 7) : '',
    date: date ? date.slice(0, 10) : '',
    install: installWords(install, root),
    os: `${os.type()} ${os.release()} (${os.arch()})`,
    node: process.version,
    claude: String(version || '').trim().split('\n')[0].slice(0, 60),
    browser: Face.browserOf(page.browser),
    lastError: String(page.lastError || '').slice(0, 300),
    log: logErrors(dataDir),
  };
  const clean = (value) => Face.scrub(value, who);
  return { ...Object.fromEntries(Object.entries(facts).map(([key, value]) => [key, Array.isArray(value) ? value.map(clean) : clean(value)])), commit: facts.commit };
}

/** What the chat Claude is asked: his words and nothing else of his; the facts are added after, by Flaude. */
function reportPrompt(sentence) {
  return [
    'Write a GitHub issue for Flaude (a browser front-end for Claude Code) from what a user said below.',
    'Answer with the title on the first line (plain, no "#", under 80 characters, in English), then a blank line, then the body in Markdown, in English:',
    '- "### What happened": one or two plain sentences, then the user\'s own words quoted exactly as written, in their language, as a "> " quote.',
    '- "### Expected": only if the user said what they expected; otherwise leave the section out.',
    'Do not guess causes, do not add steps the user did not say, do not add a facts or environment section (Flaude adds its own). No greeting, nothing after the body.',
    '',
    'What the user said:',
    sentence,
  ].join('\n');
}

/**
 * One turn of a lean claude, its answer as text; `how` is what else it starts with (a model, an account). @param {Function} start lib/claude.js spawnClaude or a stand-in
 * @returns {Promise<string>}
 */
function askOnce({ start, cwd, prompt, timeoutMs = ASK_MS, ...how }) {
  return new Promise((resolve, reject) => {
    let said = '';
    let done = false;
    let proc = null;
    const finish = (err, text) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try { if (proc) proc.close(); } catch { /* already gone */ }
      if (err) reject(err); else resolve(text);
    };
    const timer = setTimeout(() => finish(new Error('Claude 沒有在時間內寫完')), timeoutMs);
    try {
      proc = start({ ...how, cwd, sessionId: crypto.randomUUID(), lean: true,
        onRow: (row) => {
          if (row.type === 'assistant' && row.message && Array.isArray(row.message.content)) {
            said += row.message.content.filter((part) => part.type === 'text').map((part) => part.text).join('');
          }
          if (row.type === 'result') finish(row.is_error ? new Error(String(row.result || 'Claude 沒寫成')) : null, String(row.result || said));
        },
        onExit: () => finish(new Error('Claude 停了')) });
      proc.send(prompt);
    } catch (err) { finish(err); }
  });
}

/**
 * The draft: Claude's words around his sentence when it can, his sentence as it is when it cannot; the facts
 * block always Flaude's own. `facts` may still be on its way: they are gathered while Claude writes.
 * @returns {Promise<{title:string, body:string, by:'claude'|'plain'}>}
 */
async function draftReport({ sentence, facts: coming, who, ask }) {
  const words = Face.scrub(sentence, who);
  const [facts, written] = await Promise.all([coming, ask ? ask(reportPrompt(words)).catch(() => '') : '']);
  const plain = Face.plainDraft(words, facts);
  if (!ask) return { ...plain, by: 'plain' };
  const split = Face.splitDraft(Face.scrub(written, who));
  if (!split.title || !split.body) return { ...plain, by: 'plain' };
  return { title: split.title, body: `${split.body.replace(/\s+$/, '')}\n\n${Face.factsText(facts)}\n`, by: 'claude' };
}

module.exports = { gatherFacts, draftReport, askOnce, reportPrompt, logErrors, installWords };
