/**
 * 打勾就去做 over HTTP (lib/trywork.js). What comes in is checked here.
 *
 *   POST /api/tries/list {id}                 the conversation lists what it has not done, as a card in its thread
 *   POST /api/tries/go   {id, item, chosen}   the ticked ones of that card begin, each in a copy of the project
 *   POST /api/tries/idea {id, text, images?, withTalk?}  what was just typed begins in a copy, whatever the conversation is doing;
 *                                             withTalk: Enter sent it there, so it goes with what was said (lib/said.js)
 *   POST /api/tries/move {id, item}           a sentence waiting its turn in the tile goes to a copy instead
 *   POST /api/tries/back {id, item}           a copy Enter sent off is dropped, its sentence waits its turn in the tile instead
 *   POST /api/tries/unqueue {id, item}        a sentence waiting its turn is taken back, not said
 *   POST /api/tries/take {id, item, i}        the thing at that place on that card: its changes go into the project
 *   POST /api/tries/ship {id}                 what was taken there goes online: its conversation pushes and deploys
 *   POST /api/tries/keep {line}               a line of the day: its changes go into the project
 *   POST /api/tries/drop {line}               its copy goes, the project was never touched
 */
const { isConvId, MAX_TEXT } = require('./http');
const { LINE_ID } = require('./today');
const { checkImages } = require('./images');
const { createTrywork, PICKS_MAX } = require('./trywork');

const ITEM = /^i[0-9a-z]+-\d+$/;
const isItem = (item) => typeof item === 'string' && ITEM.test(item);
const bad = (error, status = 400) => ({ status, json: { error } });
const sent = (made) => (made.error ? bad(made.error, made.missing ? 404 : 409) : { status: 200, json: made });
const isChosen = (list) => Array.isArray(list) && list.length > 0 && list.length <= PICKS_MAX && list.every((n) => Number.isInteger(n) && n >= 0 && n < PICKS_MAX);

/** @param {{setupError:()=>Promise<string>, workspace:object, today:object, tries:object, trywork?:object}} deps trywork: a stand-in, in tests */
function createTryRoutes({ setupError, trywork: given, ...parts }) {
  const trywork = given || createTrywork(parts);
  if (!given) trywork.begin();
  const withClaude = async (job) => { const trouble = await setupError(); return trouble ? bad(trouble, 409) : sent(await job()); };
  const onLine = (body, job) => (typeof body.line === 'string' && LINE_ID.test(body.line) ? job(body.line).then(sent) : bad('這一條的代號不對'));

  const POSTS = {
    '/api/tries/list': (body) => (isConvId(body.id) ? withClaude(() => trywork.list(body.id)) : bad('對話代號不對')),
    '/api/tries/go': (body) => {
      if (!isConvId(body.id)) return bad('對話代號不對');
      if (typeof body.item !== 'string' || !ITEM.test(body.item)) return bad('找不到這張清單');
      return isChosen(body.chosen) ? withClaude(() => trywork.go(body.id, body.item, body.chosen)) : bad('先勾要做的');
    },
    '/api/tries/idea': (body) => {
      if (!isConvId(body.id)) return bad('對話代號不對');
      const text = typeof body.text === 'string' ? body.text.trim() : '';
      if (!text) return bad('先打要做的');
      if (text.length > MAX_TEXT) return bad('訊息太長');
      const images = checkImages(body.images);
      return images.ok ? withClaude(() => trywork.idea(body.id, { text, images: images.value, ...(body.withTalk === true ? { withTalk: true } : {}) })) : bad(images.error);
    },
    '/api/tries/move': (body) => (isConvId(body.id) && isItem(body.item) ? withClaude(() => trywork.move(body.id, body.item)) : bad('找不到這一句')),
    '/api/tries/back': (body) => (isConvId(body.id) && isItem(body.item) ? trywork.back(body.id, body.item).then(sent) : bad('找不到這一件')),
    '/api/tries/unqueue': (body) => {
      if (!isConvId(body.id) || !isItem(body.item)) return bad('找不到這一句');
      return Promise.resolve(parts.workspace.thread.takeBack(body.id, body.item) ? { status: 200, json: { ok: true } } : bad('這句已經開始做了', 409));
    },
    '/api/tries/take': (body) => {
      if (!isConvId(body.id) || typeof body.item !== 'string' || !ITEM.test(body.item) || !Number.isInteger(body.i)) return bad('找不到這一件');
      return trywork.take(body.id, body.item, body.i).then(sent);
    },
    '/api/tries/ship': (body) => (isConvId(body.id) ? withClaude(() => trywork.ship(body.id)) : bad('對話代號不對')),
    '/api/tries/keep': (body) => onLine(body, trywork.keep),
    '/api/tries/drop': (body) => onLine(body, trywork.drop),
  };

  /** @returns {Promise<{status:number, json:object}|null>} null when the route is not one of these */
  const post = async (pathname, body) => (POSTS[pathname] ? POSTS[pathname](body && typeof body === 'object' ? body : {}) : null);
  return { post, onEvent: trywork.onEvent };
}

module.exports = { createTryRoutes };
