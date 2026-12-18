/**
 * The desk's side of pairing a phone (the pairing sheet, public/pairsheet.js). These routes are the desk port's
 * only: the phone's port (lib/remote.js) never lists them.
 *
 *   GET  /api/devices         whether the phone's port is on, and the paired phones (never their keys)
 *   POST /api/devices/code    {typed:true}: a new pairing code, as the address a QR code carries
 *   POST /api/devices/remove  {id} or {all:true}: signed out; what that phone has open ends now
 */
const { qrMatrix } = require('./qr');
const { REMOTE_FILE } = require('./remoteconfig');

const OFF = `手機還沒打開：在 Flaude 的資料夾放一個 ${REMOTE_FILE}，寫上通道的 https 網址和要開的 port，重新啟動 Flaude。做法寫在 docs/hooking-up.md 的「用手機」。`;

/**
 * @param {object} deps
 * @param {{on:boolean, origin?:string, error?:string}} deps.config what lib/remoteconfig.js read at the start
 * @param {ReturnType<import('./devices').createDevices>} deps.devices
 * @param {()=>void} deps.onChange the phones paired changed: the bar's mark follows
 * @param {(id?:string)=>void} deps.closeStreams
 */
function createDeviceRoutes({ config, devices, onChange, closeStreams }) {
  const view = () => ({ on: config.on === true, origin: config.on ? config.origin : '', error: config.on ? '' : config.error || '', off: config.on ? '' : OFF, devices: devices.list() });

  function code(body) {
    if (body.typed !== true) return { status: 403, json: { error: '要自己按才會出配對碼' } };
    if (!config.on) return { status: 409, json: { error: config.error || OFF } };
    const made = devices.newCode();
    const url = `${config.origin}/pair#${made.code}`;
    const rows = qrMatrix(url).map((row) => row.map((on) => (on ? '1' : '0')).join(''));
    return { status: 200, json: { url, until: made.until, rows } };
  }

  function remove(body) {
    if (body.all === true) {
      devices.removeAll();
      closeStreams();
    } else {
      if (typeof body.id !== 'string' || !devices.remove(body.id)) return { status: 404, json: { error: '沒有這支手機' } };
      closeStreams(body.id);
    }
    onChange();
    return { status: 200, json: view() };
  }

  /** @returns {{status:number, json:object}|null} null when the path is not one of these */
  function handle(method, pathname, body) {
    if (method === 'GET' && pathname === '/api/devices') return { status: 200, json: view() };
    if (method !== 'POST') return null;
    if (pathname === '/api/devices/code') return code(body);
    if (pathname === '/api/devices/remove') return remove(body);
    return null;
  }

  return { handle };
}

module.exports = { createDeviceRoutes };
