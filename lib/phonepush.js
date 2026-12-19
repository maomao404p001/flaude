/**
 * When to knock on the paired phones that asked for it (lib/webpush.js), and what they are told when they ask
 * back. A knock goes out when a conversation starts waiting for an answer, and when one finishes working; the
 * first sight of a conversation (a restart, a page reload) knocks on nothing. The words stay on this computer
 * until a paired phone asks for them with its cookie (GET /api/push/latest).
 */
const { endpointProblem, publicKeyText, knock: realKnock } = require('./webpush');

// The same conversation knocks at most this often for the same reason: a question answered and asked again
// within seconds is one knock.
const AGAIN_MS = 20 * 1000;
const NOTES_KEPT = 20;
// The phone port's own routes of this file, for the route table (test/remote.test.js).
const PUSH_ROUTES = { GET: ['/api/push/key', '/api/push/latest'], POST: ['/api/push/on', '/api/push/off'] };

/**
 * @param {object} deps
 * @param {ReturnType<import('./devices').createDevices>} deps.devices
 * @param {()=>{privateKey:object, publicKey:object}} deps.keys made the first time a phone asks
 * @param {string} deps.subject who the push services may write to about this sender: the tunnel's https origin
 * @param {Function} [deps.knock] lib/webpush.js's, replaced in tests (they never reach a push service)
 */
function createPhonePush({ devices, keys, subject, knock = realKnock, now = Date.now }) {
  let seen = {};
  let last = {};
  let notes = [];
  let sending = Promise.resolve();

  const why = (was, summary) => {
    if (!was) return '';
    if (summary.asking > 0 && !(was.asking > 0)) return '在等你回答';
    if (was.busy && summary.mode === 'idle' && !(summary.asking > 0)) return '做完了';
    return '';
  };

  function knockAll(note) {
    const targets = devices.pushes();
    if (!targets.length) return;
    sending = sending.then(() => Promise.all(targets.map(async (one) => {
      const done = await knock({ keys: keys(), endpoint: one.endpoint, subject, now });
      if (done.gone) devices.setPush(one.id, null);
    }))).catch(() => undefined);
  }

  /** Every event of the desk passes by (app.js emit); only a conversation's summary matters here. */
  function onEvent(type, summary) {
    // 'outside': a session in a terminal or a Claude app, told by lib/workspace.js when it starts or stops working.
    if ((type !== 'conv' && type !== 'outside') || !summary || typeof summary.id !== 'string') return;
    const reason = why(seen[summary.id], summary);
    seen = { ...seen, [summary.id]: { asking: Number(summary.asking) || 0, busy: Boolean(summary.mode) && summary.mode !== 'idle' } };
    if (!reason) return;
    const key = `${summary.id} ${reason}`;
    const at = now();
    if (last[key] && at - last[key] < AGAIN_MS) return;
    last = { ...last, [key]: at };
    // The name, then how the answer reads: a long press on the notice shows it all without opening Flaude.
    const name = String(summary.name || '').slice(0, 120);
    const gist = String(summary.gist || summary.reply || '');
    // A Claude App conversation is answered there: its notice opens the app at it. Only a claude.ai link.
    const app = /^https:\/\/claude\.ai\/code\/session_[A-Za-z0-9]+$/.test(String(summary.app || '')) ? summary.app : '';
    const note = { conv: summary.id, title: reason, body: gist ? `${name}\n${gist}` : name, at, ...(app ? { app } : {}) };
    notes = [note].concat(notes).slice(0, NOTES_KEPT);
    knockAll(note);
  }

  /**
   * The phone port's /api/push/* routes, for a paired device.
   * @returns {{status:number, body:object}|null} null: no such route
   */
  function handle(method, pathname, body, device) {
    if (method === 'GET' && pathname === '/api/push/key') return { status: 200, body: { key: publicKeyText(keys().publicKey), on: devices.pushes().some((one) => one.id === device.id) } };
    if (method === 'GET' && pathname === '/api/push/latest') return { status: 200, body: { note: notes[0] || null } };
    if (method === 'POST' && pathname === '/api/push/on') {
      const problem = endpointProblem(body.endpoint);
      if (problem) return { status: 400, body: { error: problem } };
      devices.setPush(device.id, body.endpoint);
      return { status: 200, body: { on: true } };
    }
    if (method === 'POST' && pathname === '/api/push/off') { devices.setPush(device.id, null); return { status: 200, body: { on: false } }; }
    return null;
  }

  return { onEvent, handle, idle: () => sending };
}

module.exports = { createPhonePush, AGAIN_MS, PUSH_ROUTES };
