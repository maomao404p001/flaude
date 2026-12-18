/**
 * The words of the 開新專案 sheet (public/newproject.js): a folder name offered from the chat so that Enter
 * alone is usually enough, and the path line under the field. Runs in the page and in tests.
 */
(function (root, factory) {
  const api = factory(root.FlaudeOffer || (typeof require === 'function' ? require('./offer.js') : null));
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.FlaudeNewName = api;
})(typeof self !== 'undefined' ? self : this, function (offer) {
  // Words that are commands, tools or filler, never what the thing is called.
  const NOT_NAMES = new Set(['git', 'npm', 'npx', 'node', 'pnpm', 'yarn', 'cd', 'ls', 'mkdir', 'init', 'install', 'start', 'run', 'build', 'dev',
    'test', 'python', 'pip', 'claude', 'html', 'css', 'js', 'ts', 'json', 'md', 'src', 'app', 'code', 'vibe', 'the', 'and', 'for', 'with',
    'new', 'my', 'project', 'todo', 'readme', 'true', 'false', 'null', 'undefined', 'localhost']);
  const CODEISH = /^[A-Za-z][A-Za-z0-9]*(?:[-_][A-Za-z0-9]+)*$/;
  const NAME_LONGEST = 40;

  const usable = (word) => word.length >= 3 && word.length <= NAME_LONGEST && CODEISH.test(word) && !NOT_NAMES.has(word.toLowerCase());

  /** A name in backticks, used most often in the answer (the first, on a tie). */
  function fromAnswer(answer) {
    const found = [...String(answer || '').matchAll(/`([^`\n]{1,60})`/g)].map((hit) => hit[1].trim()).filter(usable);
    if (!found.length) return '';
    const counts = found.reduce((all, word) => ({ ...all, [word]: (all[word] || 0) + 1 }), {});
    return found.reduce((best, word) => (counts[word] > counts[best] ? word : best), found[0]);
  }

  /** The ASCII words of the title, joined, when there are real ones. */
  function fromTitle(title) {
    const words = (String(title || '').match(/[A-Za-z][A-Za-z0-9]*/g) || []).filter(usable).slice(0, 3);
    return words.join('-');
  }

  /**
   * @param {{title?:string, answer?:string}} chat
   * @returns {string} a folder name, lower case, or '' when nothing usable was said
   */
  function suggestName({ title = '', answer = '' } = {}) {
    const name = (fromAnswer(answer) || fromTitle(title)).replace(/_/g, '-').toLowerCase();
    return name && offer.checkNewName(name).ok ? name : '';
  }

  // A parent longer than this shows its drive and its last folder: C:\…\code\.
  const PARENT_LONGEST = 36;
  function shortParent(base, sep) {
    if (base.length <= PARENT_LONGEST) return base;
    const parts = base.split(/[\\/]/).filter(Boolean);
    return parts.length > 2 ? `${parts[0]}${sep}…${sep}${parts[parts.length - 1]}${sep}` : base;
  }

  /** The parent as it is shown: from ~ when it is in the home folder, so it is plain where that is. */
  function fromHome(parent, sep, home) {
    const plain = parent.replace(/[\\/]+$/, '');
    const root = String(home || '').replace(/[\\/]+$/, '');
    const same = (a, b) => (sep === '\\' ? a.toLowerCase() === b.toLowerCase() : a === b);
    const under = root && plain.length > root.length && /[\\/]/.test(plain[root.length]) && same(plain.slice(0, root.length), root);
    return under ? `~${plain.slice(root.length)}${sep}` : `${plain}${sep}`;
  }

  /** What the line under the field shows: the parent (shortened), then the name; an empty name is not an error. */
  function pathView(parent, sep, raw, home = '') {
    const base = parent ? shortParent(fromHome(parent, sep, home), sep) : '';
    if (!parent) return { parent: '', name: '', state: 'bad', error: offer.newPath('', sep, raw).error };
    if (!String(raw || '').trim()) return { parent: base, name: '', state: 'empty' };
    const shown = offer.newPath(parent, sep, raw);
    return shown.ok ? { parent: base, name: shown.name, state: 'ok' } : { parent: base, name: '', state: 'bad', error: shown.error };
  }

  /** Enter: nothing typed shakes the field once; a key held down does not repeat into making a folder. */
  function enterDoes({ value, repeat }) {
    if (repeat) return 'none';
    return String(value || '').trim() ? 'make' : 'shake';
  }

  return { suggestName, pathView, enterDoes };
});
