'use strict';

/** File-name-safe, lower-case slug: "Counter-Strike 2" -> "counter-strike-2". */
function slug(text, fallback = 'game') {
  const s = String(text || '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\.exe$/i, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return s || fallback;
}

/** Local time as YYYY-MM-DD-HHMMSS. */
function stamp(date = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}-${p(date.getHours())}${p(date.getMinutes())}${p(date.getSeconds())}`;
}

/** "<game>-<date>-<time><ext>", adding -2, -3... if the name is taken. */
function uniqueName(game, ext, exists, date = new Date()) {
  const base = `${slug(game)}-${stamp(date)}`;
  let name = `${base}${ext}`;
  for (let i = 2; exists(name); i++) name = `${base}-${i}${ext}`;
  return name;
}

module.exports = { slug, stamp, uniqueName };
