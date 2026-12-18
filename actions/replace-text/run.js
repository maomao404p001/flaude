/**
 * Replaces a piece of wording everywhere it stands in the project's text files. Blanks: from, to.
 * Exact and case-sensitive. Files are not renamed; lock files, minified files and built folders are left alone.
 */
module.exports = async ({ params, tools }) => {
  const from = params.from;
  if (from.trim().length < 2) throw new Error('from is too short to replace everywhere safely (two characters at least)');
  if (from === params.to) throw new Error('from and to are the same');
  const built = /(^|\/)(dist|build|out|vendor|coverage|\.next|\.cache)\//;
  const text = /\.(html?|css|scss|less|m?js|cjs|jsx|tsx?|json|md|txt|vue|svelte|ya?ml|toml|svg|xml|ejs|njk|astro)$/i;
  const skip = /(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml)$|\.min\.[a-z]+$/i;
  const files = tools.list().filter((file) => text.test(file) && !skip.test(file) && !built.test(file));
  let places = 0;
  let touched = 0;
  files.forEach((file) => {
    let count = 0;
    try { count = tools.replace(file, from, () => params.to); } catch { count = 0; }
    places += count;
    touched += count > 0 ? 1 : 0;
  });
  if (places === 0) throw new Error(`"${from}" is nowhere in this project's text files`);
  return { note: `${from} → ${params.to}：${places} 處，${touched} 個檔` };
};
