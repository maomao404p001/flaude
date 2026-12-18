const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createInstalledSend, choicesOf } = require('../lib/installedsend');
const { createInstalledList } = require('../lib/installed');
const { tempDir } = require('./fixtures/tmp');

const POSTER = {
  name: 'Poster', mark: 'P',
  send: { url: 'http://127.0.0.1:4496/in', headers: { Authorization: 'Bearer {secret:K}' }, body: { text: '{text}', account: '{option:account}', when: '{option:when}' }, answer: 'slot' },
  options: [{ key: 'account', label: '帳號', from: { url: 'http://127.0.0.1:4496/accounts', list: 'accounts', label: 'name', value: 'id' } },
    { key: 'when', label: '什麼時候', choices: [{ label: '下一個空檔', value: 'next' }, { label: '現在', value: 'now' }] }],
};

function setup(answers) {
  const dataDir = tempDir('flaude-installedsend-');
  fs.writeFileSync(path.join(dataDir, 'installed.json'), JSON.stringify({ things: [POSTER, { name: 'Docs', open: 'https://example.com/' }] }));
  const calls = [];
  const lit = [];
  const outbound = { request: async (req, values) => { calls.push({ req, values }); return answers(req, values); } };
  const send = createInstalledSend({ dataDir, list: createInstalledList(dataDir), outbound, light: (name) => lit.push(name), now: () => new Date('2026-12-14T08:00:00Z') });
  const call = async (pathname, body) => {
    const res = {};
    const handled = send.post((status, json) => { res.status = status; res.json = json; }, pathname, body);
    if (handled === false) return null;
    await handled;
    return res;
  };
  return { dataDir, calls, lit, call };
}

test('installedsend: the choices are the fixed ones and those the thing offers, by its own mapping', () => {
  assert.deepEqual(choicesOf({ accounts: [{ name: 'shop-main', id: 'a1' }, { name: 'x' }, 'junk'] }, POSTER.options[0].from), [{ label: 'shop-main', value: 'a1' }]);
  assert.deepEqual(choicesOf({ nothing: true }, POSTER.options[0].from), []);
});

test('installedsend: options are fetched on a key press; the page learns labels and values only', async () => {
  const t = setup((req) => ({ ok: true, status: 200, json: { accounts: [{ name: 'shop-main', id: 'a1' }] } }));
  assert.equal((await t.call('/api/installed/options', { name: 'Poster' })).status, 403);
  const got = await t.call('/api/installed/options', { name: 'Poster', typed: true });
  assert.equal(got.status, 200);
  assert.deepEqual(got.json.options.map((one) => [one.key, one.choices.map((c) => c.value)]), [['account', ['a1']], ['when', ['next', 'now']]]);
  assert.equal(t.calls[0].req.url, 'http://127.0.0.1:4496/accounts');
  assert.equal((await t.call('/api/installed/options', { name: 'Docs', typed: true })).status, 400, 'a thing that takes no text has nothing to choose');
});

test('installedsend: only a key press sends, to a thing that takes text, with a fixed choice it offered', async () => {
  const t = setup(() => ({ ok: true, status: 200, json: { id: 'post-3', slot: 'tomorrow 09:00' } }));
  const body = { name: 'Poster', text: 'the copy', options: { account: 'a1', when: 'next' } };
  assert.equal((await t.call('/api/installed/send', body)).status, 403);
  assert.equal(t.calls.length, 0);
  assert.equal((await t.call('/api/installed/send', { ...body, name: 'Docs', typed: true })).status, 400);
  assert.equal((await t.call('/api/installed/send', { ...body, options: { account: 'a1', when: 'later' }, typed: true })).status, 400, 'not one of the fixed choices');
  assert.equal((await t.call('/api/installed/send', { ...body, text: '  ', typed: true })).status, 400);
  const sent = await t.call('/api/installed/send', { ...body, typed: true });
  assert.equal(sent.status, 200);
  assert.deepEqual(sent.json, { ok: true, said: '已送去 Poster · tomorrow 09:00' });
  assert.deepEqual(t.calls[0].values, { text: 'the copy', options: { account: 'a1', when: 'next' } });
  assert.equal(t.calls[0].req.url, 'http://127.0.0.1:4496/in');
  assert.deepEqual(t.lit, ['Poster']);
  const log = fs.readFileSync(path.join(t.dataDir, 'installed-sends.log'), 'utf8');
  assert.match(log, /^2026-12-14T08:00:00.000Z send Poster ok 200\n$/);
  assert.doesNotMatch(log, /the copy/);
});

test('installedsend: a refusal is shown in plain words and recorded without them', async () => {
  const t = setup(() => ({ ok: false, error: '對方回了 422：account the copy is paused' }));
  const sent = await t.call('/api/installed/send', { name: 'Poster', text: 'the copy', options: { account: 'a2', when: 'now' }, typed: true });
  assert.equal(sent.status, 502);
  assert.match(sent.json.error, /^沒送到 Poster：對方回了 422/);
  const log = fs.readFileSync(path.join(t.dataDir, 'installed-sends.log'), 'utf8');
  assert.match(log, /send Poster failed\n$/);
  assert.doesNotMatch(log, /copy|422/);
  assert.deepEqual(t.lit, []);
});
