/**
 * Adds a page to a plain static site: a link to it is put at the end of the <nav> of every page beside
 * index.html (written like the link before it), and the new page is index.html with its own title and an empty
 * <main>. Blanks: slug (the file's name, without .html), title (the page's title and its word in the nav).
 */
module.exports = async ({ params, tools }) => {
  if (!/^[a-z0-9][a-z0-9-]{0,60}$/.test(params.slug)) throw new Error('slug is lowercase letters, digits and dashes');
  const toHtml = (text) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const file = `${params.slug}.html`;
  const title = toHtml(params.title);
  if (!tools.exists('index.html')) throw new Error('this needs a plain static site with index.html at its top');
  if (tools.exists(file)) throw new Error(`${file} is already there`);
  const NAV = /(<nav\b[^>]*>)([\s\S]*?)(<\/nav>)/i;
  const ITEM = /<li\b[^>]*>\s*<a\b[^>]*>[\s\S]*?<\/a>\s*<\/li>|<a\b[^>]*>[\s\S]*?<\/a>/gi;

  /** The nav with one more link, written like its last one; null when the page has no nav with a link in it. */
  function withLink(html) {
    const nav = NAV.exec(html);
    const items = nav ? nav[2].match(ITEM) : null;
    if (!items) return null;
    const last = items[items.length - 1];
    const at = nav[2].lastIndexOf(last);
    const gap = /\s*$/.exec(nav[2].slice(0, at))[0];
    const made = last
      .replace(/(<a\b[^>]*?\bhref=)(["'])[^"']*\2/i, (all, key, quote) => `${key}${quote}${file}${quote}`)
      .replace(/\s+aria-current=(["'])[^"']*\1/i, '')
      .replace(/(<a\b[^>]*>)[\s\S]*?(<\/a>)/i, (all, open, close) => `${open}${title}${close}`);
    const inner = `${nav[2].slice(0, at + last.length)}${gap}${made}${nav[2].slice(at + last.length)}`;
    return html.replace(NAV, () => `${nav[1]}${inner}${nav[3]}`);
  }

  const home = withLink(tools.read('index.html'));
  if (!home) throw new Error('index.html has no <nav> with a link in it to put the new page beside');
  if (!/<main\b/i.test(home)) throw new Error('index.html has no <main> to leave empty on the new page');
  let linked = 0;
  tools.list().filter((one) => !one.includes('/') && /\.html?$/i.test(one)).forEach((one) => {
    const next = withLink(tools.read(one));
    if (next && tools.write(one, next)) linked += 1;
  });

  const site = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(home);
  const named = site && site[1].trim() ? `${title} - ${site[1].trim()}` : title;
  const body = `\n    <h1>${title}</h1>\n  `;
  const page = home
    .replace(/(<title[^>]*>)[\s\S]*?(<\/title>)/i, (all, open, close) => `${open}${named}${close}`)
    .replace(/(<main\b[^>]*>)[\s\S]*?(<\/main>)/i, (all, open, close) => `${open}${body}${close}`);
  tools.write(file, page);
  return { note: `${file}：新的一頁，${linked} 頁的導覽列加了連結` };
};
