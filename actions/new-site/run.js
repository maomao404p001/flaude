/**
 * Starts a static site in a folder that has none: a home page, a stylesheet, a manifest. Blanks: name, title.
 * The stylesheet keeps its colour and sizes in variables, and the page has a <nav> and a <main>, so the other
 * actions (css-color, css-size, site-title, add-page) have something to hold on to.
 */
module.exports = async ({ params, tools }) => {
  const name = params.name.trim();
  const title = params.title.trim();
  if (!/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(name)) throw new Error('name is lowercase letters, digits and hyphens (tea-house)');
  if (!title) throw new Error('title is empty');
  const there = ['index.html', 'style.css', 'manifest.json'].filter((file) => tools.exists(file));
  if (there.length > 0) throw new Error(`${there.join(', ')} is already there: this folder is not empty of a site`);
  const html = (text) => text.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

  tools.write('index.html', `<!doctype html>
<html lang="zh-Hant">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${html(title)}</title>
  <meta property="og:title" content="${html(title)}">
  <link rel="manifest" href="manifest.json">
  <link rel="stylesheet" href="style.css">
</head>
<body>
  <nav>
    <a href="index.html" aria-current="page">首頁</a>
  </nav>
  <main>
    <h1>${html(title)}</h1>
  </main>
</body>
</html>
`);
  tools.write('style.css', `:root {
  --accent: #2563eb;
  --ink: #1c1917;
  --paper: #fafaf9;
  --text: 17px;
  --gap: 24px;
  --radius: 10px;
}
* { box-sizing: border-box; }
body { margin: 0; font-family: system-ui, sans-serif; font-size: var(--text); line-height: 1.7; color: var(--ink); background: var(--paper); }
nav { display: flex; gap: var(--gap); padding: var(--gap); }
nav a { color: var(--ink); text-decoration: none; }
nav a[aria-current="page"] { color: var(--accent); }
main { max-width: 720px; margin: 0 auto; padding: var(--gap); }
h1 { color: var(--accent); }
`);
  tools.write('manifest.json', `${JSON.stringify({ name: title, short_name: name, start_url: '.' }, null, 2)}\n`);
  return { note: `${name}：index.html、style.css、manifest.json` };
};
