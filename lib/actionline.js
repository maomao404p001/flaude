/**
 * Whether a sentence typed into a work tile's line is a kept action that can be run as it stands, with no turn.
 * The person never chooses between "an action" and "ask Claude": this does, and it is strict, because the two
 * mistakes are not alike. A sentence sent to Claude that an action could have done costs one turn. An action run
 * that was not what was meant changes files nobody asked to change. So everything that is not plainly one
 * action with every blank filled goes to Claude: a question, a "don't", two things asked at once, a thing
 * pointed at, an opinion asked for, words the action knows nothing about, a second action nearly as likely.
 * The matching itself is a plain comparison of text (lib/actionsay.js); no model, no network.
 */
const say = require('./actionsay.js');

const MAX_LENGTH = 60;
// How sure the match must be, and how far ahead of the next one.
const SURE = 0.5;
const AHEAD = 0.2;

const ASKS = /[?？]|嗎|呢\s*[。.!！]*$|為什麼|為何|怎麼|怎樣|如何|什麼|甚麼|哪|是不是|是否|能不能|可不可以|可以嗎|有沒有|會不會|要不要|多少|幾個|幾種|\b(why|how|what|which|where|when|is it|can you|could you|should)\b/i;
const DENIES = /不要|不用|不必|不能|不可|不想|不該|不應|不是|不准|別|勿|沒有要|先不|取消|還原|復原|撤銷|\b(don'?t|do not|never|undo|revert|no)\b/i;
// More than one thing asked, or one thing that depends on another.
const SEVERAL = /然後|接著|之後|以後|並且|而且|順便|還有|另外|同時|以及|跟著|再(?!大|小|放大|縮小|加大|調大|調小)|如果|要是|除非|除了|只有|所有的?頁|\b(and|then|also|if|unless|except)\b/i;
// A thing only someone who has read the project, or the conversation, can find.
const POINTS = /這個|那個|這些|那些|這裡|那裡|這邊|那邊|這次|上次|剛剛|剛才|上面|下面|它|他們|一樣|同樣|照舊|\b(this|that|it|same)\b/i;
// A judgement is asked for, or left open.
const WEIGHS = /一點點|一些些|稍微|有點|略微|很多|非常|超級|好看|適合|好一點|更好|覺得|建議|試試|試看|看看|想想|隨便|差不多|之類|或是|或者|還是|大概|可能|應該|想要.*感覺|\b(maybe|better|nicer|try|or)\b/i;
// Something is said to be so, not asked for: 「--accent 是紅色」, 「主色已經換成紅色了」, 「圓角太大」.
const STATES = /是|現在|目前|原本|本來|已經|曾經|太|了\s*[。.!！]*$|\b(is|was|are|already|too)\b/i;
// A request says what to do. Without such a word a sentence is values and names, and those are not a request.
const DOES = /換|改|加|增|放大|縮小|大一點|小一點|大一些|小一些|調|設|變|乘|開|建|做|刪|移|拿掉|\b(change|set|make|add|replace|rename|swap|bigger|smaller|larger|scale|create|new)\b/i;
const BREAKS = /[，,；;\n]|。.*\S/;

/** Why a sentence is not one plain request, in a word; '' when it could be. */
function notPlain(text) {
  if (/^[!/]/.test(text)) return 'a command';
  if (text.length > MAX_LENGTH || /\n/.test(text)) return 'long';
  if (ASKS.test(text)) return 'a question';
  if (DENIES.test(text)) return 'a refusal';
  if (SEVERAL.test(text)) return 'several things';
  if (POINTS.test(text)) return 'points at something';
  if (WEIGHS.test(text)) return 'asks for judgement';
  if (STATES.test(text)) return 'says how things are';
  if (!DOES.test(text)) return 'does not say what to do';
  return '';
}

// The words of asking itself, which belong to no action: 把…換成…, 幫我, 請, 再.
const GLUE = ['幫我', '麻煩', '一下', '把', '將', '請', '幫', '再', '的', '成', '為', '我', '要', '想', '給', '上', '掉'];
// The kinds of doing. A sentence that asks to change something is not asking an action that only adds: 「頁尾版權改成…」 is not 「加一個頁尾」.
const KINDS = [/改|換|變|change|replace|swap|rename|\bset\b|\bmake\b/, /加|增|開|建|做|\badd\b|create|\bnew\b/, /刪|移|拿|去掉|remove|delete/, /放大|縮小|乘|調|設|scale|bigger|smaller|larger/];
const kindsOf = (text) => KINDS.map((kind) => kind.test(text));
const GLUE_WORDS = new Set(['please', 'change', 'set', 'make', 'replace', 'to', 'with', 'the', 'a', 'by', 'from', 'into']);

/**
 * The words an action has been asked for with: its own, its blanks' hints, and the earlier sentences that led to
 * it. What its description says it leaves alone (「檔名不動」) is not a way of asking for it.
 */
function wordsOf(action) {
  const said = (Array.isArray(action.said) ? action.said : []).map((one) => (one && typeof one.text === 'string' ? say.recognise(one.text).bare : ''));
  const says = String(action.says || '').split(/[，,；;：:（）()、。]/).filter((part) => !/不|別|沒/.test(part));
  return says.concat(action.name || '', (action.params || []).flatMap((one) => [one.name, one.hint || '']), said).join(' ').toLowerCase();
}

/** Whether a run of characters is made, end to end, of the words of asking and of pieces (two characters or more) the action knows. */
function covered(run, known) {
  const reach = [true].concat(Array(run.length).fill(false));
  for (let at = 0; at < run.length; at += 1) {
    if (!reach[at]) continue;
    GLUE.filter((word) => run.startsWith(word, at)).forEach((word) => { reach[at + word.length] = true; });
    for (let end = at + 2; end <= run.length && known.includes(run.slice(at, end)); end += 1) reach[end] = true;
  }
  return reach[run.length];
}

/**
 * Whether what was asked (the values taken out) holds anything the action has never been asked for with: a
 * place (按鈕的, 首頁的, README 裡的), a manner (置中, 上下), a condition. Any such word means more was asked than
 * the action does.
 */
function strangeIn(bare, action) {
  const known = wordsOf(action);
  const knownWords = new Set(known.match(/[a-z0-9]+(?:-[a-z0-9]+)*/g) || []);
  // A CSS variable is a value, whatever it is called.
  const lower = bare.toLowerCase().replace(/(?<![\w-])--[a-z][\w-]*/g, ' ');
  const words = (lower.match(/[a-z0-9]+(?:-[a-z0-9]+)*/g) || []).filter((word) => !knownWords.has(word) && !GLUE_WORDS.has(word));
  const runs = lower.replace(/[\x00-\x7f]+/g, ' ').split(/[\s\p{P}\p{S}]+/u).filter(Boolean);
  return words.length > 0 || runs.some((run) => !covered(run.replace(/改|換|變|加|增/g, ''), known));
}

const valuesSeen = (seen) => seen.texts.length + seen.tails.length + seen.colors.length + seen.numbers.length + seen.elements.length + seen.paths.length;

/** What a sentence asks, its values and its manners aside: 「幫我把主色再換成」 and 「主色換成」 are the same asking. */
const askingOf = (bare) => Array.from(bare.toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, '')).filter((char) => !say.COMMON.has(char) && !'再麻煩'.includes(char)).join('');

