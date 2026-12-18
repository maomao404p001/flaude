/**
 * How long a line at the foot of the page stays. Trouble (something did not work) goes after a few seconds or
 * at his next key, since he has read it by then; news stays a little longer; that the server is gone stays
 * until it is back, as it is still true. Runs in the page and in tests.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.FlaudeNotice = api;
})(typeof self !== 'undefined' ? self : this, function () {
  const FATES = {
    trouble: { ms: 6000, onKey: true },
    news: { ms: 12000, onKey: false },
    stay: { ms: 0, onKey: false },
  };

  /** @param {'trouble'|'news'|'stay'} kind  @returns {{ms:number, onKey:boolean}} ms 0: until it is replaced */
  const noticeFate = (kind) => FATES[kind] || FATES.trouble;

  return { noticeFate };
});
