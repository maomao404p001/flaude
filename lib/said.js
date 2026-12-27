/**
 * What was said in a conversation, for a copy that does one thing beside it: the person's sentences and Claude's
 * words, without the tools and what they printed. Measured on twelve real conversations (2026-12-18) that is 0.1%
 * to 11% of everything, so a copy starts knowing what was talked about and decided at little cost. A long talk
 * keeps its end: the newest is what the thing just asked for stands on.
 */
const SAID_MAX = 30000;

/** @param {Array<{kind:string, text?:string, queued?:boolean}>} items a thread, oldest first  @returns {string} '' when nothing was said */
function saidOf(items, max = SAID_MAX) {
  const lines = (items || [])
    .filter((item) => (item.kind === 'user' && !item.queued) || item.kind === 'text')
    .map((item) => ({ who: item.kind === 'user' ? '使用者' : 'Claude', text: String(item.text || '').trim() }))
    .filter((one) => one.text)
    .map((one) => `【${one.who}】${one.text}`);
  const all = lines.join('\n\n');
  if (all.length <= max) return all;
  return `（前面還有，只留最後這段）\n…${all.slice(-max)}`;
}

module.exports = { saidOf, SAID_MAX };
