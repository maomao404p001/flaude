/**
 * Makes one kind of size bigger or smaller in the project's stylesheets. Blanks: which, times.
 * `which` is a CSS custom property (--radius) or a property (font-size, padding, gap, border-radius): every
 * length in its declarations is multiplied by `times`. Percentages, unitless numbers and 0 stay as they are.
 * With `element` (a selector as the stylesheet writes it, with or without `@ file:line`) only that rule is changed.
 */
module.exports = async ({ params, tools }) => {
  const which = params.which.trim().toLowerCase();
  const times = Number(params.times);
  if (!/^-{0,2}[a-z][a-z0-9-]*$/.test(which)) throw new Error(`${params.which} is not a CSS property or variable`);
  if (!(times > 0) || times > 10) throw new Error('times is a number above 0, at most 10 (1.2 is a fifth bigger)');
  if (times === 1) throw new Error('times 1 changes nothing');
  const built = /(^|\/)(dist|build|out|vendor|coverage|\.next|\.cache)\//;
  const sheets = tools.list().filter((file) => /\.(css|scss|less|html|htm|vue|svelte)$/i.test(file) && !/\.min\.css$/i.test(file) && !built.test(file));
  const name = which.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const declared = new RegExp(`(^|[{;\\s"'])(${name}\\s*:\\s*)([^;}"']*)`, 'gi');
  const length = /(^|[\s,(/])(\d*\.?\d+)(px|rem|em|pt|vh|vw|ch)\b/g;

  /** A whole number of pixels stays whole (and never becomes 0); everything else keeps three decimals. */
  function scaled(number, unit) {
    const was = Number(number);
    if (was === 0) return `${number}${unit}`;
    const now = was * times;
    const whole = unit === 'px' && Number.isInteger(was);
    return `${whole ? Math.max(1, Math.round(now)) : Number(now.toFixed(3))}${unit}`;
  }

  if (params.element) {
    const scale = (value) => value.replace(length, (one, before, number, unit) => `${before}${scaled(number, unit)}`);
    const done = tools.css.change(params.element, (property, value) => (property.toLowerCase() === which ? scale(value) : undefined));
    return { note: `${done.selector}（${done.file}:${done.line}）${done.changed.map((one) => `${one.property}: ${one.was} → ${one.now}`).join('；')}` };
  }

  let places = 0;
  let files = 0;
  sheets.forEach((file) => {
    let inFile = 0;
    const put = (all, lead, key, value) => {
      const next = value.replace(length, (one, before, number, unit) => `${before}${scaled(number, unit)}`);
      if (next === value) return all;
      inFile += 1;
      return `${lead}${key}${next}`;
    };
    try { tools.replace(file, declared, put); } catch { inFile = 0; }
    places += inFile;
    files += inFile > 0 ? 1 : 0;
  });
  if (places === 0) throw new Error(`no stylesheet here sets ${which} to a length`);
  return { note: `${which} × ${times}：${places} 處，${files} 個檔` };
};
