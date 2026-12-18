/**
 * What a Look call may ask for (lib/lookargs.js): a page on this machine's loopback only, never Flaude itself,
 * and every size, list and wait held to its cap.
 */
const test = require('node:test');
const assert = require('node:assert');
const { checkUrl, checkLook, LIMITS } = require('../lib/lookargs');

test('lookargs: loopback pages of any port, http or https, are taken; the address is normalised', () => {
  assert.deepStrictEqual(checkUrl('http://localhost:5173/a?b=1', 4497), { ok: true, url: 'http://localhost:5173/a?b=1' });
  assert.strictEqual(checkUrl('https://127.0.0.1:8443', 4497).url, 'https://127.0.0.1:8443/');
  assert.strictEqual(checkUrl('http://[::1]:3000/x', 4497).url, 'http://[::1]:3000/x');
  assert.strictEqual(checkUrl('http://LOCALHOST:3000', 4497).url, 'http://localhost:3000/');
  assert.strictEqual(checkUrl('localhost:3000/x', 4497).url, 'http://localhost:3000/x');
});

test('lookargs: anything off this machine, another scheme, or Flaude itself is refused with a reason', () => {
  const refused = (url, why) => {
    const got = checkUrl(url, 4497);
    assert.strictEqual(got.ok, false, url);
    assert.match(got.error, why, url);
  };
  refused('https://example.com/', /only pages served on this machine/);
  refused('http://192.168.1.5:3000/', /only pages served on this machine/);
  refused('http://127.0.0.2:3000/', /only pages served on this machine/);
  refused('http://localhost.example.com/', /only pages served on this machine/);
  refused('http://app.localhost:3000/', /only pages served on this machine/);
  refused('file:///C:/x.html', /http or https/);
  refused('javascript:alert(1)', /http or https/);
  refused('http://127.0.0.1:4497/', /Flaude itself/);
  refused('http://localhost:4497/api/state', /Flaude itself/);
  refused('not a url at all', /not an address/);
  refused('', /not an address/);
  refused(`http://localhost:3000/${'a'.repeat(3000)}`, /too long/);
  // Port 80 is the default port of http: Flaude on 80 is refused even without the number written.
  assert.strictEqual(checkUrl('http://localhost/', 80).ok, false);
});

test('lookargs: a call is taken in its shapes with each value held to its limits', () => {
  const plain = checkLook({ url: 'http://localhost:3000' }, 4497);
  assert.deepStrictEqual(plain.value, { url: 'http://localhost:3000/', viewports: [1280], height: 900, measure: [], read: [], sets: [], waitFor: null, steps: [] });
  const big = checkLook({ url: 'http://localhost:3000', viewports: [390, 99999, 50, 'x', 1280, 800, 1024, 1440], height: 99999,
    measure: ['.a', 3, 'b'.repeat(500)], wait_for: 999999 }, 4497).value;
  assert.deepStrictEqual(big.viewports, [390, 2000, 200, 1280]);
  assert.strictEqual(big.height, LIMITS.height[1]);
  assert.deepStrictEqual(big.measure, ['.a']);
  assert.deepStrictEqual(big.waitFor, { ms: LIMITS.waitMs });
  assert.deepStrictEqual(checkLook({ url: 'http://localhost:3000', wait_for: '#app .ready' }, 4497).value.waitFor, { selector: '#app .ready' });
  assert.strictEqual(checkLook({ url: 'https://example.com' }, 4497).ok, false);
  assert.match(checkLook({}, 4497).error, /url/);
});

test('lookargs: steps are click, fill, press and wait_for, each in its shape and capped; anything else is refused by its place', () => {
  const steps = (list) => checkLook({ url: 'http://localhost:3000', steps: list }, 4497);
  assert.deepStrictEqual(steps([{ click: '#menu' }, { fill: 'input[name=q]', text: 'wool' }, { press: 'Enter' }, { wait_for: '.results' }]).value.steps,
    [{ click: '#menu' }, { fill: 'input[name=q]', text: 'wool' }, { press: 'Enter' }, { wait_for: '.results' }]);
  assert.match(steps([{ click: '#a' }, { tap: '#b' }]).error, /steps\[1\]/);
  assert.match(steps([{ fill: '#a' }]).error, /steps\[0\].*text/);
  assert.match(steps([{ press: 'Hyper' }]).error, /steps\[0\].*key/);
  assert.match(steps([{ click: 'x'.repeat(LIMITS.selector + 1) }]).error, /steps\[0\]/);
  assert.match(steps('click').error, /steps/);
  assert.match(steps(Array.from({ length: LIMITS.steps + 1 }, () => ({ click: '#a' }))).error, new RegExp(`at most ${LIMITS.steps}`));
  assert.strictEqual(steps([{ fill: '#a', text: 'y'.repeat(LIMITS.text + 5) }]).value.steps[0].text.length, LIMITS.text);
  assert.deepStrictEqual(steps([{ press: 'a' }, { press: 'Escape' }, { press: 'ArrowDown' }, { press: 'Tab' }]).value.steps.length, 4);
});
