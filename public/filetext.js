/**
 * What a file tile works out without a page: which lines a change on disk touched, a file's language as Monaco
 * knows it, the words for what is not text, the editor's colours from Flaude's palette, and which keys inside
 * the editor are Flaude's. Used by public/filetile.js (the page) and public/editorframe.js (the editor frame).
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.FlaudeFileText = api;
})(typeof self !== 'undefined' ? self : this, function () {
  const TEXT_MAX_WORDS = '2 MB';

  /** @returns {{from:number, toBefore:number, toAfter:number}|null} 1-based lines; the middle that differs, before and after */
  function changedLines(before, after) {
    if (before === after) return null;
    const a = before.split('\n');
    const b = after.split('\n');
    let head = 0;
    while (head < a.length && head < b.length && a[head] === b[head]) head += 1;
    let tail = 0;
    while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail += 1;
    return { from: head + 1, toBefore: a.length - tail, toAfter: b.length - tail };
  }

  const baseOf = (file) => String(file).split(/[\\/]/).pop();

  /** @param {Array<{id:string, extensions?:string[], filenames?:string[]}>} languages what monaco.languages.getLanguages() says */
  function languageOf(file, languages) {
    const name = baseOf(file);
    const lower = name.toLowerCase();
    const byName = languages.find((one) => (one.filenames || []).some((known) => known.toLowerCase() === lower));
    if (byName) return byName.id;
    const byExt = languages.find((one) => (one.extensions || []).some((ext) => lower.endsWith(ext.toLowerCase())));
    return byExt ? byExt.id : 'plaintext';
  }

  const isMarkdown = (file) => /\.(md|markdown|mdx)$/i.test(String(file));

  function sizeWords(bytes) {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
    return `${(bytes / 1024 / 1024).toFixed(1).replace(/\.0$/, '')} MB`;
  }

  /** The line a file tile shows for a file that is not opened as text. */
  function describe(info) {
    if (info.kind === 'binary') return `二進位檔（${sizeWords(info.size)}），不是文字，這裡不開`;
    if (info.kind === 'large') return `這個檔案 ${sizeWords(info.size)}，超過 ${TEXT_MAX_WORDS} 的文字檔不在這裡開`;
    if (info.kind === 'missing') return '檔案不在了';
    if (info.kind === 'folder') return '這是資料夾，不是檔案';
    if (info.kind === 'image') return `圖片（${sizeWords(info.size)}）`;
    return '';
  }

  /** A CSS colour as #rrggbb (Monaco takes only that). */
  function hexOf(color) {
    const value = String(color).trim();
    const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(value);
    if (short) return `#${short[1]}${short[1]}${short[2]}${short[2]}${short[3]}${short[3]}`.toLowerCase();
    if (/^#[0-9a-f]{6}$/i.test(value)) return value.toLowerCase();
    const rgb = /rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/i.exec(value);
    if (!rgb) return '';
    return `#${[rgb[1], rgb[2], rgb[3]].map((n) => Number(n).toString(16).padStart(2, '0')).join('')}`;
  }

  /** @param {object} vars the palette, each as #rrggbb  @returns {object} a Monaco theme */
  function themeOf(vars, dark) {
    const bare = (key) => (vars[key] || '').replace('#', '');
    return {
      base: dark ? 'vs-dark' : 'vs',
      inherit: true,
      rules: [
        { token: '', foreground: bare('fg') },
        { token: 'comment', foreground: bare('dim'), fontStyle: 'italic' },
        { token: 'keyword', foreground: bare('accent') },
        { token: 'string', foreground: bare('green') },
        { token: 'number', foreground: bare('yellow') },
        { token: 'type', foreground: bare('tc') },
        { token: 'delimiter', foreground: bare('mid') },
        { token: 'tag', foreground: bare('red') },
        { token: 'attribute.name', foreground: bare('yellow') },
      ],
      colors: {
        'editor.background': vars.bg,
        'editor.foreground': vars.fg,
        'editorLineNumber.foreground': vars.faint,
        'editorLineNumber.activeForeground': vars.mid,
        'editorCursor.foreground': vars.accent,
        'editor.selectionBackground': `${vars.accent}44`,
        'editor.lineHighlightBackground': `${vars.soft || vars.line}66`,
        'editorIndentGuide.background1': vars.line,
        'editorWidget.background': vars.soft || vars.bg,
        'editorWidget.border': vars.line,
        'scrollbarSlider.background': `${vars.faint}66`,
        'minimap.background': vars.bg,
        'diffEditor.insertedTextBackground': `${vars.green}33`,
        'diffEditor.removedTextBackground': `${vars.red}33`,
      },
    };
  }

  /**
   * A key pressed inside the editor: 'flaude' for any Alt key (Flaude's window keys win over the editor's own
   * Alt+arrows), 'save' for Ctrl+S, 'flip' for Ctrl+Shift+V (rendered markdown and its source, as in VS Code),
   * '' for the editor. Ctrl+Alt is AltGr on many keyboards: it types characters and stays the editor's.
   */
  function forwards(event) {
    if (event.altKey && !event.ctrlKey && !event.metaKey) return 'flaude';
    const ctrl = (event.ctrlKey || event.metaKey) && !event.altKey;
    if (ctrl && !event.shiftKey && event.code === 'KeyS') return 'save';
    if (ctrl && event.shiftKey && event.code === 'KeyV') return 'flip';
    return '';
  }

  /**
   * A question asked under a file: the file named (and the lines, when a part is picked), the part as its quote.
   * picked: {text, from, to} or null; from and to are lines, 0 when not known (picked in the rendering).
   */
  function askOf({ file, picked, question }) {
    const said = String(question || '').trim();
    const part = picked && String(picked.text || '').trim();
    if (!said && !part) return null;
    const lines = part && picked.from ? (picked.to > picked.from ? `第 ${picked.from}–${picked.to} 行` : `第 ${picked.from} 行`) : '';
    const about = `關於 ${file}${lines ? `（${lines}）` : part ? '（引用的那段）' : ''}：`;
    // The file and the lines are in the sentence; the part goes as its quote (a quote's source names only a model).
    return { text: `${about}${said || '這段'}`, ...(part ? { quote: part } : {}) };
  }

  /**
   * Which conversation a question under file tile id goes to: the one it was opened from while that is open; none when
   * that one is closed (never another one's, which may be another project's); with none recorded, the nearest before it.
   */
  function askTargetOf({ id, from, order, isConv }) {
    if (from) return isConv(from) ? from : '';
    const at = order.indexOf(id);
    return order.slice(0, Math.max(0, at)).reverse().find(isConv) || order.find(isConv) || '';
  }

  /** The ask line's words: which tile Enter hands the question to, and whether that one talks or does the work. */
  function askWordsOf(target, part = '') {
    const what = part ? `問選起來的那段：${part.replace(/\s+/g, ' ').slice(0, 20)}…` : '問這個檔（選起來的那段會一起帶去）';
    if (!target) return `${what}　這裡沒有對話格可以交給`;
    return `${what}　Enter 交給「${target.name}」${target.chat ? '聊天' : '做事：它會照著動手改'}`;
  }

  return { changedLines, languageOf, isMarkdown, describe, sizeWords, hexOf, themeOf, forwards, baseOf, askOf, askTargetOf, askWordsOf };
});
