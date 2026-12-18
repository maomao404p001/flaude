/**
 * A port for a Flaude a test starts as its own process (it is given the port, it cannot be asked which one it
 * took). Not "listen on 0, close, hand it over": every other test file running at the same time listens on 0,
 * and the system hands out a port just closed again, so the child could find its port taken by another test's
 * server and the test then talks to the wrong server. These come from below the system's ephemeral range
 * (49152 and up on Windows, 32768 and up on Linux), where listening on 0 never lands.
 */
const net = require('net');

const LOW = 20000;
const HIGH = 32000;
// Taken on this machine by other things that may be running: never handed out.
const KEPT = new Set([30600]);

const tryPort = (port) => new Promise((resolve) => {
  const probe = net.createServer();
  probe.once('error', () => resolve(false));
  probe.listen(port, '127.0.0.1', () => probe.close(() => resolve(true)));
});

async function quietPort(random = Math.random) {
  for (let tries = 0; tries < 50; tries += 1) {
    const port = LOW + Math.floor(random() * (HIGH - LOW));
    if (!KEPT.has(port) && await tryPort(port)) return port;
  }
  throw new Error('no free port below the ephemeral range');
}

module.exports = { quietPort, LOW, HIGH };
