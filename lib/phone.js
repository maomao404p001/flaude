/**
 * Everything of the phone, put together for app.js: the paired phones (lib/devices.js), the desk's pairing routes
 * (lib/deviceroutes.js), and, only when <data>/remote.json turned it on, the phone's port (lib/remote.js).
 */
const path = require('path');
const { createDevices, DEVICES_FILE } = require('./devices');
const { createDeviceRoutes } = require('./deviceroutes');
const { createRemote } = require('./remote');
const { REMOTE_FILE } = require('./remoteconfig');
const { createPhonePush } = require('./phonepush');
const { loadVapid, VAPID_FILE } = require('./webpush');

/**
 * @param {object} deps
 * @param {string} deps.dataDir
 * @param {{on:boolean, origin?:string, host?:string, port?:number, error?:string}} [deps.config] none: off
 * @param {(type:string, data:object)=>void} deps.emit
 * @param {()=>Promise<Array<{cwd:string}>>} deps.projects
 * @param {(req, res, url:URL, phone:{body?:object})=>void} deps.dispatch
 * @param {(res, pathname:string)=>boolean} deps.page
 * @param {(pathname:string)=>number|undefined} deps.bodyCap
 * @param {Function} [deps.knock] how a phone is knocked on (lib/webpush.js); tests give their own
 */
function createPhone({ dataDir, config = { on: false }, emit, projects, dispatch, page, bodyCap, knock }) {
  const devices = createDevices({ dataDir });
  const changed = () => emit('paired', { count: devices.count() });
  let keys = null;
  const push = config.on ? createPhonePush({ devices, keys: () => { keys = keys || loadVapid(dataDir); return keys; }, subject: config.origin, ...(knock ? { knock } : {}) }) : null;
  const remote = config.on ? createRemote({ config, devices, projects, dispatch, page, bodyCap, onPaired: changed, push }) : null;
  const routes = createDeviceRoutes({ config, devices, onChange: changed, closeStreams: (id) => { if (remote) remote.closeStreams(id); } });
  return {
    handle: routes.handle,
    // The listener server.js opens on the phone's port; null while it is off.
    handler: remote ? remote.handler : null,
    count: () => devices.count(),
    // Every event of the desk: a phone is knocked on when a conversation waits for an answer or is done.
    onEvent: (type, data) => { if (push) push.onEvent(type, data); },
    // Never shown in a file tile, from the desk or the phone.
    secretFiles: [path.join(dataDir, DEVICES_FILE), path.join(dataDir, REMOTE_FILE), path.join(dataDir, VAPID_FILE)],
  };
}

module.exports = { createPhone };
