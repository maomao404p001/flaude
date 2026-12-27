/**
 * What an answer waits on the person for: the closing question, and each "等你說好再…" in the middle of the answer
 * that would otherwise be missed, in the order they are said. 都做 (public/tile.js) says yes to all of them with one
 * press, in one sentence that lists them: one turn, one answer. No DOM here.
 */
(function (root, factory) {
  const inNode = typeof require === 'function';
  const api = factory(inNode ? require('./md.js') : root.FlaudeMd);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.FlaudeNod = api;
})(typeof self !== 'undefined' ? self : this, function (Md) {
  const LI_MARK = /^\s*(?:[-*+]|\d+[.)])\s+/;
  const YES_NO = /(?:嗎|吗|好不好|要不要|可不可以|可以不|對不對|是不是|行不行|OK\s*嗎)\s*[?？]$|^(?:要不要|可不可以|能不能)/;
  // "等你說好再重開", "你點頭我就套用": the yes it waits for.
  const WAIT = /(?:等你|你說好|你點頭|你同意|你確認)[^。！？!?\n]*?(?:再|就)[^，,。！？!?\n]{1,16}/;
  const MAX_WAITS = 2;
  const MAX_WAY = 24;
  const YES = { label: '好', text: '好' };
  const NO = { label: '不要', text: '不要' };

  const plain = (text) => String(text).replace(/\*\*/g, '').replace(LI_MARK, '').trim();
  const sentencesOf = (text) => String(text).match(/[^。！？!?\n]+[。！？!?]*/g) || [];

  /** "A，還是 B？" → [A, B]; a leading "按鈕該" is not part of the way. */
  function waysOf(question) {
    const body = question.replace(/[?？]\s*$/, '');
    const at = body.lastIndexOf('還是');
    if (at <= 0) return null;
    const before = body.slice(0, at).replace(/[，,、\s]+$/, '');
    const lead = before.split(/[，,：:]/).pop();
    const cut = /(?:應該|該|是要|想要)/.exec(lead);
    const first = (cut ? lead.slice(cut.index + cut[0].length) : lead).trim();
    const second = body.slice(at + 2).replace(/^[，,\s]+/, '').trim();
    if (!first || !second || first.length > MAX_WAY || second.length > MAX_WAY) return null;
    // Claude's words are never a command to run, even one press away.
    if ([first, second].some((way) => /^[!！]/.test(way))) return null;
    return [first, second];
  }

  function closingChoices(question) {
    const ways = waysOf(question);
    if (ways) return ways.map((way) => ({ label: way, text: way }));
    return YES_NO.test(question) ? [YES, NO] : [];
  }

  /** The sentences in the middle of the answer that wait for a yes, with the words that find them in the drawn answer. */
  function waitsOf(blocks, question) {
    return blocks.filter((block) => block.type === 'p' || block.type === 'li')
      .flatMap((block) => sentencesOf(plain(block.raw)).map((one) => one.trim()))
      .filter((one) => one && one !== question)
      .map((one) => ({ one, hit: WAIT.exec(one) }))
      .filter(({ hit }) => hit)
      .slice(0, MAX_WAITS)
      .map(({ one, hit }) => ({ quote: one, mark: hit[0], choices: [YES, NO] }));
  }

  /**
   * @param {string} text an answer, as markdown
   * @returns {Array<{quote:string, mark?:string, close?:boolean, choices:Array<{label:string, text:string}>}>}
   *   the things it waits on, in the order they are said; close: the closing question.
   */
  function nodsOf(text) {
    const blocks = Md.splitBlocks(String(text || ''));
    const last = blocks[blocks.length - 1];
    const tail = last && last.type === 'p' ? Md.splitTrailingQuestion(last.raw.replace(/\*\*/g, ''))[1] : '';
    const question = plain(tail);
    const rows = waitsOf(blocks, question).concat(question ? [{ quote: question, close: true, choices: closingChoices(question) }] : []);
    return rows;
  }

  /**
   * 都做: what one press says yes to, in the order it was asked. A closing question of two ways, or an open one, is
   * not a yes: it is left to be answered in words, and alone it gets no press at all.
   * @returns {Array<{text:string, quote:string}>}
   */
  function yesesOf(text) {
    return nodsOf(text).filter((row) => row.choices.includes(YES)).map((row) => ({ text: '好', quote: row.quote }));
  }

  /**
   * 都做 as one sentence: one turn, one answer. One thing is 好 under its sentence; several are listed, numbered.
   * @returns {{text:string, quote?:string}|null}
   */
  function doAllOf(text) {
    const yeses = yesesOf(text);
    if (yeses.length === 0) return null;
    if (yeses.length === 1) return yeses[0];
    return { text: `都照你說的做：\n${yeses.map((one, i) => `${i + 1}. ${one.quote}`).join('\n')}` };
  }

  return { nodsOf, waysOf, yesesOf, doAllOf };
});
