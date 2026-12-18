/**
 * Inside a file tile's editor frame (public/editor.html): Monaco, driven by the tile on Flaude's page
 * (public/filetile.js), which hands in a `host` to be told of keys, the pointer and changes. The frame is
 * Flaude's own origin and shows nothing but the file's text, which Monaco draws as text.
 */
(function () {
  const T = self.FlaudeFileText;
  const MONACO = '/vendor/monaco/vs';
  const CHANGED_MS = 4000;
  self.MonacoEnvironment = { getWorkerUrl: () => `${MONACO}/base/worker/workerMain.js` };
  self.require.config({ paths: { vs: MONACO } });
  const loading = new Promise((resolve) => { self.require(['vs/editor/editor.main'], () => resolve(self.monaco)); });

  let host = null;
  let editor = null;
  let both = null;
  let savedAt = 0;
  let marks = [];
  let markTimer = 0;

  const dirty = () => Boolean(editor) && editor.getModel().getAlternativeVersionId() !== savedAt;

  // Every Alt key is Flaude's; Ctrl+S saves; Ctrl+Shift+V flips a markdown file to its rendering. Taken before the editor sees them.
  self.addEventListener('keydown', (event) => {
    const which = T.forwards(event);
    if (!which || !host) return;
    event.preventDefault();
    event.stopPropagation();
    if (which === 'flaude') host.key(event);
    else if (which === 'save') host.save();
    else host.flip();
  }, true);
  // Focus follows the pointer on Flaude's page; over this frame the page hears nothing unless told.
  self.addEventListener('mousemove', (event) => { if (host) host.pointer(event.clientX, event.clientY, event.buttons); });
  self.addEventListener('mousedown', () => { if (host) host.pressed(); }, true);

  function fontOf(look) {
    return { fontFamily: look.font, fontSize: look.size, lineHeight: Math.round(look.size * 1.55), fontLigatures: false };
  }

  function retheme(look) {
    if (!self.monaco) return;
    self.monaco.editor.defineTheme('flaude', look.theme);
    self.monaco.editor.setTheme('flaude');
    document.documentElement.style.setProperty('--changed', look.changed);
    document.documentElement.style.setProperty('--changed-edge', look.changedEdge);
    if (editor) editor.updateOptions(fontOf(look));
  }

  /** @param {{text:string, file:string, look:object, eol:string}} doc  @param {object} parent the tile's host */
  async function open(doc, parent) {
    host = parent;
    const monaco = await loading;
    monaco.editor.defineTheme('flaude', doc.look.theme);
    const language = T.languageOf(doc.file, monaco.languages.getLanguages());
    const model = monaco.editor.createModel(doc.text, language);
    model.setEOL(monaco.editor.EndOfLineSequence.LF);
    editor = monaco.editor.create(document.getElementById('ed'), {
      model, theme: 'flaude', automaticLayout: true, minimap: { enabled: false }, scrollBeyondLastLine: false, renderLineHighlight: 'line',
      wordWrap: T.isMarkdown(doc.file) ? 'on' : 'off', tabSize: 2, ...fontOf(doc.look),
    });
    retheme(doc.look);
    savedAt = model.getAlternativeVersionId();
    model.onDidChangeContent(() => host.changed(dirty()));
    host.changed(false);
    return true;
  }

  /** The one edit that turns the lines `range` names into `lines` (none: they go), keeping everything around them. */
  function editFor(model, range, lines) {
    const { Range } = self.monaco;
    const count = model.getLineCount();
    const end = (n) => model.getLineMaxColumn(n);
    const had = range.toBefore >= range.from;
    if (had && lines.length) return { range: new Range(range.from, 1, range.toBefore, end(range.toBefore)), text: lines.join('\n') };
    if (had && range.toBefore < count) return { range: new Range(range.from, 1, range.toBefore + 1, 1), text: '' };
    if (had && range.from > 1) return { range: new Range(range.from - 1, end(range.from - 1), range.toBefore, end(range.toBefore)), text: '' };
    if (had) return { range: new Range(1, 1, count, end(count)), text: '' };
    if (range.from <= count) return { range: new Range(range.from, 1, range.from, 1), text: `${lines.join('\n')}\n` };
    return { range: new Range(count, end(count), count, end(count)), text: `\n${lines.join('\n')}` };
  }

  /** A change on disk, taken in place when nothing here is unsaved: the lines it touched are shown for a moment. */
  function applyDisk(text) {
    if (!editor) return null;
    const model = editor.getModel();
    const range = T.changedLines(model.getValue(), text);
    if (!range) return null;
    model.pushEditOperations([], [editFor(model, range, text.split('\n').slice(range.from - 1, range.toAfter))], () => null);
    if (model.getValue() !== text) model.setValue(text);
    savedAt = model.getAlternativeVersionId();
    host.changed(false);
    if (range.toAfter >= range.from) {
      marks = editor.deltaDecorations(marks, [{ range: new self.monaco.Range(range.from, 1, range.toAfter, 1),
        options: { isWholeLine: true, className: 'flaude-changed', linesDecorationsClassName: 'flaude-changed-mark' } }]);
      clearTimeout(markTimer);
      markTimer = setTimeout(() => { marks = editor.deltaDecorations(marks, []); }, CHANGED_MS);
    }
    return range;
  }

  /** What is on disk and what he has, side by side; the right side (his) can still be edited and is what Ctrl+S keeps. */
  function showBoth(disk) {
    const monaco = self.monaco;
    const mine = editor.getModel();
    document.getElementById('ed').hidden = true;
    const box = document.getElementById('both');
    box.hidden = false;
    if (both) both.dispose();
    both = monaco.editor.createDiffEditor(box, { automaticLayout: true, renderSideBySide: true, useInlineViewWhenSpaceIsLimited: false, originalEditable: false, minimap: { enabled: false } });
    both.setModel({ original: monaco.editor.createModel(disk, mine.getLanguageId()), modified: mine });
    both.getModifiedEditor().focus();
  }

  function closeBoth() {
    if (!both) return;
    const original = both.getModel().original;
    both.dispose();
    original.dispose();
    both = null;
    document.getElementById('both').hidden = true;
    document.getElementById('ed').hidden = false;
    editor.layout();
    editor.focus();
  }

  /** Disk's text taken over his: what he had is dropped. */
  function takeDisk(text) {
    closeBoth();
    editor.getModel().setValue(text);
    savedAt = editor.getModel().getAlternativeVersionId();
    host.changed(false);
  }

  function saved() {
    savedAt = editor.getModel().getAlternativeVersionId();
    host.changed(false);
  }

  self.FlaudeEditor = {
    open, applyDisk, showBoth, closeBoth, takeDisk, saved, retheme, dirty,
    /** His text kept from before (a reload, or the rendering shown meanwhile): it stands unsaved. */
    restore: (text) => { if (editor) editor.getModel().setValue(text); },
    text: () => (editor ? editor.getModel().getValue() : ''),
    focus: () => { if (both) both.getModifiedEditor().focus(); else if (editor) editor.focus(); },
    /** Where the caret is, so a flip back to the rendering and again lands where it was. */
    line: () => (editor ? editor.getPosition().lineNumber : 1),
    /** What is picked, with its lines; null when nothing is. */
    // Showing both sides: his side's pick, else the disk's.
    picked: () => {
      const sides = both ? [both.getModifiedEditor(), both.getOriginalEditor()] : [editor];
      const one = sides.find((side) => side && side.getSelection() && !side.getSelection().isEmpty());
      const range = one && one.getSelection();
      if (!range) return null;
      return { text: one.getModel().getValueInRange(range), from: range.startLineNumber, to: range.endLineNumber - (range.endColumn === 1 && range.endLineNumber > range.startLineNumber ? 1 : 0) };
    },
    reveal: (line) => { if (editor) { editor.revealLineInCenter(line); editor.setPosition({ lineNumber: line, column: 1 }); } },
  };
})();
