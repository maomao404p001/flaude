/** Every element a page's own scripts ask for by name is in that page, or made by one of its scripts (some name theirs by class). */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const PUBLIC = path.join(__dirname, '..', 'public');
const read = (name) => fs.readFileSync(path.join(PUBLIC, name), 'utf8');

function missingIn(page) {
  const html = read(page);
  const scripts = [...html.matchAll(/<script src="\/([a-z0-9]+\.js)"/g)].map((one) => read(one[1]));
  const made = [html].concat(scripts).flatMap((text) => [...text.matchAll(/\bid="([a-z0-9-]+)"/g), ...text.matchAll(/\.id = '([a-z0-9-]+)'/g)].map((one) => one[1])
    .concat([...text.matchAll(/class="([a-z0-9 -]+)"/g)].flatMap((one) => one[1].split(' '))));
  const asked = scripts.flatMap((text) => [...text.matchAll(/(?:[^\w.]\$|getElementById)\('([a-z0-9-]+)'\)\./g)].map((one) => one[1]));
  return [...new Set(asked)].filter((id) => !made.includes(id));
}

test('the desk and the phone have every element their scripts use', () => {
  assert.deepEqual(missingIn('index.html'), []);
  assert.deepEqual(missingIn('phone.html'), []);
});
