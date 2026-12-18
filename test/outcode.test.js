/**
 * What a tool printed, drawn: terminal colours as classes, JSON set out, every letter escaped, and plain words in
 * brackets left alone (public/ansi.js, public/outjson.js, public/toolout.js).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { readOutput, tailOf, htmlOf } = require('../public/toolout.js');

const ESC = '\x1b';
const html = (raw) => htmlOf(readOutput(raw).pieces);
/** The words as they stand on the page, without colours. */
const shown = (raw) => readOutput(raw).pieces.map((piece) => piece.text).join('');

test('json between other words is set out, and the words stay where they were', () => {
  assert.equal(shown('HTTP 200 {"ok":true,"user":{"id":7,"tags":["a","b"]}} in 12 ms\ndone'),
    'HTTP 200 {\n  "ok": true,\n  "user": {\n    "id": 7,\n    "tags": ["a", "b"]\n  }\n} in 12 ms\ndone');
  const out = html('got {"name":"tea","n":-1.50e3,"x":null}');
  assert.match(out, /^got <span class="j-p">\{<\/span>/);
  assert.match(out, /<span class="j-key">&quot;name&quot;<\/span><span class="j-p">:<\/span> <span class="j-str">&quot;tea&quot;<\/span>/);
  assert.match(out, /<span class="j-num">-1\.50e3<\/span>/);
  assert.match(out, /<span class="j-num">null<\/span>/);
});

test('json on each line, empty ones, big numbers and doubled keys: letter for letter', () => {
  assert.equal(shown('{"a":1}\n{"a":12345678901234567890,"a":[],"b":{}}'), '{\n  "a": 1\n}\n{\n  "a": 12345678901234567890,\n  "a": [],\n  "b": {}\n}');
  assert.equal(shown('["a","b"]'), '["a", "b"]');
  assert.equal(shown('{"s":"a \\"q\\" } ] \\u00e9"}'), '{\n  "s": "a \\"q\\" } ] \\u00e9"\n}');
});

test('json cut off is set out to where it stops, with nothing added', () => {
  assert.equal(shown('{"a":1,"b":{"c":"hel…'), '{\n  "a": 1,\n  "b": {\n    "c": "hel…');
  assert.equal(shown('{"a":[{"b":tr'), '{\n  "a": [\n    {\n      "b": tr');
  assert.equal(shown('{"a":1,'), '{\n  "a": 1,');
  const whole = JSON.stringify({ rows: [{ id: 1, name: '茶 "x" \\', ok: true, v: -1.5e3, none: null }, { id: 2, list: [1, 2, [3]] }] });
  for (let n = 1; n <= whole.length; n += 1) {
    const part = whole.slice(0, n);
    assert.equal(shown(part).replace(/\s/g, ''), part.replace(/\s/g, ''), `cut at ${n}`);
  }
  // Cut off by head -c, with other words on the next line.
  const long = `{"a":"${'x'.repeat(90)}","b":"unfin`;
  assert.equal(shown(`${long}\nexit 0`), `{\n  "a": "${'x'.repeat(90)}",\n  "b": "unfin\nexit 0`);
});

test('json already on lines of its own keeps them; a piece of a file keeps its indent', () => {
  const tidy = '    "scripts": {\n        "test": "node t.js"\n    },';
  assert.equal(shown(tidy), tidy);
  assert.match(html(tidy), /j-key">&quot;test&quot;/);
});

test('words in brackets are words', () => {
  ['[1] see note [2026]', '[INFO] start [12:30]', 'took [45ms] and [5m0s]', 'rate(x[5m]) [30m, 60m] [5m:1m]', 'opus[1m]', 'a[0] = {b: 1}', 'wait [5m then go',
    "const green = '\\x1b[32m';", "const red = '[31m';", '[1, 2] of [3, 4]', '[2K]', 'if (x) { return [1]; }', '{"a" 1}', '[ ] todo [x] done', '/\\[32m/'].forEach((line) => {
    assert.equal(html(line), htmlOf([{ cls: '', text: line }]), line);
  });
  assert.equal(shown('[32m✓[39m a [45ms] [5m]'), '✓ a [45ms] [5m]', 'beside real codes too');
});

test('colour codes become classes, with their ESC or without it', () => {
  [ESC, ''].forEach((e) => {
    assert.equal(html(`${e}[32m✓${e}[39m ok`), '<span class="a-green">✓</span> ok');
    assert.equal(html(`${e}[1;31mFAIL${e}[0m x`), '<span class="a-red a-bold">FAIL</span> x');
    assert.equal(html(`${e}[01;31m${e}[Kfoo${e}[m${e}[K bar`), '<span class="a-red a-bold">foo</span> bar', 'grep --color');
    assert.equal(html(`${e}[33m-1${e}[39m`), '<span class="a-yellow">-1</span>');
    assert.equal(html(`${e}[38;5;196mred${e}[0m ${e}[48;2;0;160;0mon${e}[0m`), '<span class="a-red">red</span> <span class="a-on-green">on</span>');
  });
  assert.equal(html('[32mcut before its end'), '<span class="a-green">cut before its end</span>');
  assert.equal(html(`${ESC}[7m${ESC}[31m FAIL ${ESC}[27m${ESC}[39m a.js`), '<span class="a-red a-on-red"> FAIL </span> a.js');
});

test('other control codes are dropped, the words of a link kept, a code cut off too', () => {
  assert.equal(shown(`${ESC}[2K${ESC}[1G${ESC}[?25lhi${ESC}[?25h`), 'hi');
  assert.equal(shown('[2K[1Ghi[?25h'), 'hi');
  assert.equal(shown(`${ESC}]8;;https://x.y${ESC}\\link${ESC}]8;;${ESC}\\ ${ESC}]0;title\x07end\x08\x00`), 'link end');
  assert.equal(shown(`a ${ESC}[3…`), 'a …');
  assert.equal(shown('10%\r20%\r\ndone'), '10%\n20%\ndone');
});

test('json a program coloured itself is still read as json', () => {
  assert.equal(shown(`${ESC}[1;39m{${ESC}[0m${ESC}[34;1m"a"${ESC}[0m:${ESC}[32m"b"${ESC}[0m}`), '{\n  "a": "b"\n}');
});

test('nothing printed reaches the page as html', () => {
  const nasty = '<img src=x onerror="a()"> & \'`';
  [nasty, `${ESC}[31m${nasty}${ESC}[0m`, JSON.stringify({ [nasty]: nasty }), `{"a":"${nasty.replace(/"/g, '\\"')}`, `${ESC}]8;;"><b>${ESC}\\x`].forEach((raw) => {
    assert.doesNotMatch(html(raw).replace(/<span class="[a-z -]+">|<\/span>/g, ''), /[<>"']/, raw);
  });
  assert.match(html(nasty).replace(/<span class="[a-z -]+">|<\/span>/g, ''), /^&lt;img src=x onerror=&quot;a\(\)&quot;&gt; &amp; &#39;`$/);
});

test('the end of long output keeps its colours and says how many lines were left out', () => {
  const { pieces } = readOutput(`one\ntwo\n${ESC}[31mthree\nfour${ESC}[0m`);
  const end = tailOf(pieces, 2, 100);
  assert.deepEqual([htmlOf(end.pieces), end.lines, end.cut], ['<span class="a-red">three\nfour</span>', 2, true]);
  assert.equal(htmlOf(tailOf(pieces, 2, 6).pieces), '<span class="a-red">e\nfour</span>');
  assert.equal(tailOf(pieces, 9, 100).cut, false);
});

test('a page of brackets does not hold the page', () => {
  const began = Date.now();
  ['[', '{"a":', '[1', '[32m', '{"a":1,\n'].forEach((bit) => readOutput(bit.repeat(Math.floor(20000 / bit.length))));
  assert.ok(Date.now() - began < 1000);
});
