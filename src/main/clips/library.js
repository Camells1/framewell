'use strict';

const fs = require('node:fs');
const path = require('node:path');

const VIDEO_EXT = new Set(['.mp4', '.mkv']);

/** Clips in the folder, newest first: [{ name, path, bytes, modified }]. */
function listClips(folder) {
  if (!folder) return [];
  let names = [];
  try {
    names = fs.readdirSync(folder);
  } catch {
    return [];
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
  return out.sort((a, b) => b.modified.localeCompare(a.modified));
}

/** Resolve a clip name to a path inside the folder, refusing anything that escapes it. */
function clipPath(folder, name) {
  if (!folder || typeof name !== 'string' || name !== path.basename(name)) return null;
  if (!VIDEO_EXT.has(path.extname(name).toLowerCase())) return null;
  const full = path.join(folder, name);
  return fs.existsSync(full) ? full : null;
}

module.exports = { listClips, clipPath };
