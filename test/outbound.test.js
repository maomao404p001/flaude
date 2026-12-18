const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { createOutbound, fill, pick } = require('../lib/outbound');
const { tempDir } = require('./fixtures/tmp');

const SECRET = 'not-a-real-key-7f3a';

function receiver(handle) {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      let body = '';
      req.on('data', (chunk) => { body += chunk; });
      req.on('end', () => handle(req, res, body));
    });
    server.listen(0, '127.0.0.1', () => resolve({ server, base: `http://127.0.0.1:${server.address().port}` }));
  });
}

function scratch(secrets = { KEY: SECRET }) {
  const dir = tempDir('flaude-outbound-');
  fs.writeFileSync(path.join(dir, 'installed-secrets.json'), JSON.stringify(secrets));
  return dir;
}

test('outbound: a template takes the text and the options, in a JSON body or a plain one', () => {
  assert.deepEqual(fill({ text: '{text}', who: '{option:account}', n: 3, deep: ['{option:when}'] }, { text: 'hi "there"', options: { account: 'a1', when: 'now' } }),
    { text: 'hi "there"', who: 'a1', n: 3, deep: ['now'] });
  assert.equal(fill('t={text}&w={option:when}&x={option:none}', { text: 'a b', options: { when: 'now' } }), 't=a b&w=now&x=');
  assert.deepEqual(pick({ data: { items: [{ id: 7 }] } }, 'data.items'), [{ id: 7 }]);
  assert.equal(pick({ data: { count: 3 } }, 'data.count'), 3);
  assert.equal(pick({ data: null }, 'data.count'), undefined);
  assert.deepEqual(pick({ a: 1 }, ''), { a: 1 });
});

test('outbound: the secret goes in the header on the way out, and nowhere else', async () => {
  let got = null;
  const { server, base } = await receiver((req, res, body) => { got = { auth: req.headers.authorization, body, type: req.headers['content-type'] }; res.end(JSON.stringify({ id: 'r1' })); });
  try {
    const out = createOutbound(scratch());
    const answer = await out.request({ method: 'POST', url: `${base}/in`, headers: { Authorization: 'Bearer {secret:KEY}' }, body: { text: '{text}' } }, { text: 'hello' });
    assert.deepEqual(answer, { ok: true, status: 200, json: { id: 'r1' } });
    assert.equal(got.auth, `Bearer ${SECRET}`);
    assert.deepEqual(JSON.parse(got.body), { text: 'hello' });
    assert.match(got.type, /application\/json/);
    const missing = await out.request({ method: 'GET', url: `${base}/s`, headers: { Authorization: '{secret:OTHER}' } });
    assert.equal(missing.ok, false);
    assert.match(missing.error, /OTHER/);
  } finally { server.close(); }
});

test('outbound: an error from the receiver is said in plain words without the secret', async () => {
  const { server, base } = await receiver((req, res) => { res.writeHead(422, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: 'account is paused', echo: req.headers.authorization })); });
  try {
    const answer = await createOutbound(scratch()).request({ method: 'POST', url: base, headers: { Authorization: '{secret:KEY}' }, body: '{text}' }, { text: 'x' });
    assert.equal(answer.ok, false);
    assert.match(answer.error, /422/);
    assert.match(answer.error, /account is paused/);
    assert.doesNotMatch(JSON.stringify(answer), new RegExp(SECRET));
  } finally { server.close(); }
});

test('outbound: no redirect is followed, a slow receiver is given up on, a big answer is cut off', async () => {
  const { server, base } = await receiver((req, res) => {
    if (req.url === '/away') { res.writeHead(302, { Location: 'https://example.com/' }); res.end(); return; }
    if (req.url === '/slow') { setTimeout(() => res.end('{}'), 2000); return; }
    if (req.url === '/big') { res.end('x'.repeat(300 * 1024)); return; }
    res.end('{}');
  });
  try {
    const out = createOutbound(scratch(), { timeoutMs: 300, maxBytes: 256 * 1024 });
    const away = await out.request({ method: 'GET', url: `${base}/away` });
    assert.equal(away.ok, false);
    assert.match(away.error, /轉/);
    const slow = await out.request({ method: 'GET', url: `${base}/slow` });
    assert.equal(slow.ok, false);
    assert.match(slow.error, /沒有回應/);
    const big = await out.request({ method: 'GET', url: `${base}/big` });
    assert.equal(big.ok, false);
    assert.match(big.error, /太大/);
  } finally { server.closeAllConnections(); server.close(); }
});

test('outbound: a secrets file that is missing or wrong says so without guessing', async () => {
  const dir = tempDir('flaude-outbound-');
  const answer = await createOutbound(dir).request({ method: 'GET', url: 'http://127.0.0.1:9/x', headers: { A: '{secret:KEY}' } });
  assert.equal(answer.ok, false);
  assert.match(answer.error, /installed-secrets\.json/);
});

test('outbound: the text is put in once, as it is: words in it that look like a template are not filled', () => {
  const { fill } = require('../lib/outbound');
  const body = { content: '{text}', channel: '{option:room}' };
  const sent = fill(body, { text: 'see {option:room} and {secret:TOKEN} and {text}', options: { room: 'r1' } });
  assert.deepEqual(sent, { content: 'see {option:room} and {secret:TOKEN} and {text}', channel: 'r1' });
  assert.equal(fill('{option:room}', { text: '', options: { room: '{text}' } }), '{text}', 'a chosen value is not filled either');
});
