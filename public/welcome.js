/**
 * The first minute: a short list of things to try, each ticked off when the person actually does it,
 * gone for good once all are done or it is dismissed. Runs in the page and in tests.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.FlaudeWelcome = api;
})(typeof self !== 'undefined' ? self : this, function () {
  const STEPS = [
    // What a new person needs, in the order they meet it: say something; say more while it works; nod; work; see everything.
    { id: 'say', does: '說一句話', keys: '打字，按 Enter' },
    { id: 'more', does: '它還在回答時再說一句：它會先排著，或另開副本同時做', keys: '照樣按 Enter' },
    { id: 'nod', does: '它問「要我做嗎」時，按回答下面的「好」：在做事的格子裡，它會自己一路做完', keys: '點一下' },
    { id: 'work', does: '到一個專案裡動手做事', keys: 'Alt+Shift+Enter' },
    { id: 'list', does: '打開清單，看所有對話', keys: 'Alt+U' },
    // Only where codex or agy is installed: the list is done without it.
    { id: 'others', does: '問旁邊的 codex、agy 怎麼看（有裝才有）', keys: 'Alt+I', extra: true },
  ];
  const START = { done: {}, off: false };
  const isStep = (id) => STEPS.some((step) => step.id === id);

  /** @param {string} saved what this browser remembered */
  function read(saved) {
    let kept = null;
    try { kept = JSON.parse(saved || 'null'); } catch { return START; }
    if (!kept || typeof kept !== 'object' || !kept.done || typeof kept.done !== 'object') return START;
    return { done: Object.fromEntries(STEPS.filter((step) => kept.done[step.id] === true).map((step) => [step.id, true])), off: kept.off === true };
  }

  /** One thing done. The same state comes back when it was done already, or is not one of the things. */
  function did(state, id) {
    if (!isStep(id) || state.done[id]) return state;
    const done = { ...state.done, [id]: true };
    return { done, off: state.off || STEPS.every((step) => step.extra || done[step.id]) };
  }

  /** The things offered on this machine: asking the other models only where codex or agy is installed. */
  const stepsFor = (hasModels) => STEPS.filter((step) => hasModels || !step.extra);

  const dismiss = (state) => ({ ...state, off: true });
  const showing = (state) => !state.off;

  return { STEPS, stepsFor, read, did, dismiss, showing };
});
