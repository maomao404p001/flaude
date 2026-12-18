const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { createOutbound, formOf } = require('../lib/outbound');
const { checkThing } = require('../lib/installed');
const { choicesOf, timeOf } = require('../lib/installedsend');
const { tempDir } = require('./fixtures/tmp');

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

const THING = {
  name: 'Poster',
  send: { url: 'https://poster.example/api/posts', form: true, body: { caption: '{text}', account: '{option:account}', platform: 'feed' }, answer: 'scheduledAt', answerAs: 'time' },
  options: [{ key: 'account', label: '帳號', from: { url: 'https://poster.example/api/accounts', list: 'accounts', label: 'name', value: 'username', where: { platform: 'feed' } } }],
};

test('installed form: a thing may take form fields, name which fetched choices it offers, and answer with a time', () => {
  const checked = checkThing(THING);
  assert.equal(checked.ok, true, checked.error);
  assert.equal(checked.value.send.form, true);
  assert.equal(checked.value.send.answerAs, 'time');
  assert.deepEqual(checked.value.options[0].from.where, { platform: 'feed' });
  assert.equal(checkThing({ ...THING, send: { ...THING.send, body: '{text}' } }).ok, false, 'form fields need an object');
  assert.equal(checkThing({ ...THING, send: { ...THING.send, answerAs: 'html' } }).ok, false);
  assert.equal(checkThing({ ...THING, options: [{ ...THING.options[0], from: { ...THING.options[0].from, where: { platform: 3 } } }] }).ok, false);
});

test('installed form: text with every awkward character arrives whole as one field', async () => {
  const text = '第一行 & 第二行\n100% = "引號" + 加號 ; a=b&c=d';
  assert.equal(new URLSearchParams(formOf({ caption: text, account: 'me' })).get('caption'), text);
  let got = null;
  const { server, base } = await receiver((req, res, body) => { got = { type: req.headers['content-type'], body }; res.end('{"scheduledAt":1}'); });
  const dir = tempDir('flaude-form-');
  try {
    const answer = await createOutbound(dir).request({ method: 'POST', url: `${base}/posts`, form: true, body: { caption: '{text}', account: '{option:account}', platform: 'feed' } },
      { text, options: { account: 'shop&main' } });
    assert.equal(answer.ok, true);
    assert.match(got.type, /^application\/x-www-form-urlencoded/);
    const fields = new URLSearchParams(got.body);
    assert.equal(fields.get('caption'), text);
    assert.equal(fields.get('account'), 'shop&main', 'an option cannot add a field of its own');
    assert.equal(fields.get('platform'), 'feed');
    assert.deepEqual([...fields.keys()], ['caption', 'account', 'platform']);
  } finally {
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('installed form: only the fetched choices that match are offered', () => {
  const answer = { accounts: [{ platform: 'feed', username: 'a', name: 'A' }, { platform: 'video', username: 'b', name: 'B' }, { platform: 'feed', username: 'c', name: 'C' }] };
  assert.deepEqual(choicesOf(answer, { list: 'accounts', label: 'name', value: 'username', where: { platform: 'feed' } }), [{ label: 'A', value: 'a' }, { label: 'C', value: 'c' }]);
  assert.equal(choicesOf(answer, { list: 'accounts', label: 'name', value: 'username' }).length, 3, 'no filter offers them all');
});

test('installed form: a time the receiver gives in milliseconds is said as a day and an hour', () => {
  const at = new Date(2026, 11, 15, 20, 5).getTime();
  assert.equal(timeOf(at), '12/15 20:05');
  assert.equal(timeOf(String(at)), '12/15 20:05');
  assert.equal(timeOf('soon'), '');
  assert.equal(timeOf(null), '');
});
