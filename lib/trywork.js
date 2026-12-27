/**
 * 打勾就去做. A work conversation is asked, out of sight, what it has not done yet; the person ticks some of it;
 * each ticked thing is done by a conversation of its own in a copy of the project (lib/tries.js), with nobody
 * beside it, and comes back as a line of the day (lib/today.js) to be taken or dropped. Nothing reaches the
 * project until it is taken.
 *
 * Each begins fresh, with the few lines written for it, not as a fork of the whole talk: a fork remembers the
 * project's own folder by its full path, and would carry everything once more for every thing ticked.
 */
const { clip } = require('./rows');
const { plain } = require('../public/preview.js');
const { saidOf } = require('./said');

const PICKS_MAX = 6;
const TITLE_MAX = 80;
const BRIEF_MAX = 2000;
const REST_MS = 20000;
const FILES_SHOWN = 12;
// How often one press of 收下 may send it back to be brought together, should the project move on again meanwhile.
const MERGES_MAX = 3;
const DOING_MAX = 60;
const COMMANDS = ['Bash', 'PowerShell'];

const LIST_PROMPT = `（Flaude 代問，你的回答不會出現在對話裡。不要用任何工具。）
列出這場對話談過、還沒做、現在就能動手的事，最多 ${PICKS_MAX} 件。每件會交給一個沒看過這場對話的 Claude，在這個專案的一份副本裡各自做完，所以：
- 互相依賴的併成一件；會改到同一段程式的也併成一件。
- 要使用者先決定、要花錢、只是部署或重啟的，不要列。
每件這樣寫，不要寫別的：
- 標題（一句話，說做完會有什麼，40 字以內）
  交代：要做什麼、已經決定好的事、使用者在意的地方、相關的檔案（用相對專案根目錄的路徑）、怎樣算做完。
一件都沒有就只回：沒有`;

const BRIEF = /^\s*交代[:：]\s*/;

/**
 * @returns {Array<{text:string, brief:string}>} what the conversation listed: a `- ` at the line's start begins one, the rest until
 *   the next is its brief. Where briefs are given, only a line with one under it begins a thing: the others are steps inside a brief.
 */
