'use strict';

// Minimal parser for Valve's text KeyValues format (libraryfolders.vdf, appmanifest_*.acf).

function tokenize(text) {
  const tokens = [];
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (ch === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') i++;
    } else if (ch === '{' || ch === '}') {
      tokens.push(ch);
      i++;
    } else if (ch === '"') {
      let s = '';
      i++;
      while (i < text.length && text[i] !== '"') {
        if (text[i] === '\\' && i + 1 < text.length) {
          const n = text[i + 1];
          s += n === 'n' ? '\n' : n === 't' ? '\t' : n;
          i += 2;
        } else {
          s += text[i++];
        }
      }
      if (i >= text.length) throw new Error('VDF: unterminated string');
      i++;
      tokens.push({ str: s });
    } else if (/\s/.test(ch)) {
      i++;
    } else {
      let s = '';
      while (i < text.length && !/[\s{}"]/.test(text[i])) s += text[i++];
      tokens.push({ str: s });
    }
  }
  return tokens;
}

/** Parse VDF text into nested plain objects. Keys keep their original case. */
function parseVdf(text) {
  const tokens = tokenize(text);
  let pos = 0;
  function object(nested) {
    const obj = {};
    while (pos < tokens.length) {
      const t = tokens[pos++];
      if (t === '}') {
        if (!nested) throw new Error('VDF: unexpected }');
        return obj;
      }
      if (t === '{') throw new Error('VDF: unexpected {');
      const value = tokens[pos++];
      if (value === undefined) throw new Error('VDF: missing value');
      obj[t.str] = value === '{' ? object(true) : value === '}' ? (() => { throw new Error('VDF: unexpected }'); })() : value.str;
    }
    if (nested) throw new Error('VDF: missing }');
    return obj;
  }
  return object(false);
}

module.exports = { parseVdf };
