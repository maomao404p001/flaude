/** The page's way to the person's accounts (lib/accounts.js): the list, adding one, signing in, choosing, taking one away. */
const { ID } = require('./accounts');

/**
 * @param {{accounts:object, limits:(id:string)=>object|null, busy:(id:string)=>boolean}} deps
 *   limits: what is known of an account's use; busy: whether a claude runs on it now
 */
function createAccountRoutes({ accounts, limits, busy }) {
  function view() {
    const { auto, accounts: list } = accounts.list();
    return { auto, accounts: list.map((one) => ({ ...one, windows: ((one.loggedIn && limits(one.id)) || {}).windows || [] })) };
  }

  /** The list as it is known, at once; who is logged in is asked behind it, and the page hears what changed. */
  async function get() {
    accounts.refresh().catch(() => undefined);
    return view();
  }

  const ACTS = {
    '/api/accounts/add': () => accounts.add(),
    '/api/accounts/auto': (body) => accounts.setAuto(body.on === true),
    '/api/accounts/login': (body) => accounts.signIn(body.id),
    '/api/accounts/use': (body) => accounts.use(body.id),
    '/api/accounts/remove': (body) => accounts.remove(body.id, busy),
  };
  const NO_ID = ['/api/accounts/add', '/api/accounts/auto'];

  /** @returns {{status:number, json:object}|null} null when the path is not one of these */
  function post(pathname, body) {
    const act = Object.hasOwn(ACTS, pathname) ? ACTS[pathname] : null;
    if (!act) return null;
    if (!NO_ID.includes(pathname) && !(typeof body.id === 'string' && ID.test(body.id))) return { status: 400, json: { error: '帳號代號不對' } };
    const done = act(body);
    return done.error ? { status: 409, json: done } : { status: 200, json: { ...done, ...view() } };
  }

  return { get, post, view };
}

module.exports = { createAccountRoutes };
