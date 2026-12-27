/**
 * Saying something on the phone (public/phonethread.js, public/phoneout.js) in a real browser at a phone's size:
 * what is not sent stays with its conversation, what is sent is seen at once, and what did not go is sent again by
 * one button. Skipped where no Chrome or Edge is installed.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { onPhone, skip } = require('./fixtures/phonepage');

const BOOT = `<script>
  localStorage.clear();
  document.getElementById('view-list').hidden = true;
  document.getElementById('view-thread').hidden = false;
  const tool = (n, more) => ({ id: 't' + n, kind: 'tool', name: 'Bash', input: { command: 'ls' }, summary: 'ls', result: 'one', era: 0, ...more });
  window.threads = {
    a: [{ id: 'a1', kind: 'user', text: 'which', era: 0 }, { id: 'a2', kind: 'text', text: 'SSE.\\n\\n帶去做事：webshop', era: 0 }],
    b: [{ id: 'b1', kind: 'user', text: 'fix', era: 0 }, tool(1), tool(2), tool(3), { id: 'b2', kind: 'text', text: 'done '.repeat(900), era: 0 }],
  };
  window.rows = { a: { id: 'a', mode: 'idle', chat: true, turns: 1, cwd: '/x' }, b: { id: 'b', mode: 'idle', chat: false, turns: 1, cwd: '/w/shop' } };
  window.FlaudePhone = { itemsOf: (id) => threads[id] };
  window.posts = []; window.carried = []; window.notices = [];
  // How the desk answers: 'ok', 'no' (nothing gets through) or 'wait' (no answer until freed).
  window.desk = 'ok';
  window.free = () => {};
  const post = (url, body) => {
    posts.push({ url, body });
    if (url !== '/api/send') return Promise.resolve({});
    if (desk === 'no') return Promise.reject(new Error('連不到電腦上的 Flaude'));
    if (desk === 'wait') return new Promise((done) => { window.free = () => done({ id: 'srv' }); });
    return Promise.resolve({ id: 'srv' });
  };
  window.talk = FlaudePhoneThread.create(document, { get: async () => ({ items: [] }), post, card: { open() {} }, onNotice: (text) => notices.push(text), rowOf: (id) => rows[id],
    carry: (id, name) => { carried.push([id, name]); return new Promise((done) => { window.arrived = done; }); } });
  const $ = (id) => document.getElementById(id);
  const frame = () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(done, 0))));
  const type = (text) => { $('say').value = text; $('say').dispatchEvent(new Event('input')); };
  const sends = () => posts.filter((one) => one.url === '/api/send');
  const shows = (text) => $('thread-scroll').innerText.includes(text);
</script>`;

const run = (body) => onPhone(BOOT, `(async () => { ${body} })()`);

test('phone: what it did is one line, 做了 N 步, opened by a tap; 回到最下面 is there while the end is out of sight', { skip }, async () => {
  const seen = await run(`
    await talk.open('b'); await frame();
    const steps = () => document.querySelector('#thread .foldline'); const tall = (id) => document.querySelector('[data-id="' + id + '"]').offsetHeight;
    const shut = { words: steps().innerText.trim(), tool: tall('t1'), finger: steps().offsetHeight >= 44, away: $('to-end').hidden };
    steps().click(); const open = tall('t1') > 0; steps().click();
    $('thread-scroll').scrollTop = 0; await frame();
    const up = { away: $('to-end').hidden, end: talk.atEnd() };
    $('to-end').click(); await frame();
    const down = { away: $('to-end').hidden, end: talk.atEnd() };
    rows.b = { ...rows.b, mode: 'chat' }; talk.onConv(rows.b);
    [4, 5].forEach((n) => talk.onItem('b', tool(n))); await frame();
    const working = { lines: Array.from(document.querySelectorAll('#thread .foldline')).map((one) => one.innerText.trim()), now: tall('t5') > 0, before: tall('t4') };
    rows.b = { ...rows.b, mode: 'idle' }; talk.onConv(rows.b); await frame();
    return { shut, open, up, down, working, done: Array.from(document.querySelectorAll('#thread .foldline')).map((one) => one.innerText.trim()), tabs: getComputedStyle($('tabs')).display, back: document.querySelector('#view-thread .to-list').offsetHeight >= 44 };`);
  assert.deepEqual(seen, { shut: { words: '做了 3 步', tool: 0, finger: true, away: true }, open: true, up: { away: false, end: false }, down: { away: true, end: true },
    working: { lines: ['做了 3 步', '做了 1 步'], now: true, before: 0 }, done: ['做了 3 步', '做了 2 步'], tabs: 'none', back: true });
});

test('phone: a run cut by what is not drawn yet has its one line, and all of a long thread can be scrolled to', { skip }, async () => {
  const seen = await run(`
    threads.b = [{ id: 'u0', kind: 'user', text: 'begin here', era: 0 }].concat(Array.from({ length: 300 }, (_, n) => tool(n)), { id: 'z', kind: 'text', text: 'end', era: 0 });
    await talk.open('b'); await frame();
    for (let n = 0; n < 6; n += 1) { $('thread-scroll').scrollTop = 0; await frame(); }
    return { lines: Array.from(document.querySelectorAll('#thread .foldline')).map((one) => one.innerText.trim()), begin: shows('begin here'), first: document.querySelector('#thread').children[1].className };`);
  assert.deepEqual(seen, { lines: ['做了 300 步'], begin: true, first: 'foldline' });
});

test('phone: what is typed and not sent stays with its own conversation', { skip }, async () => {
  const seen = await run(`
    await talk.open('a'); type('for a only');
    await talk.open('b'); const inB = $('say').value; type('for b');
    await talk.open('a'); const backInA = $('say').value;
    await talk.open('b'); return { inB, backInA, backInB: $('say').value };`);
  assert.deepEqual(seen, { inB: '', backInA: 'for a only', backInB: 'for b' });
});

test('phone: 帶去做事 is a button under the chat\'s latest answer; pressed twice it goes once; 要 typed still does it', { skip }, async () => {
  const seen = await run(`
    await talk.open('a'); const button = () => document.querySelector('#thread .offer:not(.new)');
    const before = { live: !button().disabled, words: button().innerText.trim(), tall: button().getBoundingClientRect().height >= 44, others: getComputedStyle(document.querySelector('#thread .offer.new')).display, line: $('say').placeholder, hint: shows('回「要」') };
    button().click(); button().click(); await frame();
    const going = { off: button().disabled, words: button().innerText.trim() };
    arrived(); await frame();
    const after = !button().disabled;
    type('要啦'); $('send').click(); await frame();
    const typed = { line: $('say').value, sends: sends().length, carried: carried.length };
    arrived(); await frame();
    talk.onItem('a', { id: 'a3', kind: 'user', text: 'no', era: 0 }); await frame();
    return { before, going, after, first: carried[0], typed, spent: button().disabled };`);
  assert.deepEqual(seen, { before: { live: true, words: '帶去 webshop 做事', tall: true, others: 'none', line: '聊點什麼', hint: false }, going: { off: true, words: '正在帶去 webshop…' }, after: true,
    first: ['a', 'webshop'], typed: { line: '', sends: 0, carried: 2 }, spent: true });
});

test('phone: what did not go stays with why and 重送, under the same key; taken back, it is in the line again', { skip }, async () => {
  const seen = await run(`
    await talk.open('b'); desk = 'no'; type('one'); $('send').click(); await frame();
    const failed = { shown: shows('one'), why: shows('連不到電腦上的 Flaude'), line: $('say').value };
    await talk.open('a'); const elsewhere = shows('重送');
    await talk.open('b'); desk = 'ok'; document.querySelector('[data-again]').click(); await frame();
    const keys = new Set(sends().map((one) => one.body.key)).size;
    talk.onItem('b', { id: 'srv', kind: 'user', text: 'one', key: sends()[0].body.key, era: 0 }); await frame();
    const after = { tries: sends().length, keys, again: shows('重送') };
    desk = 'no'; type('two'); $('send').click(); await frame();
    document.querySelector('[data-back]').click(); await frame();
    return { failed, elsewhere, after, line: $('say').value, left: shows('重送') };`);
  assert.deepEqual(seen, { failed: { shown: true, why: true, line: '' }, elsewhere: false, after: { tries: 2, keys: 1, again: false }, line: 'two', left: false });
});

test('phone: a sentence is in the thread the moment it is sent, once, and the line is free for the next', { skip }, async () => {
  const seen = await run(`
    await talk.open('b'); desk = 'wait'; type('hello there'); $('send').click(); await frame();
    const atOnce = { shown: shows('hello there'), line: $('say').value, atEnd: talk.atEnd() };
    const sent = sends()[0].body;
    talk.onItem('b', { id: 'b9', kind: 'user', text: 'hello there', key: sent.key, era: 0 }); await frame();
    const twice = $('thread-scroll').innerText.split('hello there').length - 1;
    free(); await frame();
    return { atOnce, conv: sent.conv, text: sent.text, twice, still: $('thread-scroll').innerText.split('hello there').length - 1 };`);
  assert.deepEqual(seen, { atOnce: { shown: true, line: '', atEnd: true }, conv: 'b', text: 'hello there', twice: 1, still: 1 });
});
