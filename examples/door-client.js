#!/usr/bin/env node
/**
 * An example client for Flaude's door (docs/door.md), in plain Node with nothing to install. Copy it
 * into your own program, or run it to look around:
 *
 *   node examples/door-client.js inbox
 *   node examples/door-client.js day
 *   node examples/door-client.js start "what is a closure, in two lines"
 *   node examples/door-client.js say <conversation> "and in one line?"
 *   node examples/door-client.js events
 *
 * FLAUDE_URL (default http://127.0.0.1:4497) and FLAUDE_DATA_DIR (default ~/.flaude) say where.
 */
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');

const RETRY_MS = 2000;

/**
 * @param {object} opts
 * @param {string} [opts.base] where Flaude listens
 * @param {string} [opts.token] the door's token, or
 * @param {string} [opts.tokenFile] the file it is in (read at every request, so a new token is picked up)
 */
function createDoorClient({ base = 'http://127.0.0.1:4497', token = '', tokenFile = path.join(os.homedir(), '.flaude', 'door.token') } = {}) {
  const root = `${base.replace(/\/+$/, '')}/door/v1/`;
  const auth = () => ({ Authorization: `Bearer ${token || fs.readFileSync(tokenFile, 'utf8').trim()}` });

  /** One request; what the door refuses is thrown with the door's own words and its status. */
  async function call(name, body) {
    const res = await fetch(root + name, body === undefined ? { headers: auth() }
      : { method: 'POST', headers: { ...auth(), 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const json = await res.json().catch(() => ({}));
    if (res.ok) return json;
    throw Object.assign(new Error(json.error || `the door answered ${res.status}`), { status: res.status });
  }

  /**
   * The door's events, one call of `onEvent({type, data})` each; reconnects by itself until closed.
   * @param {(event:{type:string, data:object})=>void} onEvent
   * @param {{onDown?:(err:Error)=>void, retryMs?:number}} [opts]
   * @returns {{close:()=>void}}
   */
  function events(onEvent, { onDown = () => undefined, retryMs = RETRY_MS } = {}) {
    let closed = false;
    let req = null;
    let timer = null;
    const again = (err) => {
      if (closed || timer) return;
      onDown(err);
      timer = setTimeout(() => { timer = null; connect(); }, retryMs);
    };
    function read(res) {
      if (res.statusCode !== 200) { res.resume(); again(new Error(`the door answered ${res.statusCode}`)); return; }
      let pending = '';
      // A connection is over once, however it ends: closed cleanly, cut, or the other side gone.
      let over = false;
      const ended = (why) => { if (!over) { over = true; again(new Error(why)); } };
      res.setEncoding('utf8');
      res.on('data', (chunk) => {
        const frames = (pending + chunk).split('\n\n');
        pending = frames.pop();
        frames.forEach((frame) => {
          const type = (/^event: (.+)$/m.exec(frame) || [])[1];
          const data = (/^data: (.+)$/m.exec(frame) || [])[1];
          if (!type || !data) return;
          try { onEvent({ type, data: JSON.parse(data) }); } catch { /* a frame that is not JSON is passed over */ }
        });
      });
      res.on('end', () => ended('the door closed'));
      res.on('error', () => ended('the connection was cut'));
      res.on('close', () => ended('the connection was cut'));
    }
    function connect() {
      if (closed) return;
      try {
        req = http.get(`${root}events`, { headers: auth() }, read);
        req.on('error', again);
      } catch (err) { again(err); }
    }
    connect();
    return { close: () => { closed = true; clearTimeout(timer); if (req) req.destroy(); } };
  }

  return {
    call,
    events,
    hello: () => call('hello'),
    inbox: () => call('inbox'),
    day: () => call('day'),
    projects: () => call('projects'),
    conversation: (id) => call(`conversation?id=${encodeURIComponent(id)}`),
    /** @param {{conv:string, text:string, images?:Array<{type:string, data:string}>, files?:Array<{name:string, text:string}>}} sentence */
    say: (sentence) => call('say', sentence),
    /** @param {{text:string, project?:string, title?:string, images?:Array, files?:Array}} first a chat without `project`, work with it */
    start: (first) => call('start', first),
    stop: (conv) => call('stop', { conv }),
    read: (conv) => call('read', { conv }),
    /** @param {{conv:string, ask:string, choice:'allow'|'always'|'deny', text?:string, answers?:string[][]}} reply */
    answer: (reply) => call('answer', reply),
    /** A piece of work handed over: take what it did, end it, or veto one of its own decisions (by its index). */
    job: (conv, act, index) => call('job', index === undefined ? { conv, act } : { conv, act, index }),
    dayAdd: (text) => call('day/add', { text }),
    dayHand: (handing) => call('day/hand', handing),
    dayDone: (which) => call('day/done', which),
    dayDecide: (decision) => call('day/decide', decision),
    dayCheck: (settled) => call('day/check', settled),
  };
}

async function main([command, ...rest]) {
  const dataDir = process.env.FLAUDE_DATA_DIR || path.join(os.homedir(), '.flaude');
  const door = createDoorClient({ base: process.env.FLAUDE_URL || 'http://127.0.0.1:4497', tokenFile: path.join(dataDir, 'door.token') });
  const show = (value) => process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
  if (command === 'events') { door.events(show, { onDown: (err) => process.stderr.write(`${err.message}\n`) }); return; }
  if (command === 'start') { show(await door.start({ text: rest[0] || '', project: rest[1] || '' })); return; }
  if (command === 'say') { show(await door.say({ conv: rest[0] || '', text: rest[1] || '' })); return; }
  if (command === 'conversation') { show(await door.conversation(rest[0] || '')); return; }
  if (['hello', 'inbox', 'day', 'projects'].includes(command)) { show(await door[command]()); return; }
  process.stderr.write('usage: door-client.js hello | inbox | day | projects | conversation <id> | start <text> [project] | say <id> <text> | events\n');
  process.exitCode = 1;
}

if (require.main === module) main(process.argv.slice(2)).catch((err) => { process.stderr.write(`${err.message}\n`); process.exitCode = 1; });

module.exports = { createDoorClient };
