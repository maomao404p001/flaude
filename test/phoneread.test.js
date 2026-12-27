/**
 * Reading further up a long conversation on the phone (public/phonethread.js, public/view.js), in a real browser at
 * a phone's size: words that arrive, and the live line taken up again, leave the reader where he was. Skipped where
 * no Chrome or Edge is installed.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const http = require('http');
const path = require('path');
const { createHeadless, findBrowser } = require('../lib/headless');
const { tempDir } = require('./fixtures/tmp');

const PUBLIC = path.join(__dirname, '..', 'public');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };
const program = findBrowser();

// The phone's own page without its start (phone.js): the thread alone, given made items instead of a desk.
const BOOT = `<script>
  const made = Array.from({ length: 300 }, (_, n) => ({ id: 'i' + n, kind: n % 2 ? 'text' : 'user', text: 'said ' + n + ' ' + 'words '.repeat(40), era: 0 }));
  made[4] = { ...made[4], queued: true };
  made[295] = { id: 'i295', kind: 'tool', name: 'Bash', input: { command: 'ls' }, result: 'one\\ntwo', done: true, era: 0 };
  document.getElementById('view-list').hidden = true;
  document.getElementById('view-thread').hidden = false;
  window.FlaudePhone = { itemsOf: () => made };
  window.talk = FlaudePhoneThread.create(document, { get: async () => ({}), post: async () => ({}), card: { open() {} }, onNotice() {}, rowOf: () => ({ id: 'c', mode: 'idle', chat: true, cwd: '/x' }) });
  const scroller = document.getElementById('thread-scroll');
  const frame = () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
  const topOf = (id) => { const node = document.querySelector('#thread [data-id="' + id + '"]'); return node ? Math.round(node.getBoundingClientRect().top) : null; };
  window.tryIt = async () => {
    await talk.open('c'); await frame();
    const tool = () => document.querySelector('#thread [data-id="i295"] details');
    tool().querySelector('summary').click();
    scroller.scrollTop -= 400; await frame();
    talk.onItem('c', { ...made[4], queued: false }); await frame();
    const toolOpen = tool().open;
    tool().querySelector('summary').click();
    talk.onItem('c', { ...made[4], queued: false }); await frame();
    const toolFolded = !tool().open;
    const other = document.querySelector('#thread [data-id="i290"]');
    talk.onDelta('c', 'i299', ' tail-word'); await frame();
    const onlyItsOwn = other.isConnected && document.querySelector('#thread [data-id="i299"]').textContent.includes('tail-word');
    const drawnFirst = document.querySelectorAll('#thread > [data-id]').length;
    for (let n = 0; n < 2; n += 1) { scroller.scrollTop = 0; await frame(); }
    const eye = scroller.getBoundingClientRect().top + 100;
    const reading = Array.from(document.querySelectorAll('#thread > [data-id]')).find((one) => one.getBoundingClientRect().bottom > eye).dataset.id;
    const seen = { toolOpen, toolFolded, onlyItsOwn, drawnFirst, reading, before: topOf(reading) };
    talk.onDelta('c', 'i299', ' and more'); await frame();
    seen.delta = topOf(reading);
    talk.onItem('c', { id: 'i300', kind: 'text', text: 'new', era: 0 }); await frame();
    seen.item = topOf(reading);
    talk.onItems('c', made.map((one) => ({ ...one, queued: false })).concat({ id: 'i300', kind: 'text', text: 'new', era: 0 })); await frame();
    seen.again = topOf(reading);
    talk.toEnd(); await frame();
    talk.onItem('c', { id: 'i301', kind: 'text', text: 'the end', era: 0 }); await frame();
    seen.atEnd = talk.atEnd();
    seen.drawnAtEnd = document.querySelectorAll('#thread > [data-id]').length;
    const on = (day, min) => 'i' + new Date(2026, 11, day, 14, min).getTime().toString(36) + '-' + min;
    const timed = [{ id: on(19, 1), kind: 'user', text: 'one' }, { id: on(19, 2), kind: 'text', text: 'a' }, { id: on(20, 3), kind: 'user', text: 'two' }];
    talk.onItems('c', timed); await frame();
    talk.onItem('c', { id: on(20, 4), kind: 'user', text: 'three' });
    talk.onItem('c', { id: on(21, 5), kind: 'user', text: 'four' }); await frame();
    const rows = Array.from(document.querySelectorAll('#thread > *'));
    seen.days = rows.map((one) => (one.className === 'dayrow' ? one.textContent.split(' ')[0].split('月')[1] : one.innerText.trim()));
    seen.clock = getComputedStyle(document.querySelector('#thread .sat'), '::before').content;
    return seen;
  };
</script>`;

function serve() {
  const server = http.createServer((req, res) => {
    const name = req.url.split('?')[0].slice(1) || 'phone.html';
    const file = path.join(PUBLIC, name);
    if (!file.startsWith(PUBLIC) || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
    res.end(name === 'phone.html' ? fs.readFileSync(file, 'utf8').replace('<script src="/phone.js"></script>', BOOT) : fs.readFileSync(file));
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

test('the phone: reading further up, new words and a line taken up again leave the reader where he was', { skip: program ? false : 'no Chrome or Edge on this machine' }, async () => {
  const server = await serve();
  const headless = createHeadless({ program, profileDir: tempDir('flaude-phoneread-'), idleMs: 60000, startMs: 60000 });
  try {
    const seen = await headless.use(async (page) => {
      await page.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
      await page.send('Page.enable');
      const loaded = page.once('Page.loadEventFired');
      await page.send('Page.navigate', { url: `http://127.0.0.1:${server.address().port}/` });
      await loaded;
      const got = await page.send('Runtime.evaluate', { expression: 'tryIt()', returnByValue: true, awaitPromise: true });
      assert.equal(got.exceptionDetails, undefined, JSON.stringify(got.exceptionDetails));
      return got.result.value;
    });
    assert.equal(seen.toolOpen, true, 'a tool he opened stays open');
    assert.equal(seen.toolFolded, true, 'and folded again stays folded');
    assert.equal(seen.onlyItsOwn, true, 'arriving words draw their own item only');
    assert.equal(seen.drawnFirst, 80, 'a sentence that waited far back, now begun, does not draw all between');
    assert.ok(Number(seen.reading.slice(1)) < 220, `scrolled up past the first stretch: ${seen.reading}`);
    ['delta', 'item', 'again'].forEach((step) => assert.ok(seen[step] !== null && Math.abs(seen[step] - seen.before) <= 2, `${step}: ${JSON.stringify(seen)}`));
    assert.equal(seen.atEnd, true, 'at the end, it goes on following');
    assert.equal(seen.drawnAtEnd, 80, 'and only the last stretch stays drawn');
    assert.deepEqual(seen.days, ['19日', 'one', 'a', '20日', 'two', 'three', '21日', 'four'], 'a date before the first sentence of each day, and no time in the words of a sentence');
    assert.match(seen.clock, /14:01/, 'the time is there to see (public/stamp.js)');
  } finally {
    await headless.stop();
    server.close();
  }
});
