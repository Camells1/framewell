'use strict';

const TOKENS = ['game', 'date', 'time'];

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

const pad = (n) => String(n).padStart(2, '0');
const dateOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const timeOf = (d) => `${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;

/** Local time as YYYY-MM-DD-HHMMSS. */
function stamp(date = new Date()) {
  return `${dateOf(date)}-${timeOf(date)}`;
}

/** Why a clip naming pattern is unusable, or null. Tokens: {game} {date} {time}. */
function namingPatternError(pattern) {
  if (typeof pattern !== 'string' || !pattern.trim()) return 'empty';
  if (pattern.length > 80) return 'longer than 80 characters';
  const unknown = [...pattern.matchAll(/\{([^}]*)\}/g)].map((m) => m[1]).filter((t) => !TOKENS.includes(t));
  if (unknown.length) return `unknown token {${unknown[0]}}; use {game}, {date} or {time}`;
  if (!TOKENS.some((t) => pattern.includes(`{${t}}`))) return 'needs at least one of {game}, {date}, {time}';
  const literal = pattern.replace(/\{(game|date|time)\}/g, '');
  if (/[^A-Za-z0-9 ._()\-[\]]/.test(literal)) return 'only letters, digits, spaces and - _ . ( ) [ ] are allowed';
  return null;
}

/** Fill a naming pattern; the result is always a safe file name (without extension). */
function applyPattern(pattern, game, date) {
  const name = pattern
    .replace(/\{game\}/g, slug(game))
    .replace(/\{date\}/g, dateOf(date))
    .replace(/\{time\}/g, timeOf(date))
    .replace(/[^A-Za-z0-9 ._()\-[\]]/g, '')
    .replace(/^[ .]+|[ .]+$/g, '');
  return name || stamp(date);
}

/** "<pattern><ext>", adding -2, -3... if the name is taken. */
function uniqueName(game, ext, exists, date = new Date(), pattern = '{game}-{date}-{time}') {
  const base = applyPattern(pattern, game, date);
  let name = `${base}${ext}`;
  for (let i = 2; exists(name); i++) name = `${base}-${i}${ext}`;
  return name;
}

module.exports = { slug, stamp, uniqueName, namingPatternError, applyPattern };
