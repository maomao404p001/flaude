/**
 * A knock on a paired phone, through the phone's own push service (Apple's, Google's, Mozilla's, Microsoft's):
 * Web Push with VAPID (RFC 8292) and no payload. Nothing of a conversation leaves this computer this way; the
 * phone, woken, asks this Flaude through the tunnel what happened (public/phonesw.js), with its own cookie.
 *
 * The VAPID key pair is made once, P-256, with Node's crypto, and kept in <data>/vapid.json (never shown in a
 * file tile, lib/phone.js). Only the public half goes to the phone.
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const FILE = 'vapid.json';
// The push services a phone's browser can hand out; anything else is refused, so a phone cannot make this
// computer post to an address of its choosing.
const SERVICES = [/^fcm\.googleapis\.com$/, /^(?:[a-z0-9-]+\.)*push\.apple\.com$/, /^updates\.push\.services\.mozilla\.com$/, /^(?:[a-z0-9-]+\.)*notify\.windows\.com$/];
const ENDPOINT_MAX = 1024;
// A token is good for 12 hours (RFC 8292 allows up to 24).
const TOKEN_S = 12 * 3600;
// A knock not delivered within an hour is not worth delivering.
const TTL_S = 3600;

const b64 = (buf) => Buffer.from(buf).toString('base64url');

/** @returns {string} '' when the endpoint is one a push service gave, else why not */
function endpointProblem(endpoint) {
  if (typeof endpoint !== 'string' || endpoint.length > ENDPOINT_MAX) return '不是推播的位址';
  let url;
  try { url = new URL(endpoint); } catch { return '不是推播的位址'; }
  if (url.protocol !== 'https:' || url.username || url.password || (url.port && url.port !== '443')) return '不是推播的位址';
  return SERVICES.some((re) => re.test(url.hostname)) ? '' : '不認得這個推播服務';
}

function readKeys(file) {
  try {
    const kept = JSON.parse(fs.readFileSync(file, 'utf8'));
    const privateKey = crypto.createPrivateKey({ key: kept.jwk, format: 'jwk' });
    return { privateKey, publicKey: crypto.createPublicKey(privateKey) };
  } catch { return null; }
}

/** The key pair, made and written the first time it is needed. */
function loadVapid(dataDir) {
  const file = path.join(dataDir, FILE);
  const kept = readKeys(file);
  if (kept) return kept;
  const made = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  fs.mkdirSync(dataDir, { recursive: true });
  const temp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify({ jwk: made.privateKey.export({ format: 'jwk' }) })}\n`, { mode: 0o600 });
  fs.renameSync(temp, file);
  return made;
}

/** The public key as the browser's applicationServerKey wants it: the 65-byte point, base64url. */
function publicKeyText(publicKey) {
  const jwk = publicKey.export({ format: 'jwk' });
  return b64(Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x, 'base64url'), Buffer.from(jwk.y, 'base64url')]));
}

/** The Authorization header for one push service: an ES256 token for its origin, signed with the private key. */
function vapidHeader({ privateKey, publicKey }, endpoint, subject, nowMs) {
  const aud = new URL(endpoint).origin;
  const head = b64(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
  const claims = b64(JSON.stringify({ aud, exp: Math.floor(nowMs / 1000) + TOKEN_S, sub: subject }));
  const signature = crypto.sign('sha256', Buffer.from(`${head}.${claims}`), { key: privateKey, dsaEncoding: 'ieee-p1363' });
  return `vapid t=${head}.${claims}.${b64(signature)}, k=${publicKeyText(publicKey)}`;
}

/**
 * Knocks once. @returns {Promise<{ok:boolean, gone:boolean, status:number}>} gone: the phone dropped this
 * subscription (404 or 410), so it is forgotten
 */
async function knock({ keys, endpoint, subject, fetch = globalThis.fetch, now = Date.now }) {
  if (endpointProblem(endpoint)) return { ok: false, gone: true, status: 0 };
  try {
    const res = await fetch(endpoint, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10000),
      headers: { Authorization: vapidHeader(keys, endpoint, subject, now()), TTL: String(TTL_S), Urgency: 'high', 'Content-Length': '0' } });
    return { ok: res.status >= 200 && res.status < 300, gone: res.status === 404 || res.status === 410, status: res.status };
  } catch { return { ok: false, gone: false, status: 0 }; }
}

module.exports = { loadVapid, publicKeyText, vapidHeader, knock, endpointProblem, VAPID_FILE: FILE, TTL_S };
