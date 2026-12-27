/**
 * A sentence with pictures, copied out of a tile and pasted into another line, takes its pictures along.
 * The clipboard cannot hold words and several pictures at once, so a copy puts the words in text/plain and the
 * pictures as <img> addresses in text/html; a paste that finds Flaude's own picture addresses there numbers the
 * [圖N] marks after the pictures already in the line and fetches each picture back from where the page shows it.
 * A copy the page made nothing for (the browser's own text/html of the bubble) is read the same way.
 * The first half is plain logic (also used by tests); `attachCopy` is the page's.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.FlaudePicClip = api;
})(typeof self !== 'undefined' ? self : this, function () {
  const MARK = /\[圖(\d+)\]/g;
  // Only Flaude's own picture addresses; any other picture in a copied page is not taken.
  const ADDRESS = /<img\b[^>]*\bsrc="(?:https?:\/\/[^"/]+)?\/api\/image\?id=([0-9a-f]{18})"/g;

  const addressOf = (id) => `/api/image?id=${encodeURIComponent(id)}`;
  const escapeHtml = (text) => String(text).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

  const marksOf = (text) => Array.from(String(text).matchAll(MARK), (found) => Number(found[1]));

  /**
   * What goes on the clipboard: the words with the marks numbered once across all the sentences copied, and the
   * pictures in that order. Each sentence counts from 圖1, so the marks of the selection are taken in turn as each
   * sentence's selected part has them; a mark that is not next in turn is left as words.
   * @param {string} text what was selected
   * @param {Array<{ids:string[], marks:number[]}>} parts each sentence the selection touches, in page order:
   *   its picture ids, and the marks in the part of it that is selected
   * @returns {{text:string, html:string}|null} null when no picture of those sentences is in the selection
   */
  function copyOf(text, parts, origin) {
    const ids = [];
    const turn = parts.flatMap((part) => part.marks.map((k) => ({ k, id: part.ids[k - 1] })));
    let at = 0;
    const renumbered = String(text).replace(MARK, (whole, digits) => {
      const next = turn[at];
      if (!next || next.k !== Number(digits)) return whole;
      at += 1;
      const { id } = next;
      if (!id) return whole;
      // The same picture named twice in one sentence is one picture.
      if (!ids.includes(id)) ids.push(id);
      return `[圖${ids.indexOf(id) + 1}]`;
    });
    if (ids.length === 0) return null;
    const shots = ids.map((id, i) => `<img alt="圖${i + 1}" src="${escapeHtml(origin + addressOf(id))}">`).join('');
    return { text: renumbered, html: `<span>${escapeHtml(renumbered).replace(/\n/g, '<br>')}</span>${shots}` };
  }

  /**
   * A paste: the marks numbered after the pictures already in the line, and which picture each new number is.
   * @param {number} startAt the highest number already in the line
   * @returns {{text:string, pics:Array<{n:number, id:string}>}|null} null when the clipboard holds no picture of Flaude's
   */
  function pasteOf(plain, html, startAt) {
    const ids = Array.from(String(html || '').matchAll(ADDRESS), (found) => found[1]);
    if (ids.length === 0) return null;
    const pics = [];
    const text = String(plain || '').replace(MARK, (whole, digits) => {
      const id = ids[Number(digits) - 1];
      if (!id) return whole;
      const known = pics.find((pic) => pic.id === id);
      if (known) return `[圖${known.n}]`;
      const n = startAt + pics.length + 1;
      pics.push({ n, id });
      return `[圖${n}]`;
    });
    return { text, pics };
  }

  /** The picture ids of a sentence bubble, in the order they are shown (public/view.js picsHtml). */
  const idsIn = (bubble) => Array.from(bubble.querySelectorAll('.shots img'), (img) => (/[?&]id=([0-9a-f]{18})/.exec(img.getAttribute('src') || '') || [])[1]).filter(Boolean);

  /** The part of a sentence bubble the selection covers, as text. */
  function selectedIn(doc, selection, bubble) {
    const part = doc.createRange();
    part.selectNodeContents(bubble);
    const chosen = selection.getRangeAt(0);
    if (chosen.compareBoundaryPoints(Range.START_TO_START, part) > 0) part.setStart(chosen.startContainer, chosen.startOffset);
    if (chosen.compareBoundaryPoints(Range.END_TO_END, part) < 0) part.setEnd(chosen.endContainer, chosen.endOffset);
    return part.toString();
  }

  /** Ctrl+C over sentences with pictures puts the pictures' addresses beside the words. */
  function attachCopy(doc, origin) {
    doc.addEventListener('copy', (event) => {
      const selection = doc.getSelection ? doc.getSelection() : null;
      if (!selection || selection.isCollapsed || selection.rangeCount === 0 || !event.clipboardData) return;
      const parts = Array.from(doc.querySelectorAll('.msg.user')).filter((bubble) => selection.containsNode(bubble, true))
        .map((bubble) => ({ ids: idsIn(bubble), marks: marksOf(selectedIn(doc, selection, bubble)) })).filter((part) => part.ids.length && part.marks.length);
      const copied = parts.length ? copyOf(selection.toString(), parts, origin) : null;
      if (!copied) return;
      event.preventDefault();
      event.clipboardData.setData('text/plain', copied.text);
      event.clipboardData.setData('text/html', copied.html);
    });
  }

  return { copyOf, pasteOf, addressOf, attachCopy };
});
