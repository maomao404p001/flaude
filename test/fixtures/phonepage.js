/**
 * The phone's own page (public/phone.html) in a real browser at a phone's size, without its start (phone.js): a test
 * gives a boot script in its place, with made items instead of a desk, and reads back what one expression says.
 */
const fs = require('fs');
const http = require('http');
const path = require('path');
const { createHeadless, findBrowser } = require('../../lib/headless');
const { tempDir, endFirst } = require('./tmp');

const PUBLIC = path.join(__dirname, '..', '..', 'public');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };
const START = '<script src="/phone.js"></script>';
const program = findBrowser();

function serve(boot) {
  const server = http.createServer((req, res) => {
    const name = req.url.split('?')[0].slice(1) || 'phone.html';
    const file = path.join(PUBLIC, name);
    if (!file.startsWith(PUBLIC) || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
    res.end(name === 'phone.html' ? fs.readFileSync(file, 'utf8').replace(START, () => boot) : fs.readFileSync(file));
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

// One browser for a test file, started by its first test: each page in it is new.
let headless = null;
endFirst(async () => { if (headless) await headless.stop(); });

/** @returns {Promise<any>} what `expression` came to on the page */
async function onPhone(boot, expression) {
  const server = await serve(boot);
  headless = headless || createHeadless({ program, profileDir: tempDir('flaude-phonepage-'), idleMs: 60000, startMs: 60000 });
  try {
    return await headless.use(async (page) => {
      await page.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
      await page.send('Page.enable');
      const loaded = page.once('Page.loadEventFired');
      await page.send('Page.navigate', { url: `http://127.0.0.1:${server.address().port}/` });
      await loaded;
      const got = await page.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      if (got.exceptionDetails) throw new Error(JSON.stringify(got.exceptionDetails));
      return got.result.value;
    });
  } finally {
    server.closeAllConnections();
    server.close();
  }
}

module.exports = { onPhone, skip: program ? false : 'no Chrome or Edge on this machine' };
