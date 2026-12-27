/**
 * 帶去做事: a chat is where thinking is cheap, a work conversation is where things get done but every
 * sentence costs ten times as much. So the talk stays in the chat, and only its conclusion goes over:
 * the chat is asked, out of sight, to write a short handoff, and that is the first sentence of a new
 * work conversation in the project. The relay's baton, pointed at another conversation.
 */
const HANDOFF_PROMPT = [
  '（這一句是 Flaude 自動送的，不是使用者說的。）使用者要把這場聊天的結論帶到一個專案資料夾裡動手做。',
  '請寫一段交接，給在那個資料夾裡做事的 Claude 看。它沒看過這場聊天，只會看到你寫的這一段：',
  '1. 要做什麼（一句話）',
  '2. 已經決定的事，和為什麼',
  '3. 具體要做的步驟',
  '4. 還沒決定、動手前要先問使用者的',
  '400 字以內，純文字，直接寫交接內容，不要開場白。不要用任何工具。',
].join('\n');

/**
 * 帶去聊, the other way: a work conversation is where every sentence is dear, so the direction is talked
 * over in a lean chat that knows only what the work wrote about itself. The chat sees no folder, no
 * rules and no tools of the project: the handoff has to stand on its own.
 */
const TALK_PROMPT = [
  '（這一句是 Flaude 自動送的，不是使用者說的。）使用者想先停下來，到旁邊一場輕量的聊天裡討論方向，再回來繼續。',
  '請寫一段現況，給那場聊天裡的 Claude 看。它沒看過這場對話，也看不到這個專案的檔案、規則和工具，只會看到你寫的這一段，所以要自己說得完整：',
  '1. 這裡在做什麼，為了什麼（一兩句，專案是什麼也說一下）',
  '2. 現在做到哪裡：做完的、還沒做的',
  '3. 卡住的地方，或要使用者決定的問題，連同你看到的選項和各自的代價',
  '需要看的程式或設定，把關鍵的幾行直接貼進去，不要只寫檔名。',
  '500 字以內，純文字，直接寫內容，不要開場白。不要用任何工具。',
].join('\n');

/** Asked of that chat when its conclusion goes back to the work it came from. */
const BACK_PROMPT = [
  '（這一句是 Flaude 自動送的，不是使用者說的。）使用者要把這場聊天的結論帶回原本那場做事的對話，讓它接著做。',
  '請寫一段給那邊的 Claude 看。它知道自己做到哪裡，但沒看過這場聊天：',
  '1. 決定了什麼，和為什麼',
  '2. 接下來要它做的事',
  '3. 還沒決定、動手前要先問使用者的',
  '400 字以內，純文字，直接寫內容，不要開場白。不要用任何工具。',
].join('\n');

const MIN_CHARS = 20;

/** The first sentence of the chat a work conversation is talked over in. */
function talkSentence(from, text) {
  return `（從做事的對話「${from}」帶過來討論的現況。你看不到那個專案，只有下面這一段。先用一段話說你的看法，再問我要往哪裡走。）\n\n${text}`;
}

/** What goes back into the work conversation. */
function backSentence(text) {
  return `（在旁邊的聊天裡討論完，帶回來的結論）\n\n${text}`;
}

/** The first sentence of the work conversation: the person sees it, so it says where it came from. */
function handoffSentence(from, text) {
  return `（從聊天「${from}」帶過來的交接）\n\n${text}`;
}

const { offerOf } = require('../public/offer');

/** What the chat wrote, or '' when it is not something to act on. The 帶去做事 line is a button, never carried. */
function usable(text) {
  const offer = offerOf(text);
  const clean = String(offer ? offer.body : text || '').trim();
  return clean.length >= MIN_CHARS ? clean : '';
}

// The longest name a conversation is given.
const NAME_MAX = 40;

// What forks, handovers and carries added at a name's end: 「 ⑂」, 「 · 交辦」 (or cut to 「 · 交…」), 「（做事：shop）」.
const ADDED = /(?:\s*⑂|\s*·\s*交辦?…?|（做事(?:：[^（）]*)?）|…)$/u;

/** A name with all that taken off, so the third handover is not 「x ⑂ ⑂ · 交辦 · 交辦 · 交…」: each adds its mark once. */
function bareName(name) {
  let now = String(name || '').trim();
  for (;;) {
    const next = now.replace(ADDED, '').trim();
    if (next === now || !next) return now;
    now = next;
  }
}

/**
 * A work tile carried from a chat is named by its project and where it came from, so in the list it is not a
 * second row with the chat's own name: "shop · 從「首頁要不要加快取」帶來", the chat's name cut to fit.
 */
function carriedName(project, chatName) {
  // The chat's name first, so it is found by the words it was talked over in; the note after it says this one is
  // the work, and where.
  const room = Math.max(6, NAME_MAX - project.length - 6);
  const bare = bareName(chatName);
  const said = bare.length > room ? `${bare.slice(0, room - 1)}…` : bare;
  return said ? `${said}（做事：${project}）` : `${project}（做事）`;
}

module.exports = { bareName, carriedName, NAME_MAX, HANDOFF_PROMPT, TALK_PROMPT, BACK_PROMPT, handoffSentence, talkSentence, backSentence, usable };
