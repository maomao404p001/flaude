const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createInstalledRoutes, statusText } = require('../lib/installedroutes');
const { tempDir } = require('./fixtures/tmp');

function setup(things, answers = {}) {
  const dataDir = tempDir('flaude-installedroutes-');
  fs.writeFileSync(path.join(dataDir, 'installed.json'), JSON.stringify({ things }));
  const calls = [];
  const events = [];
  let open = true;
  let clock = 1000000;
  const outbound = { request: async (req, values) => { calls.push({ req, values }); return answers[req.url] || { ok: false, error: '連不上' }; } };
  const routes = createInstalledRoutes({ dataDir, emit: (type, data) => events.push({ type, data }), pagesOpen: () => open, outbound, now: () => clock });
  const reply = () => { const res = { status: 0, json: null }; return res; };
  const call = async (method, pathname, body) => {
    const res = reply();
    const send = (status, json) => { res.status = status; res.json = json; };
    const handled = method === 'GET' ? await routes.get(send, pathname) : await routes.post(send, pathname, body);
    return handled === false ? null : res;
  };
  return { dataDir, calls, events, routes, call, setOpen: (value) => { open = value; }, tick: (ms) => { clock += ms; } };
}

const STATUSED = { name: 'Queue', mark: 'Q', status: { url: 'http://127.0.0.1:4496/status', path: 'queued', say: '{value} 排隊中' } };

test('installedroutes: the status word is the mapped value, and nothing at all when there is none', () => {
  assert.equal(statusText({ queued: 3 }, { path: 'queued', say: '{value} 排隊中' }), '3 排隊中');
  assert.equal(statusText({ queued: 0 }, { path: 'queued', say: '{value} 排隊中' }), '');
  assert.equal(statusText({ queued: [] }, { path: 'queued', say: '{value}' }), '');
  assert.equal(statusText({ queued: [1, 2] }, { path: 'queued', say: '{value} 篇' }), '2 篇');
  assert.equal(statusText({}, { path: 'queued', say: '{value}' }), '');
  assert.equal(statusText({ say: 'x'.repeat(100) }, { path: 'say', say: '{value}' }).length, 40);
});

test('installedroutes: the page gets the list without addresses; adding and removing need a key press', async () => {
  const t = setup([{ name: 'Poster', send: { url: 'http://127.0.0.1:4496/in', headers: { A: '{secret:K}' }, body: '{text}' } }]);
  const got = await t.call('GET', '/api/installed');
  assert.equal(got.status, 200);
  assert.deepEqual(got.json.things.map((one) => [one.name, one.sends]), [['Poster', true]]);
  assert.doesNotMatch(JSON.stringify(got.json), /4496|secret/);
  assert.equal((await t.call('POST', '/api/installed/add', { name: 'Docs', url: 'https://example.com/' })).status, 403);
  const added = await t.call('POST', '/api/installed/add', { name: 'Docs', url: 'https://example.com/', typed: true });
  assert.equal(added.status, 200);
  assert.deepEqual(added.json.things.map((one) => one.name), ['Poster', 'Docs']);
  assert.equal(t.events.at(-1).type, 'installed', 'every page hears of the change');
  assert.equal((await t.call('POST', '/api/installed/add', { name: 'Bad', url: 'javascript:1', typed: true })).status, 400);
  assert.equal((await t.call('POST', '/api/installed/remove', { name: 'Docs' })).status, 403);
  assert.equal((await t.call('POST', '/api/installed/remove', { name: 'Docs', typed: true })).status, 200);
  assert.equal(await t.call('POST', '/api/other', {}), null, 'other routes are not this one\'s');
});

test('installedroutes: status is asked only while a page is open, at most once a minute', async () => {
  const t = setup([STATUSED], { 'http://127.0.0.1:4496/status': { ok: true, status: 200, json: { queued: 3 } } });
  t.setOpen(false);
  await t.routes.poll();
  assert.equal(t.calls.length, 0);
  t.setOpen(true);
  await t.routes.poll();
  assert.equal(t.calls.length, 1);
  assert.equal(t.calls[0].req.method, 'GET');
  assert.deepEqual(t.routes.view().status, { Queue: '3 排隊中' });
  assert.equal(t.events.filter((one) => one.type === 'installed').length, 1);
  t.tick(30000);
  await t.routes.poll();
  assert.equal(t.calls.length, 1, 'not again within the minute');
  t.tick(31000);
  await t.routes.poll();
  assert.equal(t.calls.length, 2);
  assert.equal(t.events.filter((one) => one.type === 'installed').length, 1, 'the same word is not said again');
});

test('installedroutes: a status that cannot be read stays quiet on the bar and is explained in the sheet', async () => {
  const t = setup([STATUSED]);
  await t.routes.poll();
  const view = t.routes.view();
  assert.deepEqual(view.status, {});
  assert.match(view.trouble.Queue, /連不上/);
});

test('installedroutes: a thing just sent to is lit for a moment, and its status is asked again at once', async () => {
  const t = setup([STATUSED], { 'http://127.0.0.1:4496/status': { ok: true, status: 200, json: { queued: 3 } } });
  await t.routes.poll();
  assert.equal(t.calls.length, 1);
  t.routes.light('Queue');
  assert.equal(t.routes.view().lit.Queue, 1000000);
  assert.equal(t.events.at(-1).type, 'installed');
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(t.calls.length, 2, 'not a minute later: the count it shows has just changed');
});
