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
    { id: 'say', does: '說一句話', keys: '打字，按 Enter' },
    { id: 'tile', does: '再開一格，同時聊第二件事', keys: 'Alt+Enter' },
    { id: 'list', does: '打開清單，看所有對話', keys: 'Alt+U' },
    { id: 'work', does: '到一個專案裡動手做事', keys: 'Alt+Shift+Enter' },
    // Only where codex or agy is installed: the list is done without it.
    { id: 'others', does: '問旁邊的 codex、agy 怎麼看（有裝才有）', keys: 'Alt+I，再按 Alt+C 帶給 Claude', extra: true },
    { id: 'palette', does: '換個配色', keys: 'Alt+T' },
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
