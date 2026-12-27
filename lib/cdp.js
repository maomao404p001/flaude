/**
 * The DevTools protocol over a pipe: the browser reads commands from one stream and writes answers and
 * events to another, each message a JSON text ended by a NUL byte (Chrome's --remote-debugging-pipe).
 * No port is opened, so nothing else on the machine can drive that browser.
 */
const DEFAULT_TIMEOUT_MS = 30000;

/**
 * @param {import('stream').Writable} out where commands go (the browser's fd 3)
 * @param {import('stream').Readable} input where answers and events come from (the browser's fd 4)
 * @param {{timeoutMs?:number}} [opts]
 */
function createCdp(out, input, { timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  let next = 1;
  let waiting = {};
  let listeners = [];
  let closed = null;
  let buf = '';

  function settle(id, fn) {
    const job = waiting[id];
    if (!job) return;
    const { [id]: gone, ...rest } = waiting;
    waiting = rest;
    clearTimeout(job.timer);
    fn(job);
  }

  function take(text) {
    let msg;
    try { msg = JSON.parse(text); } catch { return; }
    if (msg.id !== undefined) {
      settle(msg.id, (job) => (msg.error ? job.reject(new Error(`${job.method}: ${msg.error.message}`)) : job.resolve(msg.result || {})));
      return;
    }
    if (msg.method) listeners.forEach((fn) => fn({ method: msg.method, params: msg.params || {}, sessionId: msg.sessionId || '' }));
  }

  input.setEncoding('utf8');
  input.on('data', (chunk) => {
    buf += chunk;
    const parts = buf.split('\0');
    buf = parts.pop();
    parts.forEach(take);
  });

  function close(why) {
    if (closed) return;
    closed = why;
    Object.keys(waiting).forEach((id) => settle(id, (job) => job.reject(new Error(`${job.method}: the browser is gone (${why})`))));
  }
  input.on('end', () => close('pipe closed'));
  input.on('error', (err) => close(err.code || 'pipe error'));
  out.on('error', (err) => close(err.code || 'pipe error'));

  /** @param {number} [ms] how long this one may take  @returns {Promise<object>} the command's result */
  function send(method, params = {}, sessionId = '', ms = timeoutMs) {
    if (closed) return Promise.reject(new Error(`${method}: the browser is gone (${closed})`));
    const id = next++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => settle(id, (job) => job.reject(new Error(`${method}: no answer in ${Math.round(ms / 1000)} s`))), ms);
      waiting = { ...waiting, [id]: { method, resolve, reject, timer } };
      out.write(`${JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) })}\0`);
    });
  }

  /** @returns {()=>void} what stops listening */
  function on(fn) {
    listeners = listeners.concat(fn);
    return () => { listeners = listeners.filter((one) => one !== fn); };
  }

  return { send, on, close, isClosed: () => Boolean(closed) };
}

module.exports = { createCdp };
