'use strict';

const fs = require('node:fs');
const path = require('node:path');

const VIDEO_EXT = new Set(['.mp4', '.mkv']);

/** Newest clips first, at most `limit`: { clips: [{ name, path, bytes, modified }], total }. */
function listClips(folder, limit = 100) {
  if (!folder) return { clips: [], total: 0 };
  let names = [];
  try {
    names = fs.readdirSync(folder);
  } catch {
    return { clips: [], total: 0 };
  }
  const out = [];
  for (const name of names) {
    if (!VIDEO_EXT.has(path.extname(name).toLowerCase())) continue;
    try {
      const st = fs.statSync(path.join(folder, name));
      if (st.isFile()) out.push({ name, path: path.join(folder, name), bytes: st.size, modified: st.mtime.toISOString() });
    } catch {
      // Deleted between readdir and stat.
    }
  }
  out.sort((a, b) => b.modified.localeCompare(a.modified));
  return { clips: out.slice(0, limit), total: out.length };
}

/** Resolve a clip name to a path inside the folder, refusing anything that escapes it. */
function clipPath(folder, name) {
  if (!folder || typeof name !== 'string' || name !== path.basename(name)) return null;
  if (!VIDEO_EXT.has(path.extname(name).toLowerCase())) return null;
  const full = path.join(folder, name);
  return fs.existsSync(full) ? full : null;
}

module.exports = { listClips, clipPath };
