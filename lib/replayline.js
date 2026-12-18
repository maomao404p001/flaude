/**
 * The sentences that ask for a replay, read with no model. Each is one fixed shape, matched whole: a sentence
 * with anything more in it (a question, a "don't", a second request, a reason) is not one of them and goes to
 * Claude as it always did. A wrong replay makes a folder nobody asked for, so the shapes are few and strict.
 *   new:  開一個新專案 shop2，照 lamp-shop 最新的樣子 / … 照 lamp-shop v1.2.0 版 / … 照 lamp-shop 第一次有「字幕」的時候
 *         make a new project shop2 from lamp-shop [at v1.2.0 | at 3f2a1bc | when it first had subtitles]
 *   piece: 把 lamp-shop 的 3f2a1bc 套進來 / 把 lamp-shop 的 3f2a1bc..9d8e7f6 套進來 / 把 lamp-shop 的「深色模式」拿過來
 *         apply 3f2a1bc from lamp-shop / bring the dark mode from lamp-shop
 *   add:  把這個專案放進庫 / add this project to the library
 */
const NAME = '([A-Za-z0-9][A-Za-z0-9._-]{0,63})';
const QUOTED = '「([^「」]{1,64})」';
const VERSION = '(v?\\d+(?:\\.\\d+){1,3}(?:-[A-Za-z0-9.]+)?)';
const HASH = '([0-9a-f]{7,40})';

const ZH_STAGE = [
  `(?:的|在)?\\s*${VERSION}\\s*(?:版本|版)?`,
  `(?:的|在)?\\s*${HASH}(?:\\s*那一版|\\s*那個\\s*commit)?`,
  `\\s*(?:第一次|一開始|剛開始|剛)?有\\s*(?:「([^「」]{1,60})」|([^\\s「」，,。]{1,40}?))\\s*(?:的時候|那時候|那時|那一版)`,
  '(?:的)?\\s*(?:最新|現在|目前)(?:版本|版)?',
  '',
].join('|');
const ZH_NEW = new RegExp(`^(?:幫我|請)?(?:開|做|建|弄)(?:一個|個)?新(?:的)?專案\\s*(?:叫做|叫)?\\s*(?:${NAME}|${QUOTED})\\s*[，,、]?\\s*(?:照著|照|用|從|跟|拿|像)\\s*(?:${NAME}|${QUOTED})\\s*`
  + `(?:${ZH_STAGE})\\s*(?:的)?(?:樣子|那樣)?(?:來做|做)?[。.！!]?$`);
const EN_NEW = new RegExp(`^(?:please )?(?:make|create|start) (?:a )?new project (?:called |named )?${NAME} (?:from|like|out of) ${NAME}`
  + `(?: (?:at|as of) (?:the )?(?:(latest)|${VERSION}|${HASH})| (?:as it was )?when it (?:first )?(?:had|got) ([^.?!]{2,60}?))?\\.?$`, 'i');
const ZH_PIECE = new RegExp(`^(?:幫我|請)?把\\s*(?:${NAME}|${QUOTED})\\s*的\\s*(?:${HASH}(?:\\.\\.${HASH})?(?:\\s*那一版|\\s*那次|\\s*那一段)?|「([^「」]{1,60})」|([^\\s「」，,。的]{1,40}))\\s*`
  + '(?:套進來|套過來|套到這裡|拿過來|搬過來|帶過來|放進來)[。.！!]?$');
const EN_PIECE = new RegExp(`^(?:please )?(?:apply|bring|take) (?:(?:commit )?${HASH}(?:\\.\\.${HASH})?|the ([^.?!]{2,60}?)) from ${NAME}(?: here| into this project)?\\.?$`, 'i');
const ZH_ADD = /^(?:把)?(?:這個專案|這裡)(?:放|加|收)(?:進|到|入)(?:專案庫|庫)(?:裡)?[。.]?$/;
const EN_ADD = /^add this project to the library\.?$/i;

const stageOf = (version, hash, words) => (version ? { kind: 'tag', tag: version } : hash ? { kind: 'commit', hash: hash.toLowerCase() } : words ? { kind: 'words', words: words.trim() } : { kind: 'latest' });

/**
 * @param {string} sentence
 * @returns {null|{kind:'add'}|{kind:'new', name:string, from:string, stage:object}|{kind:'piece', from:string, what:object}}
 */
function parse(sentence) {
  const text = String(sentence || '').trim();
  if (!text || text.length > 200 || /\n/.test(text)) return null;
  if (ZH_ADD.test(text) || EN_ADD.test(text)) return { kind: 'add' };
  const zh = ZH_NEW.exec(text);
  if (zh) {
    const [, name, quotedName, from, quotedFrom, version, hash, quotedWords, words] = zh;
    return { kind: 'new', name: (name || quotedName).trim(), from: (from || quotedFrom).trim(), stage: stageOf(version, hash, quotedWords || words) };
  }
  const whatOf = (hash, to, words) => (hash && to ? { kind: 'range', from: hash.toLowerCase(), to: to.toLowerCase() } : hash ? { kind: 'commit', hash: hash.toLowerCase() } : { kind: 'words', words: words.trim() });
  const zhPiece = ZH_PIECE.exec(text);
  if (zhPiece) {
    const [, from, quotedFrom, hash, to, quotedWords, words] = zhPiece;
    return { kind: 'piece', from: (from || quotedFrom).trim(), what: whatOf(hash, to, quotedWords || words || '') };
  }
  const enPiece = EN_PIECE.exec(text);
  if (enPiece) {
    const [, hash, to, words, from] = enPiece;
    return { kind: 'piece', from, what: whatOf(hash, to, words || '') };
  }
  const en = EN_NEW.exec(text);
  if (en) {
    const [, name, from, , version, hash, words] = en;
    return { kind: 'new', name, from, stage: stageOf(version, hash, words) };
  }
  return null;
}

/** The same request with the stage said so that only one commit can be meant: what a candidate on the card says. */
const sentenceFor = (name, from, short) => `開一個新專案 ${/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(name) ? name : `「${name}」`}，照 ${/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(from) ? from : `「${from}」`} ${short} 那一版`;

/** A piece asked for again by its commit's own name. */
const pieceSentence = (from, short) => `把 ${/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(from) ? from : `「${from}」`} 的 ${short} 套進來`;

module.exports = { parse, sentenceFor, pieceSentence };
