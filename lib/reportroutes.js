/**
 * The route of 回報問題 (lib/report.js): the page sends his sentence and what it knows (the browser, the last
 * error it showed), and gets the draft back, scrubbed. The only request made on the way is the one turn of the
 * lean chat Claude, and only when Claude Code is ready; nothing goes to GitHub or anywhere else.
 */
const { execFile } = require('child_process');
const os = require('os');
const path = require('path');
const { gatherFacts, draftReport, askOnce } = require('./report');
const { findClaude, claudeEnv } = require('./claude');

const SENTENCE_MAX = 2000;

/** `claude --version`, which asks nothing of the subscription. */
function claudeVersion() {
  const exe = findClaude(process.env);
  if (!exe) return Promise.resolve('');
  return new Promise((resolve) => {
    execFile(exe, ['--version'], { env: claudeEnv(process.env), timeout: 5000, windowsHide: true, shell: /\.cmd$/i.test(exe) },
      (err, stdout) => resolve(err ? '' : String(stdout)));
  });
}

/**
 * @param {object} deps
 * @param {string} deps.root  @param {string} deps.dataDir  @param {string} deps.chatDir  @param {string} deps.url the repository
 * @param {Function} deps.start how a claude process is started  @param {()=>string} deps.setup Claude Code's state ('ok' when ready)
 * @param {()=>Promise<Array<{name:string}>>} deps.projects  @param {string} deps.issues the repository's issues address
 * @param {Function} [deps.version] [deps.ask] replaced in tests
 */
function createReportRoutes({ root, dataDir, chatDir, url, start, setup, projects, issues, homeDir = os.homedir(), reportVersion: version = claudeVersion, reportAsk: ask }) {
  const userName = (() => { try { return os.userInfo().username; } catch { return path.basename(homeDir); } })();

  async function draft(body) {
    const sentence = typeof body.sentence === 'string' ? body.sentence.trim() : '';
    if (!sentence) return { status: 400, json: { error: '說一句哪裡怪怪的' } };
    if (sentence.length > SENTENCE_MAX) return { status: 400, json: { error: '一句話就好，太長了' } };
    const names = await projects().then((rows) => rows.map((row) => row.name), () => []);
    const who = { home: homeDir, user: userName, projects: names };
    const facts = gatherFacts({ root, dataDir, url, claudeVersion: version, who,
      page: { browser: typeof body.browser === 'string' ? body.browser : '', lastError: typeof body.lastError === 'string' ? body.lastError : '' } });
    // Claude writes only when it can: with no login or out of quota the draft is his sentence and the facts.
    const writer = setup() === 'ok' ? ask || ((prompt) => askOnce({ start, cwd: chatDir, prompt })) : null;
    const made = await draftReport({ sentence, facts, who, ask: writer });
    return { status: 200, json: { ...made, issues } };
  }

  return { post: (pathname, body) => (pathname === '/api/report/draft' ? draft(body) : null) };
}

module.exports = { createReportRoutes, claudeVersion };
