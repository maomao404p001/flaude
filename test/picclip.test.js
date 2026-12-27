// A sentence with pictures copied from one tile and pasted in another takes its pictures along (public/picclip.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const Clip = require('../public/picclip.js');
const { create } = require('../app');
const { tempDir } = require('./fixtures/tmp');

const png = (fill) => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40, fill)]).toString('base64');
const ORIGIN = 'http://127.0.0.1:4000';
const A = 'aaaaaaaaaaaaaaaaaa';
const B = 'bbbbbbbbbbbbbbbbbb';
const C = 'cccccccccccccccccc';

test('picclip: copied, the pictures go along as addresses; pasted, they come back after the ones already in the line', () => {
  const copied = Clip.copyOf('比較[圖1]和[圖2]', [{ ids: [A, B], marks: [1, 2] }], ORIGIN);
  assert.equal(copied.text, '比較[圖1]和[圖2]');
  assert.match(copied.html, /<img alt="圖1" src="http:\/\/127\.0\.0\.1:4000\/api\/image\?id=a{18}">/);
  const pasted = Clip.pasteOf(copied.text, copied.html, 0);
  assert.deepEqual(pasted, { text: '比較[圖1]和[圖2]', pics: [{ n: 1, id: A }, { n: 2, id: B }] });
  const after = Clip.pasteOf(copied.text, copied.html, 3);
  assert.deepEqual(after, { text: '比較[圖4]和[圖5]', pics: [{ n: 4, id: A }, { n: 5, id: B }] }, 'the line already has 圖1 to 圖3');
});

test('picclip: two sentences, each with its own [圖1], keep their own pictures', () => {
  const copied = Clip.copyOf('看[圖1]\n再看[圖1][圖2]', [{ ids: [A], marks: [1] }, { ids: [B, C], marks: [1, 2] }], ORIGIN);
  assert.equal(copied.text, '看[圖1]\n再看[圖2][圖3]');
  assert.deepEqual(Clip.pasteOf(copied.text, copied.html, 0).pics.map((pic) => pic.id), [A, B, C]);
  // From the second mark of one sentence to the first of the next: B of the first, then C of the second.
  const across = Clip.copyOf('[圖2]\n[圖1]', [{ ids: [A, B], marks: [2] }, { ids: [C], marks: [1] }], ORIGIN);
  assert.deepEqual(Clip.pasteOf(across.text, across.html, 0), { text: '[圖1]\n[圖2]', pics: [{ n: 1, id: B }, { n: 2, id: C }] });
});

test('picclip: a copy the page made no payload for (the pictures as the browser copied them) is understood too', () => {
  const html = `<span class="said">[圖1][圖2]</span><span class="shots"><img alt="圖1" src="${ORIGIN}/api/image?id=${A}"><img alt="圖2" src="/api/image?id=${B}"></span>`;
  assert.deepEqual(Clip.pasteOf('[圖1][圖2]', html, 0), { text: '[圖1][圖2]', pics: [{ n: 1, id: A }, { n: 2, id: B }] });
});

test('picclip: nothing of Flaude in the clipboard: the paste is left to the browser', () => {
  assert.equal(Clip.pasteOf('[圖1] 只是字', '', 0), null);
  assert.equal(Clip.pasteOf('hi', '<img src="https://example.com/x.png">', 0), null);
  assert.equal(Clip.copyOf('沒有圖', [], ORIGIN), null);
  // A mark with no picture behind it stays as it was written.
  assert.deepEqual(Clip.pasteOf('[圖1][圖7]', Clip.copyOf('[圖1]', [{ ids: [A], marks: [1] }], ORIGIN).html, 0), { text: '[圖1][圖7]', pics: [{ n: 1, id: A }] });
});

test('picclip: copied from A with two pictures and pasted in B, what B sends has both pictures', async () => {
  const procs = [];
  const spawnClaude = (opts) => {
    const proc = { opts, sent: [], images: [], send: (text, images) => { proc.sent.push(text); proc.images.push(images || []); }, interrupt() {}, close() {} };
    procs.push(proc);
    return proc;
  };
  const app = create({ dataDir: tempDir('flaude-picclip-'), spawnClaude, checkClaude: async () => 'ok',
    detectModels: async () => ({ names: [], ask: async () => '' }), sessions: { list: async () => [], load: async () => null }, scout: async () => '' });
  await app.ready;
  const server = http.createServer(app.handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = async (url, body) => (await fetch(base + url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).json();
  const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
  try {
    const one = png(1);
    const two = png(2);
    const a = (await post('/api/new', {})).id;
    const b = (await post('/api/new', {})).id;
    await post('/api/send', { conv: a, text: '左邊[圖1]右邊[圖2]', images: [{ type: 'image/png', data: one }, { type: 'image/png', data: two }] });
    await settle();
    // In A: the sentence as the page shows it, copied.
    const said = (await (await fetch(`${base}/api/state`)).json()).items[a].find((item) => item.kind === 'user');
    const copied = Clip.copyOf(said.text, [{ ids: said.images.map((image) => image.id), marks: [1, 2] }], base);
    // In B: pasted into an empty line, each picture fetched from where it is shown, then sent.
    const pasted = Clip.pasteOf(copied.text, copied.html, 0);
    const images = await Promise.all(pasted.pics.map(async (pic) => {
      const res = await fetch(`${base}${Clip.addressOf(pic.id)}`);
      return { type: res.headers.get('content-type'), data: Buffer.from(await res.arrayBuffer()).toString('base64') };
    }));
    await post('/api/send', { conv: b, text: pasted.text, images });
    await settle();
    const inB = procs.find((proc) => proc.opts.conv === b) || procs[procs.length - 1];
    assert.deepEqual(inB.sent, ['左邊[圖1]右邊[圖2]']);
    assert.deepEqual(inB.images[0], [{ type: 'image/png', data: one }, { type: 'image/png', data: two }]);
  } finally { app.close(); server.close(); }
});
