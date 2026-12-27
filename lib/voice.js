/**
 * What was said into the phone, in words: the recording is handed to Superwhisper on this computer (its own mode
 * and language: Cloud sends the sound to Superwhisper, Offline keeps it here), and is deleted once it has been read.
 * `superwhisper transcribe` only starts it; the words are read afterwards, known by their session.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');

const EXT = { 'audio/mp4': 'm4a', 'audio/webm': 'webm', 'audio/ogg': 'ogg', 'audio/wav': 'wav', 'audio/mpeg': 'mp3' };
const MAX_SOUND = 15 * 1024 * 1024;
const LOOK_MS = 250;
const WAIT_MS = 90 * 1000;
const BUSY_MS = 15 * 1000;
const SAID = {
  none: '這台電腦沒有裝 Superwhisper，還不能把聲音轉成字',
  quiet: '沒聽到聲音，再說一次',
  slow: '轉成文字太久沒有回應，再試一次',
  busy: '電腦上的 Superwhisper 正在忙，等一下再試',
  bad: '錄音的格式不對',
};
const KANA = /[぀-ヿ]/;

const runCommand = (file, args, input = '') => new Promise((resolve, reject) => {
  const child = execFile(file, args, { timeout: 30000, maxBuffer: 8 * 1024 * 1024 }, (err, stdout) => {
    // It says why on its way out as JSON; only a program that is not there is an error here.
    if (err && err.code === 'ENOENT') reject(err); else resolve(String(stdout || ''));
  });
  child.stdin.on('error', () => undefined);
  child.stdin.end(input);
});

const jsonOf = (text) => { try { return JSON.parse(text) || {}; } catch { return {}; } };

/** @returns {{ok:true, value:{bytes:Buffer, ext:string}}|{ok:false, error:string}} */
function checkSound(body) {
  const ext = EXT[String(body.type || '').split(';')[0].trim()];
  if (!ext || typeof body.data !== 'string' || !body.data || !/^[A-Za-z0-9+/]+={0,2}$/.test(body.data)) return { ok: false, error: SAID.bad };
  const bytes = Buffer.from(body.data, 'base64');
  return bytes.length > MAX_SOUND ? { ok: false, error: '錄音太長，分兩次說' } : { ok: true, value: { bytes, ext } };
}

/** @param {{run?:Function, wait?:(ms:number)=>Promise<void>, now?:()=>number}} [deps] replaced in tests */
function createVoice({ run = runCommand, wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)), now = Date.now } = {}) {
  // One at a time: Superwhisper takes one, and it is the person's dictation at the desk as well.
  let last = Promise.resolve();

  async function start(file) {
    const until = now() + BUSY_MS;
    for (;;) {
      const told = jsonOf(await run('superwhisper', ['transcribe', file]));
      if (told.ok) return told.session_id;
      if (!/^Not ready/.test(String(told.error || '')) || now() > until) throw new Error(SAID.busy);
      await wait(LOOK_MS);
    }
  }

  async function wordsOf(session) {
    const until = now() + WAIT_MS;
    while (now() < until) {
      await wait(LOOK_MS);
      const told = jsonOf(await run('superwhisper', ['status']));
      const done = told.last || {};
      if (done.session_id === session) {
        const text = String(done.text || '').trim();
        if (text) return text;
        throw new Error(done.error ? `沒有轉成文字：${String(done.error).slice(0, 120)}` : SAID.quiet);
      }
    }
    throw new Error(SAID.slow);
  }

  /** It writes Chinese in simplified characters; ICU's own tool, when it is there, makes them traditional. */
  async function traditional(text) {
    if (!/\p{Script=Han}/u.test(text) || KANA.test(text)) return text;
    const made = await run('uconv', ['-f', 'utf-8', '-t', 'utf-8', '-x', 'Hans-Hant'], text).catch(() => '');
    return made.trim() || text;
  }

  async function hear({ bytes, ext }) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flaude-voice-'));
    const file = path.join(dir, `said.${ext}`);
    try {
      fs.writeFileSync(file, bytes, { mode: 0o600 });
      return { ok: true, text: await traditional(await wordsOf(await start(file))) };
    } catch (err) {
      return { ok: false, error: err.code === 'ENOENT' ? SAID.none : err.message };
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  }

  /** @param {{type:string, data:string}} body @returns {Promise<{ok:true, text:string}|{ok:false, error:string}>} */
  function words(body) {
    const checked = checkSound(body);
    if (!checked.ok) return Promise.resolve(checked);
    const mine = last.then(() => hear(checked.value));
    last = mine;
    return mine;
  }

  return { words };
}

module.exports = { createVoice, checkSound, SAID };
