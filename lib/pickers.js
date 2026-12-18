/**
 * Commands that open a picker in the terminal. In `claude -p --input-format stream-json` (claude 2.1.346,
 * tried one by one on 2026-12-14) most answer "/x isn't available in this environment", `/model` with
 * nothing after it only names the model, and `/fast` says it is not available in the Agent SDK. Where Flaude
 * has its own way to the same thing, the tile answers in one line and nothing goes to claude; the rest go
 * as typed, and Claude Code says itself what does not work here. `/model` is answered here too: with a name
 * after it, the tile's next process is started on that model (lib/conversation.js).
 */
const WAYS = {
  permissions: () => '權限模式在這格的標題上：Shift+Tab 或點一下就換（自動／每次問／改檔不問／只規劃）。',
  resume: () => '要接回別的對話：Alt+U 打開清單，這台電腦的對話都在裡面，選一個說話或按 Enter 開成一格。',
  help: () => '按鍵在 ? 或 Alt+/。打 / 列出的是 Claude Code 在這裡能用的指令。',
  rewind: () => '這裡沒有倒回。最接近的是 Alt+B：把對話照現在的樣子分一場出來。',
  memory: () => '這裡沒有記憶選單：CLAUDE.md 和記憶檔請 Claude 讀或改，或自己打開檔案編輯。',
  theme: () => '配色在 Alt+T。',
  clear: () => '這裡不清除對話。要從頭開始就開一格新的（聊天 Alt+Enter，做事 Alt+Shift+Enter），這一格用 Alt+W 關掉，對話還留在清單裡。',
  model: ({ model }) => `${model ? `這格跑的是 ${String(model).replace(/^claude-/, '')}（標題上也有）。` : '說第一句之後，這格跑的模型會顯示在標題上。'}要換就打 /model 加名字，例如 /model opus（sonnet、haiku、fable 也可以），對話接著聊。`,
};
// A chat has no commands, but these are typed there all the same, and Claude Code only says it cannot.
const IN_CHAT = ['clear'];
// Listed by claude, but in this mode it only says it is not available: not offered in the / menu.
const CANNOT = ['fast'];

// What may follow /model: an alias or a full name, as lib/claude.js takes it.
const MODEL_NAME = /^[a-z][a-z0-9.-]{1,62}(\[1m\])?$/i;

/** `/model <name>`: the model asked for; '' when it is something else (`/model` alone is answered by ownAnswer). */
function modelAsked(text) {
  const said = /^\/model[ \t]+(\S+)$/.exec(String(text).trim());
  return said && MODEL_NAME.test(said[1]) ? said[1].toLowerCase() : '';
}

// A limit of one model only ("You've hit your Fable limit · resets Dec 22, 7pm …"): the tile goes on with another.
const LIMITED = /hit your (\w+) limit(?:\s*·\s*resets ([^(\n]+?)\s*(?:\(|$))?/i;
const FAMILIES = ['fable', 'mythos', 'opus', 'sonnet', 'haiku'];
const HOP_TO = 'opus';

/**
 * The round ended on the limit of the model the tile runs: the model to go on with and what to say; null when it
 * is anything else (the whole subscription spent, another model's limit, or the tile on that model already).
 * @param {string} text the round's error  @param {string} model the model the tile runs
 */
function limitHop(text, model) {
  const said = LIMITED.exec(String(text || ''));
  const family = said ? said[1].toLowerCase() : '';
  const running = String(model || '').toLowerCase();
  if (!FAMILIES.includes(family) || !running.includes(family) || running.includes(HOP_TO)) return null;
  const name = family[0].toUpperCase() + family.slice(1);
  const back = said[2] ? `（${said[2].trim()} 恢復）` : '';
  return { model: HOP_TO, says: `${name} 的額度用完了${back}，這格改用 ${HOP_TO}，同一句再送一次。之後要換回來打 /model ${family}。` };
}

/**
 * @param {string} text what was typed in a tile  @param {{model?:string, chat?:boolean}} tile
 * @returns {string|null} the line the tile answers with, or null when it goes to claude
 */
function ownAnswer(text, tile) {
  const said = /^\/([a-z-]+)(?:[ \t]+[^\n]*)?$/.exec(String(text).trim());
  const way = said && (!(tile && tile.chat) || IN_CHAT.includes(said[1])) ? WAYS[said[1]] : null;
  return way ? way(tile || {}) : null;
}

/** What the / menu offers: claude's list without what cannot work in this mode. */
const menuCommands = (commands) => commands.filter((one) => !CANNOT.includes(one.name));

module.exports = { ownAnswer, menuCommands, modelAsked, limitHop };
