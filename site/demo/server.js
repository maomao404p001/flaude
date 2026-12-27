/**
 * The Flaude on the site has no server behind it. This file stands where the server would: the real
 * workspace and conversation logic (lib/, bundled by site/build.js into core.js) runs here in the page,
 * with a canned Claude, a store that lives in memory, and the page's fetch and event stream answered
 * from here. Nothing leaves the browser; a reload starts over.
 */
(function (root) {
  const params = new URLSearchParams(root.location.search);
  const lang = params.get('lang') === 'en' ? 'en' : 'zh';
  // The frame on the site's page is narrower than a screen: it opens on two tiles; the full page has the busy desk.
  const seed = root.FlaudeDemoSeed.make(lang, Date.now(), { embed: params.get('view') === 'embed' });
  const hex = (n) => Array.from(root.crypto.getRandomValues(new Uint8Array(n)), (b) => b.toString(16).padStart(2, '0')).join('');
  const uuid = () => { const h = hex(16); return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`; };
  const never = () => { throw new Error('not in the demo'); };

  // What lib/ asks of Node, as far as the workspace and a conversation go.
  root.FlaudeShims = {
    fs: { existsSync: () => true, readFileSync: never, statSync: never, mkdirSync: () => undefined, writeFileSync: () => undefined, rmSync: () => undefined },
    path: { join: (...parts) => parts.filter(Boolean).join('/'), dirname: (p) => String(p).replace(/[\\/][^\\/]*$/, ''), delimiter: ':',
      resolve: (...parts) => parts[parts.length - 1], basename: (p) => String(p).split(/[\\/]/).pop() },
    os: { homedir: () => seed.home, tmpdir: () => '/tmp' },
    crypto: { randomUUID: uuid, randomBytes: (n) => ({ toString: () => hex(n) }) },
    child_process: { spawn: never },
    string_decoder: {},
    process: { env: {}, platform: 'browser', execPath: '' },
  };

  const need = root.FlaudeCore.require;
  const { createWorkspace } = need('workspace');
  const { createOthers } = need('others');
  const { createToday } = need('today');
  const { createDayRoutes } = need('dayroutes');
  const { createTimeRoutes } = need('timeroutes');
  const http = need('http');
  const handcard = need('handcard');

  /** A Claude that answers from the seed, streamed a few characters at a time. */
  function cannedClaude({ onRow }) {
    let n = 0;
    let timers = [];
    const later = (fn, ms) => { timers = timers.concat(setTimeout(fn, ms)); };
    function send(text) {
      n += 1;
      const id = `demo_${n}`;
      const { text: reply, wait } = seed.replyTo(text);
      const chunks = reply.match(/[\s\S]{1,6}/g);
      onRow({ type: 'system', subtype: 'init', session_id: 'demo' });
      chunks.forEach((piece, i) => later(() => onRow({ type: 'stream_event', api_message_id: id,
        event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: piece } } }), wait + i * 22));
      later(() => {
        onRow({ type: 'assistant', message: { id, content: [{ type: 'text', text: reply }], usage: { input_tokens: 7000 + n * 2400 } } });
        onRow({ type: 'result', is_error: false, result: reply });
      }, wait + 50 + chunks.length * 22);
    }
    function interrupt() {
      timers.forEach(clearTimeout);
      timers = [];
      onRow({ type: 'result', is_error: true, result: '' });
    }
    return { pid: 0, send, interrupt, close: () => { timers.forEach(clearTimeout); timers = []; } };
  }

  /** The store, in memory: what lib/store.js keeps in files. */
  function memoryStore() {
    let workspace = seed.workspace;
    let states = { ...seed.states };
    let days = {};
    return {
      load: () => ({}),
      loadWorkspace: () => workspace,
      saveWorkspace: (next) => { workspace = next; },
      forConv: (id, initial = {}) => ({ load: () => states[id] || initial, save: (state) => { states = { ...states, [id]: state }; } }),
      dropConv: (id) => { const { [id]: gone, ...rest } = states; states = rest; },
      saveBaton: () => 'baton.md',
      // The day's files (lib/today.js), a day to a name.
      loadDay: (date) => days[date] || null,
      saveDay: (date, day) => { days = { ...days, [date]: day }; },
      dayDates: () => Object.keys(days),
    };
  }

  let listeners = [];
  let today = null;
  function emit(type, data) {
    const frame = JSON.stringify(data);
    listeners.forEach((source) => source.deliver(type, frame));
    if (today && type !== 'day') today.onEvent(type, data);
  }

  const store = memoryStore();
  const others = createOthers({ emit });
  const workspace = createWorkspace({ spawnClaude: cannedClaude, emit, store, others, sessions: { list: async () => seed.sessions, load: async (id) => seed.loadSession(id) },
    saveBaton: store.saveBaton, relayAt: 250000, homeDir: seed.home, chatDir: `${seed.home}/.flaude/chat`, scout: async () => '' });
  workspace.setSetup('ok');
  others.setModels({ names: ['codex', 'agy'],
    ask: ({ name }) => new Promise((resolve) => { setTimeout(() => resolve(seed.side[name]), name === 'codex' ? 900 : 1500); }) });
  workspace.announce();
  today = createToday({ store, workspace, others, emit });
  // A few lines to try the day's sheet on.
  seed.day.forEach((line) => today.add(line));
  // The time card's figures are made up here: there are no transcripts to read in a browser.
  const time = createTimeRoutes({ worklog: root.FlaudeDemoHours.create({ asks: seed.asks, commits: seed.commits }), counts: () => today.bar() });
  const day = createDayRoutes({ today, setupError: async () => '', checkFolder: (cwd) => (typeof cwd === 'string' && cwd.trim() ? { ok: true, value: cwd.trim() } : { ok: false, error: '沒有資料夾' }) });
  const snapshot = () => ({ ...workspace.snapshot(), day: today.bar(), stamp: '' });

  const ok = (data) => ({ status: 200, data });
  const bad = (status, error) => ({ status, data: { error } });
  const firstBad = (...checks) => checks.find((one) => !one.ok);

  async function onTarget(body, act) {
    const target = http.checkTarget(body);
    if (!target.ok) return bad(400, target.error);
    const done = await act(target.value);
    if (done && done.error) return bad(404, done.error);
    return done === false ? bad(404, '找不到這場對話') : ok(done === true ? { ok: true } : done);
  }

  async function send(body) {
    const wrong = firstBad(http.checkTarget(body, 'conv'), http.checkSend(body, others.names()));
    if (wrong) return bad(400, wrong.error);
    const sent = await workspace.send(body.conv, { ...http.checkSend(body, others.names()).value, images: [] });
    return sent.error ? bad(sent.nothing ? 409 : 404, sent.error) : { status: 202, data: { id: sent.id, conv: sent.conv } };
  }

  /** From the list: a conversation begun with its first sentence and no tile, or a fork asked its first thing. */
  async function begin(body, forking) {
    const wrong = firstBad(forking ? http.checkTarget(body) : { ok: true }, http.checkSend(body, others.names()));
    if (wrong) return bad(400, wrong.error);
    const sentence = { ...http.checkSend(body, others.names()).value, images: [] };
    const made = forking ? await workspace.fork(body.id, sentence) : await workspace.begin(sentence);
    return made.error ? bad(404, made.error) : ok(made);
  }

  // The same routes as app.js, without the checks that need a disk.
  const POST = {
    '/api/send': send,
    // What was typed is kept by the page itself here: there is no data folder.
    '/api/typed': async () => ok({ ok: true }),
    '/api/others': async (body) => { const asked = workspace.askOthers(body.id, typeof body.text === 'string' ? body.text : ''); return asked.error ? bad(409, asked.error) : ok({ ok: true }); },
    '/api/new': async (body) => ok({ id: workspace.newTile(typeof body.cwd === 'string' && body.cwd.trim() ? { cwd: body.cwd.trim() } : { work: body.work === true }) }),
    '/api/open': (body) => onTarget(body, workspace.open),
    '/api/fork': (body) => (body.text === undefined ? onTarget(body, workspace.fork) : begin(body, true)),
    '/api/start': (body) => begin(body, false),
    '/api/watch': async (body) => (body.id === '' || http.checkTarget(body).ok ? ok({ ok: workspace.setChosen(body.id) }) : bad(400, '對話代號不對')),
    '/api/close': (body) => onTarget(body, (id) => workspace.close(id)),
    '/api/read': (body) => onTarget(body, (id) => workspace.markRead(id)),
    '/api/stop': (body) => onTarget(body, (id) => ({ stopped: workspace.stop(id) })),
    '/api/handover': async (body) => { const wrong = firstBad(http.checkTarget(body), http.checkSend(body, others.names())); if (wrong) return bad(400, wrong.error); const made = await workspace.handOver(body.id, { ...http.checkSend(body, others.names()).value, images: [] }); return made.error ? bad(409, made.error) : ok(made); },
    '/api/job': async (body) => { const c = http.checkJobAct(body); return c.ok ? onTarget(body, (id) => workspace.jobAct(id, c.value.act, c.value.index)) : bad(400, c.error); },
    '/api/rename': async (body) => { const c = http.checkName(body); return !c.ok ? bad(400, c.error) : workspace.rename(c.value.id, c.value.name) ? ok({ ok: true }) : bad(404, '找不到這場對話'); },
    '/api/layout': async (body) => { const c = http.checkLayout(body); return c.ok ? ok({ ok: workspace.setLayout(c.value) }) : bad(400, c.error); },
    '/api/space': async (body) => { const c = http.checkSpace(body); return c.ok ? ok({ ok: workspace.goSpace(c.value) }) : bad(400, c.error); },
    '/api/mode': async (body) => { const c = http.checkMode(body); return c.ok ? ok({ ok: workspace.setMode(c.value) }) : bad(400, c.error); },
    '/api/move': async (body) => {
      const wrong = firstBad(http.checkTarget(body), http.checkSpace(body));
      if (wrong) return bad(400, wrong.error);
      return workspace.moveTile(body.id, body.n) ? ok({ ok: true }) : bad(404, '這場對話沒有開著');
    },
    '/api/wallpaper': async () => bad(400, '示範站沒有地方放自己的桌布，裝起來就可以'),
    '/api/theme/copy': async () => bad(400, '示範站沒有地方放自己的配色，裝起來就可以'),
    '/api/handcard': async (body) => {
      const card = handcard.checkHandCard(body);
      const row = typeof body.cwd === 'string' ? { cwd: body.cwd.trim() } : { cwd: handcard.oneProject(seed.projects, String(body.project)) };
      if (!card.ok || !http.isConvId(body.id)) return bad(400, card.error || '對話代號不對');
      if (!row || !row.cwd) return { status: 409, data: { error: '這個名字不在專案清單裡，請從清單選', unknown: true } };
      const made = workspace.handCard({ ...card.value, id: body.id, cwd: row.cwd });
      return made.error ? bad(409, made.error) : ok({ id: made.id });
    },
    '/api/handoff': async (body) => {
      if (!http.isConvId(body.id)) return bad(400, '對話代號不對');
      // As lib/http.js checkCarry: with no folder it is work to a chat, or a chat back to its work.
      const across = body.back === true || body.cwd === undefined;
      if (!across && (typeof body.cwd !== 'string' || !body.cwd.trim())) return bad(400, '沒有資料夾');
      const made = await workspace.handoff(body.id, across ? '' : body.cwd.trim(), { back: body.back === true });
      return made.error ? bad(409, made.error) : ok({ id: made.id });
    },
  };

  const GET = {
    '/api/state': async () => ok(snapshot()),
    '/api/typed': async () => ok({ tile: [], list: [], day: [] }),
    '/api/list': async () => ok(await workspace.list()),
    '/api/peek': async (params) => ok(await workspace.peek(params.get('id') || '')),
    '/api/projects': async () => ok({ projects: seed.projects }),
    // The themes Flaude comes with (site/build.js writes the list); a person's own need a data folder.
    '/api/themes': async () => ok(realFetch ? await (await realFetch('themes.json')).json() : { themes: [], skipped: [] }),
    '/api/bar': async () => ok({ left: ['workspaces'], center: ['clock', 'day'], right: ['inbox', 'models', 'theme'], scripts: [], note: '' }),
  };

  async function answer(url, options = {}) {
    const { pathname, searchParams } = new URL(url, 'http://demo.invalid');
    const posting = options.method === 'POST';
    const route = posting ? POST[pathname] : GET[pathname];
    try {
      const input = posting ? JSON.parse(options.body || '{}') : searchParams;
      if (route) return await route(input);
      if (!posting && pathname.startsWith('/api/time')) { const timed = await time.handle(pathname, input); return { status: timed.status, data: timed.json }; }
      const dayed = await day.handle(posting ? 'POST' : 'GET', pathname, input);
      return dayed ? { status: dayed.status, data: dayed.json } : bad(404, '示範站沒有這個功能');
    } catch (err) { return bad(400, err.message); }
  }

  const realFetch = root.fetch ? root.fetch.bind(root) : null;
  root.fetch = async function fetchFromDemo(url, options) {
    if (typeof url !== 'string' || !url.startsWith('/api/')) return realFetch(url, options);
    const { status, data } = await answer(url, options);
    return { ok: status >= 200 && status < 300, status, json: async () => data };
  };

  /** The event stream of app.js: the first thing a listener hears is the whole workspace. */
  root.EventSource = function DemoEvents() {
    const heard = {};
    const source = {
      onopen: null,
      onerror: null,
      addEventListener(type, fn) { heard[type] = (heard[type] || []).concat(fn); },
      deliver(type, frame) { (heard[type] || []).forEach((fn) => fn({ data: frame })); },
      close() { listeners = listeners.filter((other) => other !== source); workspace.setWatched(listeners.length > 0); },
    };
    setTimeout(() => {
      listeners = listeners.concat(source);
      if (source.onopen) source.onopen();
      source.deliver('snapshot', JSON.stringify(snapshot()));
    }, 0);
    return source;
  };
})(self);
