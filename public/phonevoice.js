/**
 * Saying it instead of typing it: 🎤 in the empty line records, ✓ sends the sound to the computer (lib/voice.js) and
 * the words come back into the line, to be looked over before they are sent. A home-screen app on an iPhone has no
 * dependable speech recognition of its own, but it can record. The words go to the conversation they were said in,
 * even when another is open by then; a recording that could not be turned into words is kept to be tried again.
 */
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.FlaudePhoneVoice = api;
})(typeof self !== 'undefined' ? self : this, function (root) {
  const TYPES = ['audio/mp4', 'audio/webm', 'audio/ogg'];
  const MAX_MS = 5 * 60 * 1000;
  const BITS = 48000;
  // Shorter than this is a slip of the finger.
  const MIN_MS = 400;

  const clock = (ms) => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`;
  /** What was typed already, then what was said: a space only between two words of letters. */
  function joined(before, said) {
    const kept = String(before || '').replace(/[ \t]+$/, '');
    return kept + (/[A-Za-z0-9.,!?]$/.test(kept) && /^[A-Za-z0-9]/.test(said) ? ' ' : '') + said;
  }
  function whyNot(err) {
    if (err && (err.name === 'NotAllowedError' || err.name === 'SecurityError')) return '手機沒有讓 Flaude 用麥克風。到手機的設定打開麥克風，再試一次';
    if (err && err.name === 'NotFoundError') return '這支手機找不到麥克風';
    return '麥克風打不開，再試一次';
  }

  const base64Of = (blob) => new Promise((resolve, reject) => {
    const reader = new root.FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
    reader.onerror = () => reject(new Error('讀不到錄音'));
    reader.readAsDataURL(blob);
  });

  /** @param {{post:Function, onNotice:(text:string)=>void, conv:()=>string, onText:(conv:string, text:string)=>void}} deps */
  function create(doc, { post, onNotice, conv, onText }) {
    const $ = (id) => doc.getElementById(id);
    // state: '' | 'asking' | 'on' | 'reading' | 'failed'
    let state = '';
    let now = null;
    let kept = null;
    let ticking = 0;

    function draw(words = '') {
      $('voice-bar').hidden = !state;
      $('composer').classList.toggle('voicing', Boolean(state));
      $('voice-bar').dataset.state = state;
      $('voice-say').textContent = words || { asking: '打開麥克風…', on: clock(now ? Date.now() - now.at : 0), reading: '轉成文字…' }[state] || '';
      $('voice-ok').hidden = state !== 'on' && state !== 'failed';
      $('voice-ok').textContent = state === 'failed' ? '再試' : '完成';
      $('voice-no').textContent = state === 'failed' ? '丟掉' : '取消';
    }
    function to(next, words) { state = next; draw(words); }
    function letGo() {
      clearInterval(ticking);
      if (now) now.stream.getTracks().forEach((track) => track.stop());
      now = null;
    }

    async function start() {
      if (state) return;
      if (!root.navigator.mediaDevices || !root.MediaRecorder) { onNotice('這個瀏覽器不能錄音，可以用鍵盤上的麥克風'); return; }
      const where = conv();
      to('asking');
      let stream;
      try { stream = await root.navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }); } catch (err) { to(''); onNotice(whyNot(err)); return; }
      // Called off while the phone was asking about the microphone.
      if (state !== 'asking') { stream.getTracks().forEach((track) => track.stop()); return; }
      try {
        const type = TYPES.find((one) => root.MediaRecorder.isTypeSupported(one));
        const recorder = new root.MediaRecorder(stream, { ...(type ? { mimeType: type } : {}), audioBitsPerSecond: BITS });
        const mine = { stream, recorder, parts: [], at: Date.now(), conv: where, drop: false };
        now = mine;
        recorder.addEventListener('dataavailable', (event) => { if (event.data.size) mine.parts.push(event.data); });
        // Also when the phone ends it by itself (a call comes in): what was said until then is not lost.
        recorder.addEventListener('stop', () => ended(mine));
        recorder.start(1000);
      } catch (err) { stream.getTracks().forEach((track) => track.stop()); now = null; to(''); onNotice(whyNot(err)); return; }
      to('on');
      ticking = setInterval(() => { draw(); if (now && Date.now() - now.at > MAX_MS) finish(); }, 250);
    }

    function finish() { if (now && now.recorder.state !== 'inactive') now.recorder.stop(); }

    function ended(mine) {
      const long = Date.now() - mine.at;
      if (now === mine) letGo();
      if (mine.drop) return;
      if (long < MIN_MS || !mine.parts.length) { to(''); onNotice('太短了，再說一次'); return; }
      kept = { conv: mine.conv, blob: new root.Blob(mine.parts, { type: mine.recorder.mimeType || mine.parts[0].type }) };
      read();
    }

    async function read() {
      const mine = kept;
      to('reading');
      try {
        const got = await post('/api/voice', { type: mine.blob.type, data: await base64Of(mine.blob) });
        if (kept !== mine) return;
        kept = null;
        to('');
        onText(mine.conv, got.text);
      } catch (err) { if (kept === mine) to('failed', err.message); }
    }

    function cancel() {
      if (now) { now.drop = true; const { recorder } = now; letGo(); if (recorder.state !== 'inactive') recorder.stop(); }
      kept = null;
      to('');
    }

    $('mic').addEventListener('click', start);
    $('voice-ok').addEventListener('click', () => (state === 'failed' ? read() : finish()));
    $('voice-no').addEventListener('click', cancel);

    /** Another conversation is opened: what was being said is finished, and goes to where it was said. */
    return { start, cancel, leave: () => { if (state === 'on') finish(); else if (state === 'asking') cancel(); } };
  }

  return { create, clock, joined, whyNot };
});