function picksOf(answer) {
  const lines = String(answer || '').split('\n');
  const briefed = lines.some((line) => BRIEF.test(line));
  const begins = (i) => !briefed || BRIEF.test(lines.slice(i + 1).find((line) => line.trim()) || '');
  const found = lines.reduce((all, line, i) => {
    const head = /^(?:[-*•]|\d+[.)])\s+(.*)$/.exec(line);
    if (head && begins(i)) return all.concat({ text: head[1].replace(/[*`]/g, '').trim(), brief: '' });
    if (all.length === 0) return all;
    const last = all[all.length - 1];
    return all.slice(0, -1).concat({ ...last, brief: `${last.brief}\n${line.trim()}`.trim() });
  }, []);
  return found.filter((one) => one.text).slice(0, PICKS_MAX)
    .map((one) => ({ text: clip(one.text, TITLE_MAX), brief: clip(one.brief.replace(BRIEF, ''), BRIEF_MAX) }));
}

/** The first sentence of the conversation that does one of them. */
const trySentence = (pick, one, said = '') => `（自己做完、之後才驗收的一件事）
要做的：${pick.text}${pick.brief ? `\n交代：${pick.brief}` : ''}
${said ? `\n這件事是從一場還在進行的對話分出來的。那場對話到目前說過的話如下（工具和它們印的東西沒帶，要看檔案就自己讀）：\n<說過的話>\n${said}\n</說過的話>\n` : ''}
你在這個專案的一份獨立副本裡：${one.cwd}
- 只改這個資料夾裡的檔案。原本的專案在 ${one.root}，使用者正在用，不要改它，也不要在那裡跑會寫檔的指令。
- 副本沒有 node_modules、.env 這類沒進 git 的東西。需要就自己裝；裝不了就寫在最後。
- 現在沒有人在旁邊：不要停下來問，選穩當的做法，把你替他決定的事寫下來。
- 不要 push、部署、重啟正在跑的服務、刪資料、改線上資料庫或花錢。做完需要這些的話，列在最後「要你按的」。這一條優先於你平常的規則。
- 做完自己驗證：跑測試；有畫面的話開起來用 mcp__flaude__Look 看一次，你開的伺服器記得關掉。不用 commit，他收下時會處理。
- 最後的回覆第一段就是結論：做好了什麼、有沒有驗證過。
- 回覆的最後一行單獨寫「標題：」加一句 commit 標題：照這個專案 git log 的寫法，說做好了什麼，60 字以內，不要照抄上面那句話。`;

/** The commit's title as the conversation that did the work put it, its latest; '' when it gave none. */
function titleOf(items) {
  const given = items.filter((item) => item.kind === 'text').map((item) => /^\s*\**標題\**[:：]\**\s*(.+?)\s*$/m.exec(String(item.text))).filter(Boolean).pop();
  return given ? clip(given[1].replace(/^[`「*]+|[`」*]+$/g, ''), TITLE_MAX) : '';
}

const ONLINE = /^\s*\**上線結果\**[:：]\**\s*成功/m;
const SAID = /^\s*\**上線結果\**[:：]/m;
const shipSentence = (commits) => `把收下的改動上線（我按了「上線」，這就是我的同意，不用再問）。收下的是：${commits.join('、')}
1. 看 git status 和現在的分支。收下的 commit 不在這個分支上，或這個分支不是平常上線的那個，就停下來告訴我，不要推。
   還有別的 commit 沒推的話會一起上去，在結論裡列出來。沒 commit 的不要動，也不要帶進去。
2. 有測試就先跑。紅的就停下來，不推，告訴我哪裡壞了。
3. git push（不要 force）。遠端有新的 commit 就先合併好再推。
4. 照這個專案平常的方式部署：先看它的 CLAUDE.md、.repo、README 和部署設定。有的推了就會自己部署，有的要另外下指令。找不到部署方式就只推，並說明。
5. 到網站上確認真的是新版。
第一段說結論：上線了沒、網址是什麼。最後一行單獨寫「上線結果：成功」或「上線結果：沒成功」。`;

const behindSentence = (next) => `使用者要收下這份改動，但原本的專案在你做的時候，同一個地方也改過了。請在這個副本裡：
1. 把你的改動 commit（git add -A 再 git commit）。
2. git merge ${next}（這是專案現在的樣子，已經在同一個 git 裡，不用 fetch）。
3. 解掉衝突：他改的和你改的都要留著；真的不能並存就照他的，並說明。解完 commit，再跑一次測試。
第一段說結論：可以收了沒、衝突怎麼解的。`;

/**
 * The test run a line may show: the last one seen, while it still says how things stand. A red one with anything
 * run or changed after it may be the red before the green; a green one with a file edited after it is of the code before.
 */
function runOf(items) {
  const tools = items.filter((item) => item.kind === 'tool');
  const at = tools.map((item) => Boolean(item.run)).lastIndexOf(true);
  if (at === -1) return null;
  const after = tools.slice(at + 1);
  const { passed, failed } = tools[at].run;
  const stale = failed ? after.some((item) => item.diff || COMMANDS.includes(item.name)) : after.some((item) => item.diff);
  return stale ? null : { passed, failed };
}

const NESTED = { error: '這裡已經是一份副本：先把它收下或退掉，再從原本的專案挑' };

/** @param {{workspace:object, today:object, tries:object}} deps */
function createTrywork({ workspace, today, tries, restMs = REST_MS }) {
  // Lines being taken or dropped right now: a second press does nothing twice.
  let busy = {};
  // What Enter sent to a copy, whole and with its pictures, by its card: 改排隊 says it again as it was.
  // Not kept over a restart: then the card's words are said, without pictures.
  let routedWords = {};

  /** What this conversation has not done yet, put into its thread as a card to tick. */
  async function list(id) {
    const now = workspace.summary(id);
    if (!now) return { error: '找不到這場對話', missing: true };
    if (now.chat) return { error: '聊天沒有專案可以動手。先按 Alt+G 帶去專案，再挑' };
    if (tries.settingsFor(workspace.workFolder(id))) return NESTED;
    const answer = await workspace.askAside(id, { prompt: LIST_PROMPT, verb: '挑', first: '先做幾句，再挑還沒做的' });
    if (answer.error) return answer;
    const picks = picksOf(answer.text);
    if (picks.length === 0) return { error: '它說沒有還沒做、現在就能動手的事' };
    return { ok: true, item: workspace.thread.card(id, { picks }) };
  }

  // One copy at a time: each is made from the same repository, and ideas come faster than git makes them.
  let making = Promise.resolve();
  function copyOf(cwd) {
    const made = making.then(() => tries.start(cwd));
    making = made.catch(() => undefined);
    return made;
  }

  /**
   * One thing: a copy, a conversation in it, a line of the day.
   * @param {()=>object} cardOf where it is followed (the card and its place on it), asked once the copy is there
   */
  async function setOff(pick, cwd, cardOf, images = [], said = '') {
    const one = await copyOf(cwd);
    if (one.error) return one;
    const from = cardOf();
    const conv = workspace.startKept({ cwd: one.cwd, title: pick.text }, { text: trySentence(pick, one, said), ...(images.length ? { images } : {}) });
    const { ok, ...held } = one;
    const line = today.adopt({ text: pick.text, conv, where: '副本', tried: { ...held, from } });
    show(from, { s: 'work' });
    return { line, item: from.item };
  }

  /**
   * Ctrl+Enter: what was just typed is done in a copy now, whatever the tile is in the middle of; a card there follows it.
   * withTalk: sent there by Enter while the tile was at work (public/route.js), so it goes with what was said (lib/said.js).
   */
  async function idea(id, { text, images = [], withTalk = false }) {
    const now = workspace.summary(id);
    if (!now) return { error: '找不到這場對話', missing: true };
    if (now.chat) return { error: '聊天沒有專案可以動手。先按 Alt+G 帶去專案' };
    const cwd = workspace.workFolder(id);
    if (!cwd) return { error: '這場對話沒有專案' };
    if (tries.settingsFor(cwd)) return NESTED;
    // What is typed is often a pasted answer: its name is the first line's words, without the marks of markdown.
    const first = text.trim().split('\n')[0];
    const title = clip(plain(first) || first, TITLE_MAX);
    const pick = { text: title, brief: title === text.trim() ? '' : text.trim() };
    // Its Claude is given all of it; the card, which shows two lines, the beginning.
    const shown = { ...pick, brief: clip(pick.brief, BRIEF_MAX) };
    const said = withTalk ? saidOf(workspace.thread.items(id)) : '';
    let madeItem = '';
    const made = await setOff(pick, cwd, () => ({ conv: id, item: (madeItem = workspace.thread.card(id, { picks: [shown], sent: [0], ...(withTalk ? { routed: true } : {}) })), i: 0 }), images, said);
    if (withTalk && madeItem) routedWords = { ...routedWords, [madeItem]: { text, images } };
    return made.error ? made : { ok: true, item: made.item };
  }

  /**
   * How one ticked thing stands, written onto the card it was ticked on: the tile that sent it off sees it at work,
   * back, taken or dropped without going to 今天. Nothing is written when nothing changed.
   * @param {{conv:string, item:string, i:number}} [from]  @param {{s:'work'|'merge'|'ready'|'kept'|'dropped', doing?:string, made?:string}} now
   */
  function show(from, now) {
    if (from && (now.s === 'kept' || now.s === 'dropped')) { const { [from.item]: done, ...left } = routedWords; routedWords = left; }
    const card = from ? workspace.thread.item(from.conv, from.item) : null;
    if (!card || !Array.isArray(card.picks)) return;
    const states = card.states || {};
    const next = { ...(states[from.i] && states[from.i].s === now.s ? states[from.i] : {}), ...now };
    if (JSON.stringify(states[from.i] || null) === JSON.stringify(next)) return;
    workspace.thread.patch(from.conv, from.item, { states: { ...states, [from.i]: next } });
  }

  /** @param {string} item the card in the thread  @param {number[]} chosen which of its things */
  async function go(id, item, chosen) {
    const card = workspace.thread.item(id, item);
    if (!card || !Array.isArray(card.picks)) return { error: '找不到這張清單', missing: true };
    if (card.sent) return { error: '這張清單已經出發了' };
    const cwd = workspace.workFolder(id);
    if (!cwd) return { error: '這場對話沒有專案' };
    if (tries.settingsFor(cwd)) return NESTED;
    const ticked = card.picks.map((pick, i) => i).filter((i) => chosen.includes(i));
    if (ticked.length === 0) return { error: '先勾要做的' };
    workspace.thread.patch(id, item, { sent: ticked });
    let begun = 0;
    for (const i of ticked) {
      const made = await setOff(card.picks[i], cwd, () => ({ conv: id, item, i }));
      if (made.error) {
        workspace.thread.patch(id, item, { sent: begun ? ticked.slice(0, begun) : null });
        return { error: begun ? `${made.error}（前面 ${begun} 件已經出發）` : made.error };
      }
      begun += 1;
    }
    return { ok: true, n: begun };
  }

  /** What came back, read off the copy and its conversation, kept on the line for the board. */
  async function measure(line) {
    const found = await tries.changes(line.tried);
    if (!found) return;
    const items = workspace.items(line.convs[0].id) || [];
    const run = runOf(items);
    const look = items.filter((item) => item.html && Array.isArray(item.html.shots) && item.html.shots.length).pop();
    today.patchTried(line.id, { result: { files: found.files.slice(0, FILES_SHOWN), n: found.files.length, added: found.added, removed: found.removed,
      ...(run || {}), ...(look ? { shot: look.html.shots[0].id } : {}) } });
    if (!atWork(line.convs[0].id)) show(line.tried.from, { s: 'ready', made: `${found.files.length} 個檔` });
  }

  /** A step of a copy's conversation (a file read or changed, a command run): its card says which, and how many so far. */
  function onStep(data) {
    const step = data && data.item;
    // The same step comes by again when its result is in: counted once, as it begins.
    if (!step || step.kind !== 'tool' || !step.name || 'result' in step) return;
    const line = today.triedBy(data.conv);
    const from = line && line.tried.from;
    const card = from ? workspace.thread.item(from.conv, from.item) : null;
    if (!card) return;
    const was = (card.states || {})[from.i] || {};
    show(from, { s: line.tried.taking ? 'merge' : 'work', doing: clip(`${step.name} ${String(step.summary || '').split('\n')[0]}`.trim(), DOING_MAX), n: (['work', 'merge'].includes(was.s) && was.n ? was.n : 0) + 1 });
  }

  /** The cards of a conversation with something taken that is not online yet. */
  const liveCards = (id) => (workspace.items(id) || []).filter((item) => Array.isArray(item.picks) && Object.values(item.states || {}).some((state) => state.live));
  /** @param {'no'|'going'|'again'|''} live how all of them stand now: not online, being put there, pushed but not online, done with */
  function setLive(id, live) {
    liveCards(id).forEach((card) => workspace.thread.patch(id, card.id, { states: Object.fromEntries(Object.entries(card.states)
      .map(([i, { live: was, ...state }]) => [i, was && live ? { ...state, live } : state])) }));
  }
  const waitingLive = (id) => liveCards(id).flatMap((card) => Object.values(card.states)).filter((state) => state.live);

  /**
   * A round of the conversation that took something ended. Put online by that round's own word, or pushed by some other
   * way, it is done with; asked for and not said to be online, it can be asked for again.
   */
  async function settleLive(id) {
    const waiting = waitingLive(id);
    if (waiting.length === 0) return;
    const last = (workspace.items(id) || []).filter((item) => item.kind === 'text').pop();
    const online = Boolean(last) && ONLINE.test(last.text);
    const said = Boolean(last) && SAID.test(last.text);
    const left = await tries.unpushed(workspace.workFolder(id));
    // 上線 may still wait its turn, or have begun meanwhile: its own end is looked at then.
    if (atWork(id)) return;
    if (left) { setLive(id, 'no'); return; }
    const failed = !online && (said || waiting.some((state) => state.live === 'again'));
    setLive(id, failed ? 'again' : '');
  }

  /** 上線: pushed and deployed the way this project does it, by the tile's own conversation, which knows the person's rules. */
  async function ship(id) {
    const waiting = waitingLive(id);
    if (waiting.length === 0 || waiting.some((state) => state.live === 'going')) return { error: '沒有收下了還沒上線的' };
    setLive(id, 'going');
    const asked = await workspace.send(id, { text: shipSentence(waiting.map((state) => state.commit).filter(Boolean)) });
    if (!asked || !asked.error) return { ok: true };
    setLive(id, 'no');
    return asked;
  }

  let working = {};
  /** A turn of a copy's conversation ended: the board gets its numbers. */
  function onEvent(type, data) {
    if (type === 'item') { onStep(data); return; }
    if (type !== 'conv' || !data || !data.id) return;
    const was = working[data.id];
    working = { ...working, [data.id]: Boolean(data.mode && data.mode !== 'idle') };
    const line = today.triedBy(data.id);
    if (!line) { if (was && !working[data.id]) settleLive(data.id).catch(() => undefined); return; }
    const { taking } = line.tried;
    if (working[data.id]) { show(line.tried.from, { s: taking ? 'merge' : 'work' }); return; }
    if (was && taking) { finish(line).catch(() => undefined); return; }
    if (!taking) show(line.tried.from, { s: 'ready' });
    if (was) measure(line).catch(() => undefined);
  }

  /** The line, its one conversation and whether something can be done with it now. */
  function ready(lineId) {
    const line = today.line(lineId);
    if (!line || !line.tried) return { error: '找不到這一條', missing: true };
    if (line.tried.ended || busy[lineId]) return { error: '這一條已經處理過了' };
    return { line, conv: line.convs[0].id };
  }

  async function alone(lineId, job) {
    busy = { ...busy, [lineId]: true };
    try { return await job(); } finally { busy = { ...busy, [lineId]: false }; }
  }

  const atWork = (conv) => { const now = workspace.summary(conv); return Boolean(now) && (now.mode !== 'idle' || now.queued > 0); };

  /**
   * Its claude is let go, whatever it is in the middle of stopped first: its folder is about to go.
   * @returns {Promise<boolean>} false when it would not stop: its folder is then not to be touched
   */
  async function letGo(conv) {
    for (const end = Date.now() + restMs; atWork(conv) && Date.now() < end;) {
      workspace.stop(conv);
      await new Promise((resolve) => { setTimeout(resolve, 200); });
    }
    if (atWork(conv)) return false;
    workspace.rest(conv);
    return true;
  }

  /** 收下: into the project, or, when the project has moved on in the same place, back to its conversation to be brought together. */
  async function keep(lineId) {
    const { line, conv, ...trouble } = ready(lineId);
    if (trouble.error) return trouble;
    const row = workspace.summary(conv);
    if (atWork(conv)) return { error: '它還在做，做完再收' };
    return alone(lineId, async () => {
      const done = await tries.keep(line.tried, titleOf(workspace.items(conv) || []) || line.text, () => !atWork(conv));
      if (done.error) return done;
      if (done.behind) {
        if (!row) return { error: '專案在同一個地方也改過，套不進去，而那場對話不在了。專案沒有動' };
        const taking = (line.tried.taking || 0) + 1;
        if (taking > MERGES_MAX) return { error: '專案一直在同一個地方改，合併了幾次都追不上。專案沒有動' };
        today.patchTried(lineId, { next: done.next, taking });
        show(line.tried.from, { s: 'merge' });
        const asked = await workspace.send(conv, { text: behindSentence(done.next) });
        if (asked && asked.error) {
          today.patchTried(lineId, { taking: 0 });
          show(line.tried.from, { s: 'ready' });
          return { error: `專案在同一個地方也改過，要請它合併，但沒送到：${asked.error}` };
        }
        return { ok: true, behind: true, says: '專案在同一個地方也改過，它正在把兩邊合起來，好了會自己收下' };
      }
      const says = done.files === 0 ? '它沒有改任何檔案，這一條收掉了' : done.commit ? `收下了 · ${done.files} 個檔 · commit ${done.commit}（沒有 push）` : `收下了 · ${done.files} 個檔 · ${done.why}`;
      // Marked first: should Flaude stop before the folder is gone, the next start knows it can go.
      tries.mark(line.tried);
      today.endTried(lineId, { ended: 'kept', commit: done.commit });
      const waits = Boolean(done.commit) && await tries.unpushed(line.tried.root) > 0;
      show(line.tried.from, { s: 'kept', ...(waits ? { live: 'no', commit: done.commit } : {}) });
      if (row) workspace.thread.note(conv, says);
      // The folder goes once its claude has let go of it; nobody has to wait for that.
      letGo(conv).then((free) => (free ? tries.remove(line.tried) : undefined)).catch(() => undefined);
      return { ok: true, says };
    });
  }

  /**
   * The person said 收下 and it was sent back to be brought together with the project: once it is, it goes in without
   * being asked again. Only when its round ended with an answer (not stopped, not failed), the merge is really in the
   * copy, and the last test run seen was not red, whatever was run after it: else it waits for the person, as before.
   */
  async function finish(line) {
    const { id } = line;
    const merged = await tries.merged(line.tried);
    const items = workspace.items(line.convs[0].id) || [];
    const ran = items.filter((item) => item.run).pop();
    const failed = ran ? ran.run.failed : 0;
    const answered = items.length > 0 && items[items.length - 1].kind === 'text';
    // When it stops short it says which step: the person decides differently on each.
    const why = !merged ? '兩邊還沒合在一起（副本裡沒有那次合併），還沒收' : !answered ? '合併那一輪沒有答完（被停下或出錯），還沒收' : `合併好了，但有 ${failed} 個測試沒過，還沒收`;
    const done = merged && answered && !failed ? await keep(id) : { error: why };
    if (done.behind) return;
    const from = line.tried.from;
    if (from) workspace.thread.note(from.conv, `${line.text}：${done.error || done.says}`);
    if (!done.error) return;
    today.patchTried(id, { taking: 0 });
    show(from, { s: 'ready' });
    await measure(today.line(id));
  }

  /** 收下 from the tile that sent it off: the thing at that place on that card. */
  async function take(id, item, i) {
    const line = today.tried().find(({ tried: { from } }) => from && from.conv === id && from.item === item && from.i === i);
    return line ? keep(line.id) : { error: '找不到這一件，可能已經處理過了', missing: true };
  }

  /** 改去副本做: a sentence waiting its turn in the tile is taken back and done in a copy now, with what was said. */
  async function move(id, item) {
    const now = workspace.summary(id);
    if (!now) return { error: '找不到這場對話', missing: true };
    if (now.chat) return { error: '聊天沒有專案可以動手' };
    const cwd = workspace.workFolder(id);
    if (!cwd || tries.settingsFor(cwd)) return NESTED;
    const back = workspace.thread.takeBack(id, item);
    if (!back) return { error: '這句已經開始做了，換不了', missing: true };
    const made = await idea(id, { text: back.text, images: back.images || [], withTalk: true });
    // The copy could not be made: the sentence goes back in line, not lost.
    if (made.error) await workspace.send(id, { text: back.text, images: back.images || [] });
    return made;
  }

  /** 改排隊: a copy Enter sent off is dropped, and its sentence is said in the tile instead, after what it is doing. */
  async function back(id, item) {
    const card = workspace.thread.item(id, item);
    if (!card || !card.routed || !Array.isArray(card.picks)) return { error: '找不到這一件', missing: true };
    const line = today.tried().find(({ tried: { from } }) => from && from.conv === id && from.item === item);
    if (!line) return { error: '副本還在開，等一下再按', missing: true };
    // Read before the drop: a dropped copy's words are let go.
    const kept = routedWords[item];
    const dropped = await drop(line.id);
    if (dropped.error) return dropped;
    const pick = card.picks[0];
    const said = await workspace.send(id, kept || { text: pick.brief || pick.text });
    return said && said.error ? { error: `副本退掉了，但這句沒排進去：${said.error}` } : { ok: true };
  }

  /** 退: the copy goes, the project was never touched. */
  async function drop(lineId) {
    const { line, conv, ...trouble } = ready(lineId);
    if (trouble.error) return trouble;
    return alone(lineId, async () => {
      if (!await letGo(conv)) return { error: '它停不下來，還沒退。等一下再按一次' };
      const done = await tries.drop(line.tried);
      if (workspace.summary(conv)) workspace.thread.note(conv, '退掉了 · 專案沒有動過');
      today.endTried(lineId, { ended: 'dropped' });
      show(line.tried.from, { s: 'dropped' });
      if (done.left) return { ok: true, says: `退掉了，專案沒有動過。副本裡有整理不出來的改動，所以資料夾留著：${done.left}` };
      return { ok: true, says: done.patch ? `退掉了，專案沒有動過。改動留了一份：${done.patch}` : '退掉了，專案沒有動過' };
    });
  }

  /** At the start: folders that could not go last time, and the numbers of what was finished meanwhile. */
  function begin() {
    tries.sweep().catch(() => undefined);
    // One that was being brought together when Flaude stopped waits for the person.
    today.tried().filter((line) => line.tried.taking && !atWork(line.convs[0].id)).forEach((line) => { today.patchTried(line.id, { taking: 0 }); show(line.tried.from, { s: 'ready' }); });
    today.tried().filter((line) => !line.tried.result).forEach((line) => measure(line).catch(() => undefined));
  }

  return { list, go, idea, move, back, take, ship, keep, drop, onEvent, begin };
}

module.exports = { createTrywork, picksOf, runOf, trySentence, behindSentence, shipSentence, LIST_PROMPT, PICKS_MAX };
