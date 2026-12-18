/**
 * The desk's own port (4497) is for this machine. A tunnel pointed at it by mistake (cloudflared, Tailscale
 * Serve, a reverse proxy) adds a header saying who it forwarded for, and with any such header the request is
 * refused, even with a Host of 127.0.0.1. What reaches it on purpose from this machine still works: the page,
 * the installed app window, and an `ssh -L` forward, which is a plain pipe of bytes that adds nothing.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { create } = require('../app');
const { tempDir } = require('./fixtures/tmp');

async function boot() {
  const dataDir = tempDir('flaude-forwarded-');
  const spawnClaude = () => ({ send() {}, respond() {}, refuse() {}, control: () => '', interrupt() {}, close() {} });
  const app = create({ dataDir, spawnClaude, checkClaude: async () => 'ok', projects: { list: async () => [] }, running: { list: () => [] },
    detectModels: async () => ({ names: [], ask: async () => '' }), sessions: { list: async () => [], load: async () => null }, scout: async () => '' });
  await app.ready;
  const server = http.createServer(app.handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { port: server.address().port, stop: () => { app.close(); server.close(); } };
}

function raw(port, { method = 'GET', target, host, headers = {}, body = '' }) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path: target, headers: { host: host || `127.0.0.1:${port}`, ...headers, ...(body ? { 'content-length': Buffer.byteLength(body) } : {}) } }, (res) => {
      res.resume();
      res.on('end', () => resolve(res.statusCode));
    });
    req.on('error', reject);
    req.end(body);
  });
}

const FORWARDED = { 'cf-connecting-ip': '198.51.100.7', 'cf-ray': '8a1b2c3d4e5f-TPE', 'x-forwarded-for': '198.51.100.7', forwarded: 'for=198.51.100.7;proto=https', 'tailscale-user-login': 'someone@example.com' };

test('the desk port: any forwarding header and the request is refused, whatever else it says', async () => {
  const t = await boot();
  try {
    for (const [name, value] of Object.entries(FORWARDED)) {
      assert.equal(await raw(t.port, { target: '/api/state', headers: { [name]: value } }), 403, `GET with ${name}`);
      assert.equal(await raw(t.port, { target: '/', headers: { [name]: value, 'sec-fetch-site': 'none' } }), 403, `the page with ${name}`);
      const posted = await raw(t.port, { method: 'POST', target: '/api/space', body: '{"n":2}', headers: { [name]: value, origin: `http://127.0.0.1:${t.port}`, 'content-type': 'application/json', 'x-flaude': 'page', 'sec-fetch-site': 'same-origin' } });
      assert.equal(posted, 403, `POST with ${name}`);
    }
  } finally { t.stop(); }
});

test('the desk port: the installed app window and the page itself still work', async () => {
  const t = await boot();
  try {
    assert.equal(await raw(t.port, { target: '/', headers: { 'sec-fetch-site': 'none', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' } }), 200);
    assert.equal(await raw(t.port, { target: '/api/state', headers: { 'sec-fetch-site': 'same-origin' } }), 200);
    assert.equal(await raw(t.port, { target: '/api/state', host: `localhost:${t.port}`, headers: { 'sec-fetch-site': 'same-origin' } }), 200);
  } finally { t.stop(); }
});

test('the desk port: an ssh -L forward (a byte pipe from another local port) still works', async () => {
  const t = await boot();
  // What `ssh -L 9000:127.0.0.1:4497` is on this side: bytes in on one port, the same bytes out to the other.
  const pipe = net.createServer((socket) => {
    const out = net.connect(t.port, '127.0.0.1');
    socket.pipe(out).pipe(socket);
    socket.on('error', () => out.destroy());
    out.on('error', () => socket.destroy());
  });
  await new Promise((resolve) => pipe.listen(0, '127.0.0.1', resolve));
  const forward = pipe.address().port;
  try {
    // The browser on the far side opens http://localhost:9000, so that is the Host and the Origin it sends.
    assert.equal(await raw(forward, { target: '/', host: `localhost:${forward}`, headers: { 'sec-fetch-site': 'none' } }), 200);
    assert.equal(await raw(forward, { target: '/api/state', host: `127.0.0.1:${forward}`, headers: { 'sec-fetch-site': 'same-origin' } }), 200);
    const posted = await raw(forward, { method: 'POST', target: '/api/space', body: '{"n":2}', host: `127.0.0.1:${forward}`, headers: { origin: `http://127.0.0.1:${forward}`, 'content-type': 'application/json', 'x-flaude': 'page', 'sec-fetch-site': 'same-origin' } });
    assert.equal(posted, 200);
  } finally { pipe.close(); t.stop(); }
});
