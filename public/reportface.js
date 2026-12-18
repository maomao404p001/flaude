/**
 * Reporting a problem with Flaude, the parts the page and the server share: the scrub every word goes through
 * before it is shown, the facts block Flaude writes itself, the draft without Claude, and the address of the
 * repository's new-issue page. Nothing here sends anything: the person opens the page and presses GitHub's own
 * submit. Runs in the page and in tests.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.FlaudeReportFace = api;
})(typeof self !== 'undefined' ? self : this, function () {
  // A GitHub address much longer than this is refused; past it the body goes by the clipboard.
  const URL_MAX = 6000;
  const TITLE_MAX = 90;
  // Anything shaped like a key or a token: known prefixes, JWTs, and any long unbroken run of key characters.
  const TOKENS = [
    /\b(?:sk|pk|rk)-[A-Za-z0-9_-]{10,}/g,
    /\bgh[pousr]_[A-Za-z0-9]{16,}/g,
    /\bgithub_pat_[A-Za-z0-9_]{16,}/g,
    /\bxox[abprs]-[A-Za-z0-9-]{10,}/g,
    /\bAKIA[A-Z0-9]{12,}/g,
    /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,}/g,
    /\b(?:Bearer|token|key|secret|password)[=:\s]+\S{6,}/gi,
    /[A-Za-z0-9_\-+/=]{32,}/g,
  ];
  // Paths: a drive letter, a home under /Users or /home, a UNC share, or anything left starting at ~.
  const PATHS = [
    /\b[A-Za-z]:[\\/][^\s"'`<>|)\]]*/g,
    /\\\\[^\s"'`<>|]+/g,
    /(?:^|(?<=[\s"'`(]))\/(?:Users|home|root|mnt|Volumes|var|tmp|opt|srv)\/[^\s"'`<>|)\]]*/g,
  ];
  // Names a folder may well have that are also words of the report itself: taking them out would say nothing.
  const COMMON = new Set(['flaude', 'claude', 'code', 'node', 'app', 'src', 'test', 'tests', 'web', 'main', 'master', 'docs', 'error', 'home', 'work', 'projects']);
  const escapeRe = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  /**
   * Everything that leaves this machine goes through here first.
   * @param {string} text  @param {{home?:string, user?:string, projects?:string[]}} [who] this machine's home, user name and project names
   */
  function scrub(text, who = {}) {
    let out = String(text || '');
    // The home folder in either slash style becomes ~, before paths in general are taken out.
    if (who.home) {
      const forms = [who.home, who.home.replace(/\\/g, '/'), who.home.replace(/\//g, '\\')];
      forms.forEach((form) => { out = out.replace(new RegExp(escapeRe(form), 'gi'), '~'); });
    }
    PATHS.forEach((re) => { out = out.replace(re, '<path>'); });
    // What is under the home folder is his: ~ stays, the rest of the path goes.
    out = out.replace(/~[\\/][^\s"'`<>|)\]]*/g, '~/<path>');
    TOKENS.forEach((re) => { out = out.replace(re, '<cut>'); });
    if (who.user && who.user.length >= 2) out = out.replace(new RegExp(escapeRe(who.user), 'gi'), '<user>');
    // Project names: whole words only, and only names long enough not to be ordinary words.
    (who.projects || []).filter((name) => name && name.length >= 3 && !COMMON.has(name.toLowerCase())).forEach((name) => {
      out = out.replace(new RegExp(`(^|[^A-Za-z0-9_.-])${escapeRe(name)}(?=$|[^A-Za-z0-9_.-])`, 'gi'), '$1<project>');
    });
    return out;
  }

  /** "Mozilla/5.0 … Chrome/142.0 … Edg/142.0" → "Edge 142". */
  function browserOf(agent) {
    const ua = String(agent || '');
    const found = [['Edg', 'Edge'], ['OPR', 'Opera'], ['Firefox', 'Firefox'], ['Chrome', 'Chrome'], ['Version', 'Safari']]
      .map(([mark, name]) => { const hit = new RegExp(`${mark}/(\\d+)`).exec(ua); return hit ? `${name} ${hit[1]}` : ''; }).find(Boolean);
    return found || 'unknown';
  }

  /** The facts, as Flaude writes them: never by Claude. */
  function factsText(facts) {
    const rows = [
      ['Flaude', [facts.commit, facts.date].filter(Boolean).join(', ') || 'unknown'],
      ['Installed as', facts.install || 'unknown'],
      ['OS', facts.os || 'unknown'],
      ['Node', facts.node || 'unknown'],
      ['Claude Code', facts.claude || 'unknown'],
      ['Browser', facts.browser || 'unknown'],
      ['Last error shown', facts.lastError || 'none'],
    ];
    const log = (facts.log || []).length ? `\n\nLast errors in flaude.log:\n\`\`\`\n${facts.log.join('\n')}\n\`\`\`` : '';
    return `### Facts (written by Flaude)\n\n${rows.map(([name, value]) => `- ${name}: ${value}`).join('\n')}${log}`;
  }

  /** Without Claude (no login, out of quota, the server gone): his sentence and the facts, as they are. */
  function plainDraft(sentence, facts) {
    const words = String(sentence || '').trim();
    const title = words.split('\n')[0].slice(0, TITLE_MAX) || 'A problem with Flaude';
    return { title, body: `### What happened\n\n> ${words.replace(/\n/g, '\n> ')}\n\n${factsText(facts)}\n` };
  }

  /** The sheet shows title and body as one block: the first line is the title. */
  const joinDraft = (draft) => `${draft.title}\n\n${draft.body}`;
  function splitDraft(text) {
    const lines = String(text || '').replace(/^\s+/, '').split('\n');
    return { title: (lines[0] || '').replace(/^#+\s*/, '').trim().slice(0, 200), body: lines.slice(1).join('\n').replace(/^\s+/, '') };
  }

  /**
   * The repository's new-issue page with the draft in it; past the length GitHub takes, the title only, the body
   * to go by the clipboard. @returns {{url:string, copy:boolean}}
   */
  function issueUrl(issues, draft) {
    const base = `${String(issues).replace(/\/+$/, '')}/new`;
    const whole = `${base}?title=${encodeURIComponent(draft.title)}&body=${encodeURIComponent(draft.body)}`;
    if (whole.length <= URL_MAX) return { url: whole, copy: false };
    return { url: `${base}?title=${encodeURIComponent(draft.title)}`, copy: true };
  }

  return { scrub, browserOf, factsText, plainDraft, joinDraft, splitDraft, issueUrl, URL_MAX };
});
