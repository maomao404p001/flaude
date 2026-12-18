const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createInstalledList, checkThing, tidyList, publicOf } = require('../lib/installed');
const { tempDir } = require('./fixtures/tmp');

const scratch = () => tempDir('flaude-installed-');

const POSTER = {
  name: 'Poster', mark: 'P',
  send: { url: 'http://127.0.0.1:4496/in', headers: { Authorization: 'Bearer {secret:POSTER_KEY}' }, body: { text: '{text}', account: '{option:account}' }, answer: 'id' },
  options: [{ key: 'account', label: '帳號', from: { url: 'http://127.0.0.1:4496/accounts', list: 'accounts', label: 'name', value: 'id' } },
    { key: 'when', choices: [{ label: '下一個空檔', value: 'next' }, { label: '現在', value: 'now' }] }],
  status: { url: 'http://127.0.0.1:4496/status', path: 'queued', say: '{value} 排隊中' },
};

test('installed: a list that is not there is empty, and Flaude ships none', () => {
  const list = createInstalledList(scratch());
  assert.deepEqual(list.read(), { things: [], problems: [] });
  assert.equal(fs.existsSync(path.join(__dirname, '..', 'installed.json')), false);
});

test('installed: an entry is checked: web addresses only, a mark of one or two characters or a path, no pictures', () => {
  assert.equal(checkThing({ name: 'Notes', open: 'https://example.com/' }).value.mark, 'N');
  assert.equal(checkThing({ name: 'Notes', open: 'javascript:alert(1)' }).ok, false);
  assert.equal(checkThing({ name: 'Notes', open: 'file:///C:/x' }).ok, false);
  assert.equal(checkThing({ name: 'Notes', mark: '筆記', open: 'https://example.com/' }).value.mark, '筆記');
  assert.equal(checkThing({ name: 'Notes', mark: 'abc', open: 'https://example.com/' }).ok, false);
  assert.equal(checkThing({ name: 'Notes', mark: '\u{1F600}', open: 'https://example.com/' }).ok, false);
  assert.deepEqual(checkThing({ name: 'Notes', mark: { path: 'M0 0L10 10Z' }, open: 'https://example.com/' }).value.mark, { path: 'M0 0L10 10Z' });
  assert.equal(checkThing({ name: 'Notes', mark: { path: '<script>' }, open: 'https://example.com/' }).ok, false);
  assert.equal(checkThing({ name: 'Nothing' }).ok, false, 'an entry has to do something');
  const poster = checkThing(POSTER);
  assert.equal(poster.ok, true, poster.error);
  assert.equal(poster.value.send.method, 'POST');
  assert.equal(poster.value.options[0].from.list, 'accounts');
  assert.equal(checkThing({ ...POSTER, send: { ...POSTER.send, method: 'DELETE' } }).ok, false);
  assert.equal(checkThing({ ...POSTER, send: { ...POSTER.send, headers: { 'Bad Header': 'x' } } }).ok, false);
});

test('installed: a bad entry is left out with the reason, the others stay', () => {
  const { things, problems } = tidyList({ things: [{ name: 'A', open: 'https://example.com/' }, { name: 'B', open: 'ftp://x' }, { name: 'a', open: 'https://example.org/' }] });
  assert.deepEqual(things.map((one) => one.name), ['A']);
  assert.equal(problems.length, 2);
  assert.match(problems[0], /第 2 項/);
  assert.match(problems[1], /重複/);
});

test('installed: the page is told names, marks and choices, never where text goes or with which headers', () => {
  const told = JSON.stringify(publicOf(tidyList({ things: [POSTER] }).things));
  assert.doesNotMatch(told, /4496|secret|Authorization|Bearer/);
  assert.deepEqual(JSON.parse(told)[0].options.map((one) => [one.key, one.fetched]), [['account', true], ['when', false]]);
});

test('installed: the sheet adds and removes window entries, and leaves hand-written ones exactly as they were', () => {
  const dir = scratch();
  const file = path.join(dir, 'installed.json');
  fs.writeFileSync(file, JSON.stringify({ things: [POSTER, { name: 'Broken', open: 'nope' }], note: 'mine' }));
  const list = createInstalledList(dir);
  assert.deepEqual(list.addWindow('Docs', 'https://example.com/docs'), { ok: true });
  assert.equal(list.addWindow('docs', 'https://example.com/').ok, false, 'names are unique, whatever their case');
  assert.equal(list.addWindow('Bad', 'javascript:1').ok, false);
  const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.deepEqual(saved.things[0], POSTER);
  assert.deepEqual(saved.things[1], { name: 'Broken', open: 'nope' });
  assert.equal(saved.note, 'mine');
  assert.deepEqual(list.read().things.map((one) => one.name), ['Poster', 'Docs']);
  assert.deepEqual(list.remove('DOCS'), { ok: true });
  assert.equal(list.remove('Docs').ok, false);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).things.map((one) => one.name), ['Poster', 'Broken']);
});

test('installed: a file that is not JSON is reported and never written over', () => {
  const dir = scratch();
  fs.writeFileSync(path.join(dir, 'installed.json'), '{ things: [');
  const list = createInstalledList(dir);
  assert.match(list.read().problems[0], /讀不懂/);
  assert.equal(list.addWindow('Docs', 'https://example.com/').ok, false);
  assert.equal(fs.readFileSync(path.join(dir, 'installed.json'), 'utf8'), '{ things: [');
});
