/**
 * The phones paired with this Flaude, and the one pairing code that may be alive.
 *
 * A code is made only when the person presses the key on the desk (lib/deviceroutes.js): 128 random bits,
 * good once, for two minutes, void after five wrong tries, and a new one ends the old. A phone that gives it
 * gets a 256-bit key of its own, which it keeps in a cookie; only the key's SHA-256 is written down here
 * (<data>/devices.json), so the file alone opens nothing. Signing a phone out deletes its hash.
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const FILE = 'devices.json';
const CODE_MS = 2 * 60 * 1000;
const CODE_TRIES = 5;
const NAME_MAX = 40;
const MAX_DEVICES = 20;
// lastSeen is written at most this often: a phone's every request must not rewrite the file.
const SEEN_EVERY_MS = 60 * 1000;
const KEY = /^[A-Za-z0-9_-]{43}$/;

const hashOf = (text) => crypto.createHash('sha256').update(String(text)).digest('hex');
const sameText = (a, b) => crypto.timingSafeEqual(Buffer.from(hashOf(a), 'hex'), Buffer.from(hashOf(b), 'hex'));

/** A name the person gave the phone: one line, short, no control characters; '手機' when there is none. */
function cleanName(name) {
  const line = typeof name === 'string' ? name.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, NAME_MAX) : '';
  return line || '手機';
}

function readAll(file) {
  try {
    const kept = JSON.parse(fs.readFileSync(file, 'utf8'));
    return Array.isArray(kept.devices) ? kept.devices.filter((one) => one && /^[0-9a-f]{64}$/.test(one.hash) && /^[0-9a-f]{16}$/.test(one.id)) : [];
  } catch { return []; }
}

/** @param {{dataDir:string, now?:()=>number, random?:(n:number)=>Buffer}} opts */
function createDevices({ dataDir, now = Date.now, random = crypto.randomBytes }) {
  const file = path.join(dataDir, FILE);
  let devices = readAll(file);
  let code = null;

  function save() {
    fs.mkdirSync(dataDir, { recursive: true });
    const temp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(temp, `${JSON.stringify({ devices }, null, 2)}\n`, { mode: 0o600 });
    fs.renameSync(temp, file);
  }

  /** A new code; the one before it, if any, is void. */
  function newCode() {
    code = { value: random(16).toString('base64url'), until: now() + CODE_MS, tries: 0 };
    return { code: code.value, until: code.until };
  }

  const alive = () => Boolean(code) && now() < code.until && code.tries < CODE_TRIES;

  /** @returns {{ok:true, key:string, id:string, name:string}|{ok:false, error:string}} */
  function pair({ code: given, name, addr }) {
    if (!alive()) { code = null; return { ok: false, error: '沒有在等配對，請在電腦上再按一次' }; }
    if (typeof given !== 'string' || given.length > 64 || !sameText(given, code.value)) {
      code = { ...code, tries: code.tries + 1 };
      return { ok: false, error: '配對碼不對' };
    }
    code = null;
    if (devices.length >= MAX_DEVICES) return { ok: false, error: `最多配對 ${MAX_DEVICES} 台，先在電腦上登出一台` };
    const key = random(32).toString('base64url');
    const at = now();
    const device = { id: random(8).toString('hex'), name: cleanName(name), hash: hashOf(key), paired: at, lastSeen: at, lastAddr: String(addr || '').slice(0, 64) };
    devices = devices.concat(device);
    save();
    return { ok: true, key, id: device.id, name: device.name };
  }

  /** The device a cookie's key belongs to, or null. */
  function who(key) {
    if (typeof key !== 'string' || !KEY.test(key)) return null;
    const hash = hashOf(key);
    return devices.find((one) => one.hash === hash) || null;
  }

  function seen(id, addr) {
    const at = now();
    const was = devices.find((one) => one.id === id);
    if (!was || (at - was.lastSeen < SEEN_EVERY_MS && was.lastAddr === addr)) return;
    devices = devices.map((one) => (one.id === id ? { ...one, lastSeen: at, lastAddr: String(addr || '').slice(0, 64) } : one));
    save();
  }

  /** @returns {boolean} whether there was such a device */
  function remove(id) {
    const before = devices.length;
    devices = devices.filter((one) => one.id !== id);
    if (devices.length === before) return false;
    save();
    return true;
  }

  /** The phone's push address (lib/webpush.js), or none to stop knocking. @returns {boolean} whether there was such a device */
  function setPush(id, endpoint) {
    if (!devices.some((one) => one.id === id)) return false;
    devices = devices.map((one) => {
      if (one.id !== id) return one;
      const { push, ...rest } = one;
      return endpoint ? { ...rest, push: endpoint } : rest;
    });
    save();
    return true;
  }

  /** Every phone that asked to be knocked on. */
  const pushes = () => devices.filter((one) => typeof one.push === 'string').map((one) => ({ id: one.id, endpoint: one.push }));

  function removeAll() {
    devices = [];
    save();
  }

  // What the desk's sheet shows: never the hash.
  const list = () => devices.map(({ id, name, paired, lastSeen, lastAddr, push }) => ({ id, name, paired, lastSeen, lastAddr, push: typeof push === 'string' }));

  return { newCode, pair, who, seen, remove, removeAll, setPush, pushes, list, count: () => devices.length, waiting: alive };
}

module.exports = { createDevices, cleanName, DEVICES_FILE: FILE, CODE_MS, CODE_TRIES };
