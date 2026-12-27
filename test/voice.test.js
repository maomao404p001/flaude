/** A recording from the phone turned into words by Superwhisper (lib/voice.js), and the phone's side of it. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { createVoice, checkSound, SAID } = require('../lib/voice');
const { clock, joined, whyNot } = require('../public/phonevoice.js');

const SOUND = { type: 'audio/mp4;codecs=mp4a.40.2', data: Buffer.from('sound').toString('base64') };

/** A stand-in for the superwhisper command: each status it gives in turn. */
function fake(statuses, starts = [{ ok: true, session_id: 7 }]) {
  const seen = { files: [], there: [] };
  let clockMs = 0;
  const run = async (file, args, input) => {
    if (file === 'uconv') return input.replace('语', '語');
    if (args[0] === 'transcribe') { seen.files.push(args[1]); seen.there.push(fs.readFileSync(args[1], 'utf8')); return JSON.stringify(starts.length > 1 ? starts.shift() : starts[0]); }
    return JSON.stringify(statuses.length > 1 ? statuses.shift() : statuses[0]);
  };
  return { seen, voice: createVoice({ run, now: () => clockMs, wait: async (ms) => { clockMs += ms; } }) };
}

test('the words of its own recording, never of the one before; made traditional; the sound is deleted', async () => {
  const { seen, voice } = fake([{ last: { session_id: 6, text: '別人的' } }, { last: { session_id: 7, text: '语音' } }]);
  assert.deepEqual(await voice.words(SOUND), { ok: true, text: '語音' });
  assert.match(seen.files[0], /said\.m4a$/);
  assert.equal(seen.there[0], 'sound');
  assert.equal(fs.existsSync(seen.files[0]), false);
});

test('waits for one that is busy; nothing heard, no answer and no Superwhisper are each said in words', async () => {
  const busy = fake([{ last: { session_id: 7, text: 'hi' } }], [{ error: 'Not ready: transcribing' }, { ok: true, session_id: 7 }]);
  assert.equal((await busy.voice.words(SOUND)).text, 'hi');
  assert.equal((await fake([{ last: { session_id: 7, text: '', warning: 'No speech detected' } }]).voice.words(SOUND)).error, SAID.quiet);
  assert.equal((await fake([{ last: { session_id: 6, text: 'x' } }]).voice.words(SOUND)).error, SAID.slow);
  const none = createVoice({ run: async () => { throw Object.assign(new Error('spawn'), { code: 'ENOENT' }); }, wait: async () => undefined });
  assert.equal((await none.words(SOUND)).error, SAID.none);
});

test('only a sound is taken', () => {
  assert.equal(checkSound(SOUND).ok, true);
  [{}, { type: 'text/html', data: 'YQ==' }, { type: 'audio/mp4', data: '../x' }, { type: 'audio/mp4', data: '' }].forEach((bad) => assert.equal(checkSound(bad).ok, false));
});

test('the phone: the time, the words after what was typed, and why the microphone did not open', () => {
  assert.equal(clock(67000), '1:07');
  assert.equal(joined('先看', '這個'), '先看這個');
  assert.equal(joined('run ', 'the tests'), 'run the tests');
  assert.equal(joined('', '好'), '好');
  assert.match(whyNot({ name: 'NotAllowedError' }), /設定/);
});
