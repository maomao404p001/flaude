/**
 * The bar at the top is made of items, in three groups: left, middle, right. Which items, and in what
 * order, is the data folder's bar.json; without one it is the bar Flaude comes with. Seven items are the
 * page's own (workspaces, clock, day, limits, inbox, models, theme). Any other name is a person's item: a small script in
 * the data folder's bar/ that says where its text comes from. docs/themes.md has the whole of it.
 *
 *   FlaudeBar.item({ name: 'hello', text: () => 'hi', every: 60, click: () => {} });
 *
 * An item that fails to load, throws, or gives no text is taken off the bar; the rest stay.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.FlaudeBar = api;
})(typeof self !== 'undefined' ? self : this, function () {
  const ITEM = /^[a-z0-9][a-z0-9-]{0,31}$/;
  const GROUPS = ['left', 'center', 'right'];
  const BUILT_IN = ['workspaces', 'clock', 'day', 'limits', 'inbox', 'models', 'theme'];
  // Put in the ⋯ menu, not on the bar: used now and then, they took most of its room.
  const MENU = ['inbox', 'models', 'theme'];
  const PRESET = { left: ['workspaces'], center: ['clock', 'day'], right: ['limits', 'inbox', 'models', 'theme'] };
  const MAX_TEXT = 80;

  /** @param {unknown} raw what bar.json holds  @returns {{left:string[], center:string[], right:string[]}} each name once */
  function normalise(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return PRESET;
    return GROUPS.reduce((made, group) => {
      const taken = GROUPS.flatMap((other) => made[other] || []);
      const names = (Array.isArray(raw[group]) ? raw[group] : []).filter((name) => typeof name === 'string' && ITEM.test(name));
      return { ...made, [group]: names.filter((name, i) => !taken.includes(name) && names.indexOf(name) === i) };
    }, {});
  }

  /** The names that are not the page's own: a person's items. */
  const customOf = (config) => GROUPS.flatMap((group) => config[group] || []).filter((name) => !BUILT_IN.includes(name));

  let register = null;
  /** What a person's script calls. @param {{name:string, text:()=>string|Promise<string>, every?:number, click?:()=>void}} def */
  const item = (def) => { if (register) register(def); };

  /** @param {{get:Function, onNotice:(message:string)=>void}} deps */
  function create(doc, { get, onNotice }) {
    const $ = (id) => doc.getElementById(id);
    const own = { workspaces: $('spaces'), clock: $('clock'), day: $('day-lamp'), limits: $('limits'), inbox: $('inbox-lamp'), models: $('models'), theme: $('theme') };
    let slots = {};
    let timers = {};

    function drop(name) {
      if (slots[name]) slots[name].remove();
      clearInterval(timers[name]);
      const { [name]: gone, ...rest } = slots;
      slots = rest;
    }

    function start(def) {
      const slot = slots[def.name];
      const show = () => Promise.resolve().then(() => def.text()).then((text) => {
        if (typeof text !== 'string' && typeof text !== 'number') throw new Error('no text');
        slot.textContent = String(text).slice(0, MAX_TEXT);
      }).catch(() => drop(def.name));
      show();
      if (Number.isFinite(def.every) && def.every > 0) timers = { ...timers, [def.name]: setInterval(show, Math.max(1, def.every) * 1000) };
      if (typeof def.click !== 'function') return;
      slot.classList.add('can');
      slot.addEventListener('click', () => { try { def.click(); } catch { drop(def.name); } });
    }

    register = (def) => {
      const fine = def && typeof def === 'object' && ITEM.test(def.name) && typeof def.text === 'function';
      if (fine && slots[def.name] && !slots[def.name].dataset.on) { slots[def.name].dataset.on = '1'; start(def); }
    };

    function load(name, into) {
      const slot = doc.createElement('span');
      slot.className = 'bi';
      into.appendChild(slot);
      slots = { ...slots, [name]: slot };
      const script = doc.createElement('script');
      script.src = `/bar/${name}.js`;
      script.onerror = () => drop(name);
      doc.head.appendChild(script);
    }

    function arrange(config) {
      BUILT_IN.forEach((name) => $('bar-off').appendChild(own[name]));
      GROUPS.forEach((group) => config[group].forEach((name) => {
        // The less used of the page's own items stand in the ⋯ menu, wherever bar.json puts them.
        if (own[name]) (MENU.includes(name) && $('more-menu') ? $('more-menu') : $(`bar-${group}`)).appendChild(own[name]);
        else if (config.scripts.includes(name)) load(name, $(`bar-${group}`));
      }));
      if ($('more')) $('bar-right').appendChild($('more'));
    }

    // ⋯: opened by a click, closed by a click anywhere else, by Esc, or once one of its items was pressed.
    const more = $('more');
    const menu = $('more-menu');
    if (more && menu) {
      const set = (open) => { menu.hidden = !open; more.setAttribute('aria-expanded', String(open)); $('bar').classList.toggle('menu-open', open); };
      more.addEventListener('click', (event) => { event.stopPropagation(); set(menu.hidden); });
      menu.addEventListener('click', (event) => { if (event.target.closest('button, .can, [role="button"]')) set(false); });
      doc.addEventListener('click', (event) => { if (!menu.hidden && !menu.contains(event.target)) set(false); });
      doc.addEventListener('keydown', (event) => { if (event.key === 'Escape' && !menu.hidden) set(false); });
    }

    // Until the answer comes, and if it never does, the bar is as the page has it.
    get('/api/bar').then((config) => {
      arrange({ ...normalise(config), scripts: Array.isArray(config.scripts) ? config.scripts : [] });
      if (config.note) onNotice(config.note);
    }).catch(() => undefined);
  }

  return { ITEM, BUILT_IN, PRESET, normalise, customOf, item, create };
});
