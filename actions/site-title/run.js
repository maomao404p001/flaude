/**
 * Renames a site: the title of its index.html is taken as the present name, and that name is replaced where it
 * stands as a name: inside every page's <title>, as the whole text of an element (a heading, the brand link),
 * as the whole value of a content, alt, title or aria-label attribute, and as name or short_name in a web
 * manifest (productName or displayName in package.json). Text that merely contains the name is left alone.
 * Blank: title (the new name).
 */
module.exports = async ({ params, tools }) => {
  const built = /(^|\/)(dist|build|out|vendor|coverage|\.next|\.cache)\//;
  const toHtml = (text) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const fromHtml = (text) => text.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
  const literal = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const all = tools.list().filter((file) => !built.test(file));
  const pages = all.filter((file) => /\.html?$/i.test(file));
  const home = ['index.html', 'public/index.html', 'src/index.html', 'docs/index.html'].find((file) => pages.includes(file))
    || pages.find((file) => /(^|\/)index\.html?$/i.test(file));
  if (!home) throw new Error('there is no index.html here to read the present name from');
  const found = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(tools.read(home));
  const old = found ? found[1].trim() : '';
  if (!old) throw new Error(`${home} has no <title> to read the present name from`);
  const next = toHtml(params.title);
  if (next === old) throw new Error('that is already its name');

  let places = 0;
  const inTitle = /(<title[^>]*>)([\s\S]*?)(<\/title>)/gi;
  const asText = new RegExp(`(>\\s*)${literal(old)}(\\s*<)`, 'g');
  const asValue = new RegExp(`(\\b(?:content|alt|title|aria-label)=)(["'])${literal(old)}\\2`, 'g');
  pages.forEach((file) => {
    tools.replace(file, inTitle, (all1, open, text, close) => { const parts = text.split(old); places += parts.length - 1; return `${open}${parts.join(next)}${close}`; });
    places += tools.replace(file, asText, (all1, lead, tail) => `${lead}${next}${tail}`);
    places += tools.replace(file, asValue, (all1, key, quote) => `${key}${quote}${next}${quote}`);
  });

  const oldJson = literal(JSON.stringify(fromHtml(old)));
  const named = (keys) => new RegExp(`("(?:${keys})"\\s*:\\s*)${oldJson}`, 'g');
  const put = (all1, key) => `${key}${JSON.stringify(params.title)}`;
  all.filter((file) => /(^|\/)(manifest\.json|[^/]*\.webmanifest)$/i.test(file)).forEach((file) => { places += tools.replace(file, named('name|short_name'), put); });
  if (all.includes('package.json')) places += tools.replace('package.json', named('productName|displayName'), put);
  return { note: `${fromHtml(old)} → ${params.title}：${places} 處` };
};
