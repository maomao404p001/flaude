/**
 * A long conversation draws its end first and the rest as it is scrolled to: measured with 400 items in
 * four tiles, drawing every one of them held a page that loads itself again for most of a second.
 */
const test = require('node:test');
const assert = require('node:assert/strict');

function loadView() {
  global.self = { FlaudeMd: require('../public/md.js'), FlaudeAsking: require('../public/asking.js'), FlaudeDiff: require('../public/diff.js'), FlaudeAgents: require('../public/agents.js'), FlaudeOffer: require('../public/offer.js'), FlaudeHtml: require('../public/htmlframe.js'), FlaudeTestBar: require('../public/testbar.js'), FlaudeToolOut: require('../public/toolout.js'), FlaudeLive: require('../public/live.js') };
  delete require.cache[require.resolve('../public/view.js')];
  require('../public/view.js');
  return global.self.FlaudeView;
}

test('long thread: only the last stretch is drawn at first; scrolling near the top brings the next stretch, oldest last', () => {
  const { firstShown, moreFrom, nearTop, SHOWN, STEP } = loadView();
  assert.equal(firstShown(30, SHOWN), 0, 'a short conversation is drawn whole');
  assert.equal(firstShown(400, SHOWN), 400 - SHOWN);
  assert.ok(SHOWN >= 60 && SHOWN <= 120, 'a dozen rounds or more are there without scrolling');
  assert.equal(moreFrom(320, STEP), 320 - STEP);
  assert.equal(moreFrom(10, STEP), 0, 'the last stretch is what is left');
  assert.equal(nearTop(200, 800), true, 'within a screen of the top');
  assert.equal(nearTop(5000, 800), false);
});
