/**
 * Saying an action without a turn: a typed sentence is matched to the kept actions and its values are put into
 * their blanks, here in the page, by plain comparison of text. No model, no network. What it compares with: each
 * action's own line (`says`), its name, its blanks' names and hints, and the sentences that led to it before (the
 * ledger). What it takes from the sentence is only what can be seen without thinking: a colour, a number, quoted
 * text, a file, a selector. A blank it cannot see keeps the value it had every time the same thing was said, if
 * there is one; otherwise it stays empty for the person.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.FlaudeActionSay = api;
})(typeof self !== 'undefined' ? self : this, function () {
  const CSS_COLORS = ['black', 'white', 'red', 'green', 'blue', 'yellow', 'orange', 'purple', 'pink', 'gray', 'grey', 'brown', 'gold', 'silver', 'cyan',
    'magenta', 'navy', 'teal', 'olive', 'maroon', 'lime', 'indigo', 'violet', 'beige', 'ivory', 'coral', 'salmon', 'crimson', 'skyblue', 'tomato', 'transparent'];
  // The longer words first: 粉紅 is not 紅. A single character counts only with 色 after it (白 alone is in 留白).
  const ZH_COLORS = [['粉紅', 'pink'], ['天藍', 'skyblue'], ['深藍', 'navy'], ['咖啡', 'brown'], ['紅', 'red'], ['藍', 'blue'], ['綠', 'green'], ['黃', 'yellow'],
    ['橘', 'orange'], ['橙', 'orange'], ['紫', 'purple'], ['黑', 'black'], ['白', 'white'], ['灰', 'gray'], ['棕', 'brown'], ['金', 'gold'], ['銀', 'silver'], ['青', 'cyan'], ['米', 'beige']];
  const ZH_COLOR = new RegExp(`(${ZH_COLORS.map(([word]) => word).join('|')})色`, 'g');
  const COLOR = new RegExp(`#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})(?![0-9a-z_-])|(?:rgba?|hsla?)\\([^)]{1,60}\\)|(?<![a-z0-9_.#-])(?:${CSS_COLORS.join('|')})(?![a-z0-9_-])`, 'gi');
  const QUOTED = /「([^」]{1,400})」|『([^』]{1,400})』|“([^”]{1,400})”|"([^"]{1,400})"/g;
  // A selector as a stylesheet writes it: it starts with a class, and goes on only with classes, ids and plain tags.
  const ELEMENT = /(?<![\w/.])\.[a-z_][\w-]*(?:\s+(?:[.#][a-z_][\w-]*|h[1-6]|a|p|li|ul|img|span|div|button|nav|header|footer|main|section)(?![\w-]))*(?:\s*@\s*[\w./-]+:\d+)?|@\s*[\w./-]+:\d+/gi;
  const PATH = /(?<![\w./-])[\w-][\w./-]*\.[a-z][a-z0-9]{0,4}(?![\w-])/gi;
  const NUMBER = /(?<![\w.#-])\d+(?:\.\d+)?(?![\w-])/g;
  // What comes after 叫 / 改成 / 換成 is what the thing is to be, up to the next break: 「站名改成巷口書店」.
  const TAIL = /(叫做|改叫|叫|改成|換成|改為|改名為)[ \t]*([^\s，。,.!！?？、；;：:]{1,40})/g;
  // 「山上茶屋改成山下茶屋」: what stands right before 改成 is what is there now, unless it is pointed at (這個 X).
  const BEFORE = /(這個|那個|這|那)?[ \t]*([^\s，。,；;：:！!？?、「」『』（）()把將]{1,40})[ \t]*$/u;
  // A word in Latin letters typed without quotes: tea-house, pricing, padding.
  const WORD = /(?<![\w.#@/-])[a-z][a-z0-9]*(?:-[a-z0-9]+)*(?![\w.(/-])/gi;
  const CSS_VAR = /(?<![\w-])--[a-z][\w-]*/gi;
  const ZH_DIGIT = { 兩: 2, 二: 2, 三: 3, 四: 4, 五: 5, 十: 10, 半: 0.5 };
  // How much "a bit bigger" is, since nobody says a number for it.
  const BIT = 0.2;
  const MIN_SCORE = 0.3;
  const MIN_TEXT = 0.12;
  const SAME = 0.75;

  const round = (n) => Math.round(n * 1000) / 1000;

  /**
   * Takes every match of a pattern out of the text, so a later pattern does not read it again. Spaces are left
   * in its place, as many as it was long: where a thing stood in the sentence stays true for what is found later.
   * @param {(m:Array)=>{value:*, keep?:string}|null} each keep: a part at the match's start that stays in the text
   */
  function take(text, pattern, each) {
    const found = [];
    const rest = text.replace(pattern, (...m) => {
      const got = each(m);
      if (got === null) return m[0];
      const keep = got.keep || '';
      found.push({ value: got.value, at: m[m.length - 2] + keep.length });
      return keep + ' '.repeat(m[0].length - keep.length);
    });
    return { found, rest };
  }
  const valuesOf = (found) => found.map((one) => one.value);

  /** The numbers a sentence says by size words: 大一點, 小一點, 兩倍, 一半, 大 20%. */
  function sizes(text) {
    const grown = take(text, /(放大|加大|調大|大|增加|加)\s*(\d+(?:\.\d+)?)\s*[%％]/g, (m) => ({ value: round(1 + Number(m[2]) / 100) }));
    const shrunk = take(grown.rest, /(縮小|調小|小|減少|減)\s*(\d+(?:\.\d+)?)\s*[%％]/g, (m) => ({ value: round(1 - Number(m[2]) / 100) }));
    const times = take(shrunk.rest, /(\d+(?:\.\d+)?|[兩二三四五十])\s*倍/g, (m) => ({ value: ZH_DIGIT[m[1]] || Number(m[1]) }));
    const half = take(times.rest, /一半/g, () => ({ value: 0.5 }));
    const percent = take(half.rest, /(\d+(?:\.\d+)?)\s*[%％]/g, (m) => ({ value: round(Number(m[1]) / 100) }));
    const more = take(percent.rest, /(?:再|更)?(?:放大|加大|調大|大|寬|高|粗|長)\s*(?:一點點|一點|一些|些|點)|放大|加大|調大/g, () => ({ value: round(1 + BIT) }));
    const less = take(more.rest, /(?:再|更)?(?:縮小|調小|小|窄|矮|細|短)\s*(?:一點點|一點|一些|些|點)|縮小|調小/g, () => ({ value: round(1 - BIT) }));
    const found = valuesOf(grown.found.concat(shrunk.found, times.found, half.found, percent.found, more.found, less.found));
    // What was asked stays in the text as words, so 大一點 still reads as a change of size when it is compared;
    // bigger and smaller are the same request with another value.
    return { found, rest: `${less.rest}${found.length ? ' 放大 縮小' : ''}` };
  }

  /**
   * What stands before 改成 / 換成 when it is the text itself and not a name for something: nobody pointed at it
   * (這個 X), and no action talks about it (站名 is site-title's word; 山上茶屋 is nobody's).
   * @returns {{value:string, at:number}|{pointed:true}|null} pointed: the sentence is about a thing only a reader of the project can find
   */
  function literalBefore(text, tail, known) {
    const verb = tail ? /(改成|換成|改為)$/.exec(text.slice(0, tail.at)) : null;
    const m = verb ? BEFORE.exec(text.slice(0, verb.index)) : null;
    if (!m) return null;
    if (m[1]) return { pointed: true };
    return known(m[2]) ? null : { value: m[2], at: m.index + m[0].indexOf(m[2]) };
  }

  const blank = (text, at, length) => text.slice(0, at) + ' '.repeat(length) + text.slice(at + length);

  /**
   * What can be seen in a sentence without thinking.
   * @param {string} sentence
   * @param {(text:string)=>boolean} [known] whether an action talks about a thing (rank gives it); without it nothing before 改成 is taken
   * @returns {{texts:string[], tails:string[], words:string[], colors:string[], elements:string[], paths:string[], numbers:number[], sized:boolean, bare:string}}
   *   texts: what is in quotes, or the text before 改成; tails: what comes after 叫 / 改成; words: unquoted words in
   *   Latin letters (they stay in bare); bare: the sentence with the values taken out, for comparing what is asked
   */
  function recognise(sentence, known = () => true) {
    const quoted = take(String(sentence || '').slice(0, 400), QUOTED, (m) => ({ value: m[1] || m[2] || m[3] || m[4] }));
    const colors = take(quoted.rest, COLOR, (m) => ({ value: m[0].toLowerCase() }));
    const zh = take(colors.rest, ZH_COLOR, (m) => ({ value: ZH_COLORS.find(([word]) => word === m[1])[1] }));
    const elements = take(zh.rest, ELEMENT, (m) => ({ value: m[0].replace(/\s+/g, ' ').trim() }));
    const paths = take(elements.rest, PATH, (m) => ({ value: m[0] }));
    const sized = sizes(paths.rest);
    const numbers = take(sized.rest, NUMBER, (m) => ({ value: Number(m[0]) }));
    const tails = take(numbers.rest, TAIL, (m) => ({ value: m[2], keep: m[1] }));
    const before = quoted.found.length ? null : literalBefore(tails.rest, tails.found[0], known);
    const literal = before && !before.pointed ? before : null;
    const bare = literal ? blank(tails.rest, literal.at, literal.value.length) : tails.rest;
    // 「把這個 function 改成 async」 names nothing that can be put into a blank as it stands.
    const loose = before && before.pointed;
    // A CSS variable (--accent) is a name as it stands, and comes before a bare word.
    const words = loose ? [] : Array.from(bare.matchAll(CSS_VAR), (m) => m[0]).concat(Array.from(bare.matchAll(WORD), (m) => m[0]).filter((word) => word.length > 1));
    return { texts: valuesOf(quoted.found).concat(literal ? [literal.value] : []), tails: loose ? [] : valuesOf(tails.found), words, colors: valuesOf(colors.found.concat(zh.found)),
      elements: valuesOf(elements.found), paths: valuesOf(paths.found), numbers: sized.found.concat(valuesOf(numbers.found)), sized: sized.found.length > 0, literal: Boolean(literal), bare };
  }

  // Characters that are in every sentence and say nothing about which one it is.
  const COMMON = new Set(Array.from('的一個把了和在是要我你他這那請幫給讓有也都就還很嗎呢吧啊成到上下里裡'));

  /**
   * What a text is compared by. A word in Latin letters is one piece, whole (function is not font), and so is
   * each part of it between hyphens. The other characters (the common ones left out) are pieces one by one, in
   * pairs and in threes of neighbours; a pair weighs twice a single character, a three thrice, a word twice.
   * @param {(gram:string)=>number} [telling] how much a piece says about which action is meant (see tellingOf)
   * @returns {Map<string, number>}
   */
  function grams(text, telling = () => 1) {
    const lower = String(text || '').toLowerCase();
    const words = (lower.match(/[a-z0-9]+(?:-[a-z0-9]+)*/g) || []).flatMap((word) => [word].concat(word.includes('-') ? word.split('-') : [])).map((word) => [word, 2]);
    // Each run of other characters on its own: a pair does not reach across a word or a break.
    const runs = lower.replace(/[a-z0-9-]+/g, ' ').split(/[\s\p{P}\p{S}]+/u).filter(Boolean).map((run) => Array.from(run));
    const pieces = runs.flatMap((run) => run.filter((char) => !COMMON.has(char)).map((char) => [char, 1])
      .concat(run.slice(1).map((char, n) => [run[n] + char, 2]), run.slice(2).map((char, n) => [run[n] + run[n + 1] + char, 3])));
    return new Map(words.concat(pieces).map(([gram, weight]) => [gram, weight * telling(gram)]));
  }

  const weightOf = (map) => Array.from(map.values()).reduce((sum, weight) => sum + weight, 0);
  const sharedOf = (one, two) => Array.from(one).filter(([gram]) => two.has(gram)).reduce((sum, [, weight]) => sum + weight, 0);

  /** How alike two texts are, 0 to 1: what they share, weighed against both and against the shorter one. */
  function alike(a, b, telling) {
    const one = grams(a, telling);
    const two = grams(b, telling);
    const shared = sharedOf(one, two);
    if (shared === 0) return 0;
    return 0.6 * ((2 * shared) / (weightOf(one) + weightOf(two))) + 0.4 * (shared / Math.min(weightOf(one), weightOf(two)));
  }

  /** How much of what was typed is in an action's own words, 0 to 1. */
  function within(typed, words, telling) {
    const one = grams(typed, telling);
    const all = weightOf(one);
    return all === 0 ? 0 : sharedOf(one, grams(words, telling)) / all;
  }

  /** An action's own words: its line, its name and its blanks' names; and apart from them, the blanks' hints. */
  const wordsOf = (action) => [action.says || '', String(action.name || '').replace(/-/g, ' ')].concat((action.params || []).map((one) => one.name)).join(' ');
  const hintsOf = (action) => (action.params || []).map((one) => one.hint || '').join(' ');

  /**
   * How much a piece of text tells one action from the others: a piece only one action has counts in full, one
   * that several have counts less (加一 is in two of them, 頁尾 in one), one that none has counts half (a name,
   * a word beside the point).
   * @returns {(gram:string)=>number}
   */
  function tellingOf(actions) {
    const held = actions.map((action) => grams(`${wordsOf(action)} ${hintsOf(action)}`));
    const seen = new Map();
    return (gram) => {
      if (!seen.has(gram)) { const count = held.filter((one) => one.has(gram)).length; seen.set(gram, count === 0 ? 0.5 : 1 / Math.sqrt(count)); }
      return seen.get(gram);
    };
  }

  const examplesOf = (action) => (Array.isArray(action.said) ? action.said : []).filter((one) => one && typeof one.text === 'string' && one.text);

  /** The earlier sentences of an action that ask the same thing as this one, the most alike first. */
  function sameAsked(action, bare) {
    return examplesOf(action).map((one) => ({ ...one, near: alike(bare, recognise(one.text).bare) })).filter((one) => one.near >= SAME).sort((a, b) => b.near - a.near);
  }

  /**
   * A blank's value from what was done before when the same thing was said: on this project the last one; over
   * other projects only a value that was the same every time, on two projects or more (a name differs, --accent does not).
   */
  function before(same, name) {
    const held = same.filter((one) => one.params && one.params[name] !== undefined && one.params[name] !== '');
    const here = held.filter((one) => one.here);
    if (here.length) return String(here[here.length - 1].params[name]);
    const values = new Set(held.map((one) => String(one.params[name])));
    const projects = new Set(held.map((one) => one.project));
    return values.size === 1 && projects.size >= 2 ? Array.from(values)[0] : '';
  }

  /**
   * The text blanks: quoted texts go to them in order (with none, the unquoted Latin words do); a colour said
   * before the new one is what is there now and goes to a text blank, as css-color's `from` takes it; and what
   * comes after 叫 / 改成 is what the thing is to be, so it goes to the last blank still empty (`to`, `title`).
   */
  function textsFor(blanks, seen, spare) {
    const front = (seen.texts.length ? seen.texts : seen.words).concat(spare).slice(0, blanks.length);
    const empty = blanks.slice(front.length);
    const back = seen.tails.slice(0, empty.length);
    return Object.fromEntries(front.map((value, n) => [blanks[n].name, value]).concat(back.map((value, n) => [empty[empty.length - back.length + n].name, value])));
  }

  /** Hands the values of each kind to the blanks of that kind; of colours the last said is the new one. */
  function fromSentence(params, seen) {
    const pools = { number: seen.numbers.slice(), path: seen.paths.slice(), element: seen.elements.slice() };
    const colorBlanks = params.filter((one) => one.kind === 'color').length;
    const colors = seen.colors.slice(Math.max(0, seen.colors.length - colorBlanks));
    const texts = textsFor(params.filter((one) => one.kind === 'text'), seen, seen.colors.slice(0, seen.colors.length - colors.length));
    return Object.fromEntries(params.map((one) => {
      if (one.kind === 'color') return [one.name, colors.length ? colors.shift() : ''];
      if (one.kind === 'text') return [one.name, texts[one.name] === undefined ? '' : texts[one.name]];
      if (one.kind === 'choice') return [one.name, (one.options || []).find((option) => seen.bare.toLowerCase().includes(String(option).toLowerCase())) || ''];
      const pool = pools[one.kind] || [];
      return [one.name, pool.length ? String(pool.shift()) : ''];
    }).filter(([, value]) => value !== ''));
  }

  /**
   * @param {object} action with `params` and, from the ledger, `said: [{text, params, project, here}]`
   * @returns {{values:Object<string,string>, from:Object<string,'said'|'before'>}} only the blanks that got a value
   */
  function fill(action, sentence, seen = recognise(sentence)) {
    const params = action.params || [];
    const said = fromSentence(params, seen);
    const same = sameAsked(action, seen.bare);
    const earlier = Object.fromEntries(params.filter((one) => said[one.name] === undefined).map((one) => [one.name, before(same, one.name)]).filter(([, value]) => value !== ''));
    return { values: { ...earlier, ...said }, from: { ...Object.fromEntries(Object.keys(earlier).map((name) => [name, 'before'])), ...Object.fromEntries(Object.keys(said).map((name) => [name, 'said'])) } };
  }

  /**
   * What the values in a sentence say for an action, 0 to 0.3: a colour for one with a colour blank, a size word
   * for one with a number blank, texts (quoted, or after 叫 / 改成) for one with text blanks to take them: all of
   * its blanks counts for more than some of them, and more texts than blanks for nothing.
   */
  function valuesFit(params, seen) {
    const count = (kind) => params.filter((one) => one.kind === kind).length;
    const needed = params.filter((one) => one.kind === 'text' && !one.optional && one.default === undefined).length;
    const texts = seen.texts.length + seen.tails.length;
    return Math.min(0.3, (seen.colors.length && count('color') ? 0.3 : 0) + (seen.sized && count('number') ? 0.25 : 0)
      + (texts && texts === needed ? 0.25 : texts && texts < needed ? 0.1 : 0) + (seen.numbers.length && count('number') ? 0.05 : 0)
      + (seen.elements.length && count('element') ? 0.1 : 0) + (seen.paths.length && count('path') ? 0.1 : 0));
  }

  /** How well a sentence asks for an action, 0 to about 1.3. */
  function scoreOf(action, seen, telling) {
    const examples = examplesOf(action).map((one) => alike(seen.bare, recognise(one.text).bare));
    // A hint is an example more than a description (「例如 山上茶屋」): being found there counts for half as much.
    const text = Math.max(0, ...examples, 0.9 * alike(seen.bare, action.says, telling), 0.8 * within(seen.bare, wordsOf(action), telling), 0.4 * within(seen.bare, hintsOf(action), telling));
    // The values speak for an action only when its words do too: a number alone is not a request for anything.
    return text < MIN_TEXT ? 0 : text + valuesFit(action.params || [], seen);
  }

  /**
   * @param {string} sentence  @param {object[]} actions as /api/actions lists them
   * @returns {Array<{action:object, score:number, values:object, from:object}>} the ones it could be, the likeliest first
   */
  function rank(sentence, actions) {
    if (!String(sentence || '').trim()) return [];
    const telling = tellingOf(actions || []);
    // An action talks about a thing when its own words (not its hints' examples) hold a pair or a word of it.
    const own = (actions || []).map((action) => grams(wordsOf(action)));
    const known = (text) => Array.from(grams(text).keys()).some((gram) => gram.length > 1 && own.some((one) => one.has(gram)));
    const seen = recognise(sentence, known);
    return (actions || []).map((action) => ({ action, score: round(scoreOf(action, seen, telling)) })).filter((one) => one.score >= MIN_SCORE)
      .sort((a, b) => b.score - a.score || (b.action.used || 0) - (a.action.used || 0))
      .map((one) => ({ ...one, ...fill(one.action, sentence, seen), seen }));
  }

  return { recognise, alike, fill, rank, MIN_SCORE, COMMON };
});
