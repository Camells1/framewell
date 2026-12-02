'use strict';

// Installed Steam games, read from Steam's own library files. Read-only.

const fs = require('node:fs');
const path = require('node:path');
const { parseVdf } = require('./vdf');
const { run } = require('./exec');

// Runtimes and redistributables Steam lists as "apps" but which are not games.
const NOT_GAMES = new Set(['228980', '1070560', '1391110', '1628350', '1493710', '1826330', '2180100', '961940', '1580130', '250820']);

async function steamRoot() {
  const res = await run('reg.exe', ['query', 'HKCU\\Software\\Valve\\Steam', '/v', 'SteamPath'], { timeout: 5000 });
  const m = /SteamPath\s+REG_SZ\s+(.+)/i.exec(res.stdout);
  if (!m) return null;
  const root = path.normalize(m[1].trim());
  return fs.existsSync(root) ? root : null;
}

/** Library folders from libraryfolders.vdf (always includes the Steam root itself). Pure apart from reading. */
function libraryFolders(root, vdfText) {
  const folders = new Set([path.normalize(root)]);
  if (vdfText) {
    const data = parseVdf(vdfText);
    const lib = data.libraryfolders || data.LibraryFolders || {};
    for (const entry of Object.values(lib)) {
      const p = typeof entry === 'string' ? entry : entry?.path;
      if (typeof p === 'string' && p) folders.add(path.normalize(p));
    }
  }
  return [...folders];
}

/** One installed game from an appmanifest, or null if it is not a game we can profile. */
function gameFromManifest(libraryDir, acfText) {
  const st = parseVdf(acfText).AppState;
  if (!st?.appid || !st.installdir || NOT_GAMES.has(st.appid)) return null;
  return {
    appId: st.appid,
    name: st.name || st.appid,
    installDir: path.join(libraryDir, 'steamapps', 'common', st.installdir),
  };
}

async function installedGames() {
  const root = await steamRoot();
  if (!root) return { available: false, games: [] };
  const read = (f) => {
    try { return fs.readFileSync(f, 'utf8'); } catch { return null; }
  };
  const games = [];
  for (const lib of libraryFolders(root, read(path.join(root, 'steamapps', 'libraryfolders.vdf')))) {
    const appsDir = path.join(lib, 'steamapps');
    let files = [];
    try { files = fs.readdirSync(appsDir).filter((f) => /^appmanifest_\d+\.acf$/i.test(f)); } catch { continue; }
    for (const f of files) {
      const text = read(path.join(appsDir, f));
      if (!text) continue;
      try {
        const game = gameFromManifest(lib, text);
        if (game && fs.existsSync(game.installDir)) games.push(game);
      } catch {
        // A manifest Steam is in the middle of rewriting; skip it.
      }
    }
  }
  games.sort((a, b) => a.name.localeCompare(b.name));
  return { available: true, games };
}

module.exports = { installedGames, libraryFolders, gameFromManifest };
