/** The phone's live line to the desk, kept up (public/phonelive.js). */
const test = require('node:test');
const assert = require('node:assert/strict');
const Live = require('../public/phonelive.js');

function setUp() {
  const sources = [];
  const timers = [];
  const heard = [];
  let clock = 1000;
  const open = () => {
    const on = {};
    const source = { readyState: 0, addEventListener: (type, fn) => { on[type] = fn; }, close() { this.readyState = 2; }, say: (type, data) => on[type]({ data: JSON.stringify(data) }) };
    sources.push(source);
    return source;
  };
  const live = Live.create({ open, handlers: { conv: (data) => heard.push(data) }, onUp: () => heard.push('up'), onDown: () => heard.push('down'),
    later: (fn, ms) => { timers.push({ fn, ms }); return timers.length; }, drop: () => undefined, now: () => clock });
  live.start();
  return { live, sources, timers, heard, pass: (ms) => { clock += ms; } };
}
const giveUp = (source) => { source.readyState = 2; source.onerror(); };

test('a stream answered with an error, which the browser gives up, is opened anew, each try a little later', () => {
  const t = setUp();
  giveUp(t.sources[0]);
  assert.deepEqual(t.heard, ['down']);
  t.timers[0].fn();
  assert.equal(t.sources.length, 2);
  giveUp(t.sources[1]);
  for (let n = 1; n < 6; n += 1) { t.timers[n].fn(); giveUp(t.sources[n + 1]); }
  assert.deepEqual(t.timers.map((one) => one.ms), [1000, 2000, 4000, 8000, 10000, 10000, 10000]);
  t.timers[6].fn();
  t.sources[7].onopen();
  giveUp(t.sources[7]);
  assert.equal(t.timers[7].ms, 1000, 'once it was up, the next wait is short again');
});

test('a stream the browser is still trying by itself is left to it', () => {
  const t = setUp();
  t.sources[0].readyState = 0;
  t.sources[0].onerror();
  assert.equal(t.timers.length, 0);
});

test('looked at again after a while away, the line is opened anew; after a glance elsewhere it is not', () => {
  const t = setUp();
  t.sources[0].readyState = 1;
  t.live.hidden(); t.pass(2000); t.live.seen();
  assert.equal(t.sources.length, 1);
  t.live.hidden(); t.pass(60000); t.live.seen();
  assert.equal(t.sources.length, 2);
  assert.equal(t.sources[0].readyState, 2, 'the old one is closed');
  t.sources[0].say('conv', 'old');
  t.sources[1].say('conv', 'new');
  assert.deepEqual(t.heard, ['new'], 'and no longer listened to');
});
