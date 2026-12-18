/**
 * The baggage figure in the header as a small gauge that fills as the conversation grows, yellow and then red
 * at the same thresholds as the figure itself; and the moment a turn ends, when the frame gives its pulse
 * (the frame itself: public/working.js and style.css).
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.FlaudeTurnLine = api;
})(typeof self !== 'undefined' ? self : this, function () {
  // The full gauge when the server has not said where this conversation relays: the red level of lib/baggage.js.
  const USUAL_RELAY = 350000;

  const wan = (n) => (n >= 10000 ? `${Math.round(n / 10000)} 萬` : String(Math.round(n)));

  /** @returns {{fill:number, level:string, text:string}|null} null when there is no baggage to show */
  function gaugeOf({ baggage, relayAt, level }) {
    if (!(baggage > 0)) return null;
    const fill = Math.min(1, baggage / (relayAt > 0 ? relayAt : USUAL_RELAY));
    return { fill: Math.round(fill * 1000) / 1000, level: level || 'ok', text: `行李 ${wan(baggage)}`, figure: wan(baggage) };
  }

  const gaugeHtml = () => '<span class="bn"></span><span class="gauge" aria-hidden="true"><i></i></span>';

  /** 'work' while busy, 'land' at the moment a turn ends, '' otherwise; a page just opened (was unknown) never lands. */
  function phaseOf(wasBusy, busy) {
    if (busy) return 'work';
    return wasBusy === true ? 'land' : '';
  }

  /** Draws the baggage into the header's .bag: empty when there is none, so the dot before it goes too. */
  function drawGauge(bag, summary) {
    const gauge = gaugeOf(summary);
    if (!gauge) { if (bag.textContent) bag.textContent = ''; bag.className = 'bag'; return; }
    if (!bag.querySelector('.gauge')) bag.innerHTML = gaugeHtml();
    // The frame carries the figure alone (shown past the first warning, or on hover); the word is in the tooltip.
    bag.querySelector('.bn').textContent = gauge.figure;
    // Its words show on hover and on keyboard focus (public/tip.js), with the figure in front.
    bag.dataset.tipText = `${gauge.text}。每說一句 Claude 都要重讀的字，越多越慢、越吃額度，太多時會自己接力到新的一場。`;
    bag.querySelector('.gauge i').style.transform = `scaleX(${gauge.fill})`;
    bag.className = `bag${gauge.level === 'ok' ? '' : ` ${gauge.level}`}`;
  }

  return { gaugeOf, gaugeHtml, phaseOf, drawGauge };
});