/** The earlier sentences for this action that asked exactly this (their values aside). Nearly the same is not the same: 「卡片的圓角」 is not 「圓角」. */
function sameAsking(action, seen) {
  const asked = askingOf(seen.bare);
  return (Array.isArray(action.said) ? action.said : []).filter((one) => one && typeof one.text === 'string' && askingOf(say.recognise(one.text).bare) === asked);
}

/** Whether the same sentence stands in the ledger with different blanks: said once, it took more than one run. */
function severalRuns(action, seen) {
  const same = sameAsking(action, seen).filter((one) => one.here);
  return same.some((one, n) => same.some((other, m) => m > n && other.text === one.text && JSON.stringify(other.params) !== JSON.stringify(one.params)));
}

const EXAMPLES = /（([^）]*)）|\(([^)]*)\)|例如\s*([^，,；;。]+)/g;
const FOREIGN = /[^\x00-\x7f]/;

/**
 * Whether a value said in the sentence is the kind of thing a text blank shows in its hint: a colour only where
 * the hint shows one, and words in another script than every example the hint gives (「山上茶屋」 for a blank
 * whose examples are --radius and font-size) not at all.
 */
function fits(param, value, seen) {
  if (param.kind !== 'text') return true;
  const hint = String(param.hint || '');
  if (seen.colors.includes(value) && !/#[0-9a-f]{3,8}\b/i.test(hint)) return false;
  const examples = Array.from(hint.matchAll(EXAMPLES), (m) => m[1] || m[2] || m[3] || '');
  return !(FOREIGN.test(value) && examples.length > 0 && !examples.some((one) => FOREIGN.test(one.replace(/[、，：]/g, ''))));
}

/** Why the likeliest action is not run as it stands; '' when it is. */
function notReady(top, next, text) {
  const { action, values, from, seen, score } = top;
  if (score < SURE) return 'not sure enough';
  if (next && score - next.score < AHEAD) return 'two actions are close';
  const empty = (action.params || []).find((one) => !one.optional && one.default === undefined && values[one.name] === undefined);
  if (empty) return `the blank ${empty.name} is not filled`;
  const odd = (action.params || []).find((one) => from[one.name] === 'said' && !fits(one, values[one.name], seen));
  if (odd) return `what was said is not what the blank ${odd.name} takes`;
  // A value in the sentence that went nowhere: more was said than the action takes.
  if (valuesSeen(seen) > Object.values(from).filter((where) => where === 'said').length) return 'a value was left over';
  const earlier = sameAsking(action, seen);
  const before = earlier.length > 0;
  // A sign left over once the values are out (*, =, →, a bracket) says something this does not read.
  if (/[^\p{L}\p{N}\s。.!！_-]/u.test(seen.bare)) return 'a sign that is not read';
  // A blank nobody said this time is taken from an earlier sentence only when that sentence asked exactly this.
  const carried = Object.keys(from).filter((name) => from[name] === 'before');
  if (carried.length > 0 && !earlier.some((one) => carried.every((name) => one.params && String(one.params[name]) === String(values[name])))) return 'a blank comes from an earlier sentence that asked something else';
  // A name typed without quotes is a guess at where it begins and ends: enough to show someone, not to act on,
  // unless this is how the action has been asked for before. A word the action itself names (padding) is no guess.
  const known = wordsOf(action);
  const guessed = seen.literal || seen.tails.length > 0 || (seen.texts.length === 0 && seen.words.some((word) => !word.startsWith('--') && Object.values(values).includes(word) && !known.includes(word.toLowerCase())));
  if (guessed && !before) return 'an unquoted name is only a guess';
  if (severalRuns(action, seen)) return 'this sentence led to more than one run before';
  if (BREAKS.test(text.replace(/[。.!！\s]+$/, '')) && !before) return 'more than one clause';
  // What is asked to be done must be what the action does.
  const does = kindsOf(known);
  if (kindsOf(seen.bare.toLowerCase()).some((asked, n) => asked && !does[n])) return 'the action does something else';
  if (!before && strangeIn(seen.bare, action)) return 'words the action has not been asked for with';
  // Two bare words and one blank for them: which is the name and which is where, nobody can tell (h1 的 font-size).
  const named = Object.keys(from).filter((name) => from[name] === 'said' && seen.words.includes(values[name])).length;
  if (named > 0 && seen.words.filter((word) => !GLUE_WORDS.has(word.toLowerCase())).length > named) return 'a word was left over';
  return '';
}

/**
 * @param {string} sentence as typed into the tile's line
 * @param {object[]} actions the library, each with the ledger's sentences for it (`said`)
 * @returns {{run:{action:object, values:Object<string,string>, score:number}}|{pass:string}} pass: why it goes to Claude
 */
function decide(sentence, actions) {
  const text = String(sentence || '').trim();
  if (!text) return { pass: 'empty' };
  const odd = notPlain(text);
  if (odd) return { pass: odd };
  const found = say.rank(text, actions || []);
  if (found.length === 0) return { pass: 'no action fits' };
  const why = notReady(found[0], found[1], text);
  return why ? { pass: why } : { run: { action: found[0].action, values: found[0].values, score: found[0].score } };
}

module.exports = { decide, notPlain };
