/**
 * What the page says about Flaude itself, read from package.json so the page never carries an address typed
 * by hand: where to report a problem, and the line that starts it again.
 */
const pkg = require('../package.json');

/** "git+https://github.com/owner/name.git" → "owner/name", or '' for any other kind of address. */
function repoOf(url) {
  const found = /github\.com[/:]([^/]+)\/([^/.]+)(?:\.git)?\/?$/.exec(String(url || ''));
  return found ? `${found[1]}/${found[2]}` : '';
}

function aboutOf(found = pkg) {
  const repo = repoOf(found.repository && (found.repository.url || found.repository));
  const issues = (found.bugs && (found.bugs.url || found.bugs)) || (repo ? `https://github.com/${repo}/issues` : '');
  return { issues: String(issues || ''), start: repo ? `npx github:${repo}` : 'npm start' };
}

module.exports = { aboutOf, repoOf };
