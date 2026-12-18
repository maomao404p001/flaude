/**
 * The columns beside Claude: a second and third view, asked for with a key (never by a sentence itself),
 * without going through Claude. One model runs at a time (two at once can make a machine lag).
 */
const { createSerialQueue } = require('./queue');
const { clip } = require('./rows');
const { readLimit, restNote } = require('./quota');

const RECENT_ITEMS = 6;
const RECENT_CHARS = 1500;
const NO_ANSWER = '沒有回答';
const WHY_CHARS = 240;

/** The text handed to the other models: latest baton, the last few exchanges, the sentence. */
function buildOtherPrompt({ baton, recent, sentence }) {
  const talk = (recent || []).slice(-RECENT_ITEMS)
    .map((item) => `【${item.who}】\n${clip(item.text, RECENT_CHARS)}`).join('\n\n');
  return [
    '你是第二意見。下面是使用者和 Claude 的對話片段，最後是使用者剛說的這一句。',
    '直接回答使用者；有不同意 Claude 的地方先講。用使用者這一句的語言回答，簡短。你只能讀，不能改任何東西。',
    baton ? `\n## 這場對話的接力棒（之前的摘要）\n${baton}` : '',
    talk ? `\n## 最近的對話\n${talk}` : '',
    `\n## 使用者這一句\n${sentence}`,
  ].filter(Boolean).join('\n');
}

const SAID_CHARS = 1500;
const ANSWER_CHARS = 6000;

/**
 * What the other models are asked when the person asks for their view (a key, never a sentence by itself):
 * of what is about to be said to Claude, or, with nothing typed, of Claude's last answer.
 * @param {{baton?:string, said?:string, answer?:string, draft?:string}} about the last exchange and what stands in the line
 */
function buildReviewPrompt({ baton, said, answer, draft }) {
  const talk = [said ? `【使用者】\n${clip(said, SAID_CHARS)}` : '', answer ? `【Claude】\n${clip(answer, ANSWER_CHARS)}` : ''].filter(Boolean).join('\n\n');
  return [
    '你是第二意見，看的是使用者和 Claude 的對話。',
    draft ? '使用者正準備對 Claude 說下面最後那段話。請看這樣說、這樣做有沒有問題。' : '請看 Claude 最後這個回答。',
    '先講你不同意的地方，和它漏掉的地方；每一點都附上檔案或事實當根據。不要複述已經說過的內容。',
    '沒有要補充的，就只回一行「沒有要補充的」。用使用者的語言，簡短。你只能讀，不能改任何東西。',
    baton ? `\n## 這場對話的接力棒（之前的摘要）\n${baton}` : '',
    talk ? `\n## 剛才的對話\n${talk}` : '',
    draft ? `\n## 使用者正準備對 Claude 說的話（還沒送出）\n${draft}` : '',
  ].filter(Boolean).join('\n');
}

/**
 * @param {{emit:(type:string, data:object)=>void, timeoutMs?:number, now?:()=>number, resting?:object, onRest?:(resting:object)=>void}} deps
 *   resting / onRest: which models are out of quota until when, as it was saved and where to save it
 * The models themselves arrive later through setModels(), once the machine has been looked at.
 */
function createOthers({ emit, timeoutMs, now = Date.now, resting: saved = {}, onRest = () => {} }) {
  const queue = createSerialQueue();
  let names = [];
  let run = () => Promise.resolve('');
  // conversation → model → column. '' is the conversation of a caller that only has one.
  let columns = {};
  // model → until when it is left alone, after it said it was out of quota
  let resting = { ...saved };
  const blank = (conv, name) => ({ conv, name, status: 'idle', text: '', forId: '' });
  const column = (conv, name) => (columns[conv] && columns[conv][name]) || blank(conv, name);

  function set(conv, name, patch) {
    if (!names.includes(name)) return;
    columns = { ...columns, [conv]: { ...columns[conv], [name]: { ...column(conv, name), ...patch } } };
    emit('other', columns[conv][name]);
  }

  /** @param {{names:string[], ask:Function}} models which models exist here and how to ask one */
  function setModels(models) {
    names = models.names.slice();
    run = models.ask;
    columns = Object.fromEntries(Object.entries(columns).map(([conv, cols]) => [conv,
      Object.fromEntries(names.filter((name) => cols[name]).map((name) => [name, cols[name]]))]));
  }

  /**
   * Ask every model one thing. What the same conversation asked before and is still waiting in line is
   * replaced by the newer one; whatever the conversation, one model runs at a time.
   */
  function ask({ conv = '', forId, sentence, recent, baton, cwd, only = '', prompt: given = '' }) {
    // A view asked for with the key comes with its own words (buildReviewPrompt); a look-up is built from its sentence.
    const prompt = given || buildOtherPrompt({ baton, recent, sentence });
    // `only`: one model by name (a look-up handed to it); otherwise every model is asked.
    names.filter((name) => !only || name === only).forEach((name) => {
      const rest = resting[name];
      if (rest && now() < rest.until) {
        set(conv, name, { status: 'resting', text: '', why: '', note: restNote(name, rest, now(), true), forId, since: now() });
        return;
      }
      set(conv, name, { status: 'waiting', text: '', why: '', note: '', forId, since: now() });
      queue.push(`${conv}:${name}`, async () => {
        if (column(conv, name).forId !== forId) return;
        set(conv, name, { status: 'running', since: now() });
        const job = timeoutMs ? { name, prompt, cwd, timeoutMs } : { name, prompt, cwd };
        const got = await Promise.resolve().then(() => run(job)).then((text) => ({ text: String(text || '') }),
          (err) => ({ text: '', why: clip(String((err && err.message) || ''), WHY_CHARS) }));
        // Out of quota is the model's own state, whatever sentence it was asked: remembered even if the person has moved on.
        const limit = got.text ? null : readLimit(got.why, now());
        if (limit) {
          // Rests that are over are not carried along.
          resting = Object.fromEntries(Object.entries({ ...resting, [name]: limit }).filter(([, rest]) => rest.until > now()));
          onRest(resting);
        }
        if (column(conv, name).forId !== forId) return; // the person has moved on to another sentence
        const note = limit ? restNote(name, limit, now(), false) : `${name} 這次沒回答`;
        set(conv, name, got.text ? { status: 'done', text: got.text, why: '' } : { status: 'none', text: NO_ANSWER, why: got.why || '', note });
      });
    });
  }

  /** A different conversation was opened: the old answers are about something else. */
  function clear(conv = '') {
    names.forEach((name) => set(conv, name, { status: 'idle', text: '', why: '', note: '', forId: '' }));
  }

  /** @returns {Object<string, object>} the columns of one conversation, by model */
  const snapshot = (conv = '') => Object.fromEntries(names.map((name) => [name, column(conv, name)]));

  /** Which models are out of quota, until when (ms); those whose rest is over are left out. */
  const rests = () => Object.fromEntries(Object.entries(resting).filter(([name, rest]) => names.includes(name) && rest.until > now()).map(([name, rest]) => [name, rest.until]));

  return { ask, setModels, clear, names: () => names, snapshot, rests, isRunning: queue.isRunning };
}

module.exports = { createOthers, buildOtherPrompt, buildReviewPrompt, NO_ANSWER };
