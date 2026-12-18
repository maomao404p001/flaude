/**
 * Whether this Flaude answers a phone at all. Off unless <data>/remote.json says where the phone comes from:
 *
 *   { "origin": "https://flaude.example.net", "port": 4510 }
 *
 * The origin is the https address the tunnel (cloudflared, Tailscale Serve) gives the phone; the port is the
 * second listener on 127.0.0.1 that the tunnel points at. No file: no second listener, nothing new open.
 * Flaude never writes this file; turning it on is the person's own act.
 */
const fs = require('fs');
const path = require('path');

const FILE = 'remote.json';
const MIN_PORT = 1024;
const MAX_PORT = 65535;

/**
 * @param {string} dataDir @param {number} localPort the desk's own port, which the phone's may not be
 * @returns {{on:false, error?:string}|{on:true, origin:string, host:string, port:number}}
 */
function readRemote(dataDir, localPort) {
  let text;
  try { text = fs.readFileSync(path.join(dataDir, FILE), 'utf8'); } catch { return { on: false }; }
  let raw;
  try { raw = JSON.parse(text); } catch { return { on: false, error: `${FILE} 不是 JSON` }; }
  return checkRemote(raw, localPort);
}

/** @returns {{on:false, error:string}|{on:true, origin:string, host:string, port:number}} */
function checkRemote(raw, localPort) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { on: false, error: `${FILE} 要是 {"origin": "https://…", "port": 4510}` };
  let url;
  try { url = new URL(String(raw.origin)); } catch { return { on: false, error: `${FILE} 的 origin 不是網址` }; }
  // Only https: the phone's key travels in a cookie that a plain-http address would let anyone on the way read.
  if (url.protocol !== 'https:') return { on: false, error: `${FILE} 的 origin 要是 https://` };
  if (url.origin !== String(raw.origin).replace(/\/$/, '')) return { on: false, error: `${FILE} 的 origin 只寫 https://名字，不帶路徑` };
  const port = raw.port;
  if (!Number.isInteger(port) || port < MIN_PORT || port > MAX_PORT || port === localPort) return { on: false, error: `${FILE} 的 port 要是 ${MIN_PORT} 到 ${MAX_PORT}，而且不是 ${localPort}` };
  return { on: true, origin: url.origin, host: url.host, port };
}

module.exports = { readRemote, checkRemote, REMOTE_FILE: FILE };
