/**
 * Where Enter puts a sentence: said in the tile now when it is still, else after what it is doing (排隊), or done
 * at once in a copy of the project that carries what was said (副本做, lib/said.js). A sentence goes to a copy only
 * when nothing in it ties it to the work going on: it is not a reply, does not point back ("剛剛", "這個", "然後"),
 * and names no file that work touched. When in doubt it waits its turn: a copy costs a whole conversation.
 * The person sees where it went and can move it with one press (public/tile.js); Ctrl+Enter, Alt+Enter and Alt+B
 * still say where outright. No DOM here.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.FlaudeRoute = api;
})(typeof self !== 'undefined' ? self : this, function () {
  // Words that lean on what is going on now.
  const POINTS_BACK = /剛剛|剛才|這個|那個|這樣|這裡|那裡|上面|上一|然後|順便|接著|再來|繼續|改成|改回|不對|錯了|不是|等等|先別|停|還有|另外也|也要|一起|同一|it\b|that\b|this\b|then\b|also\b|instead\b/i;
  const SHORT = 12;

  /** The files the work going on has changed: their names, as a sentence would say them. */
  function touchedOf(items) {
    const at = items.map((item) => item.kind === 'user' && !item.queued).lastIndexOf(true);
    return Array.from(new Set(items.slice(at + 1).filter((item) => item.kind === 'tool' && item.diff && item.file)
      .map((item) => String(item.file).split(/[\\/]/).pop().toLowerCase()).filter(Boolean)));
  }

  /**
   * @param {{text:string, busy:boolean, chat:boolean, quoted?:boolean, inCopy?:boolean, items?:Array}} now
   * @returns {'here'|'queue'|'copy'}
   */
  function routeOf({ text, busy, chat, quoted = false, inCopy = false, items = [] }) {
    if (!busy) return 'here';
    const said = String(text || '').trim();
    if (chat || inCopy || quoted || said.length < SHORT || said.startsWith('/') || said.startsWith('!')) return 'queue';
    if (POINTS_BACK.test(said)) return 'queue';
    const lower = said.toLowerCase();
    if (touchedOf(items).some((name) => lower.includes(name) || lower.includes(name.replace(/\.[^.]+$/, '')))) return 'queue';
    return 'copy';
  }

  return { routeOf, touchedOf };
});
