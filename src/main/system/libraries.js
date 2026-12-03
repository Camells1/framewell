'use strict';

// Installed games from the launchers' own records. Read-only, and every source is
// optional: a launcher that is missing or unreadable simply contributes nothing.
//
//   Steam      libraryfolders.vdf + appmanifest_*.acf        (steam.js)
//   Epic       ProgramData\Epic\EpicGamesLauncher\Data\Manifests\*.item (JSON)
//   GOG        HKLM\SOFTWARE\WOW6432Node\GOG.com\Games (registry)
//   Battle.net Uninstall entries published by Blizzard Entertainment (registry)
//   Xbox app   <drive>:\XboxGames\<game>\Content\MicrosoftGame.config

const fs = require('node:fs');
const path = require('node:path');
const { run } = require('./exec');
const steam = require('./steam');

/** One Epic .item manifest, or null when it is not an installed game. Pure; tested. */
function epicGame(json) {
  const m = typeof json === 'string' ? JSON.parse(json) : json;
  if (!m?.InstallLocation || !m.DisplayName) return null;
  if (Array.isArray(m.AppCategories) && !m.AppCategories.includes('games')) return null;
  return {
    store: 'Epic', id: m.AppName || m.CatalogItemId || m.DisplayName, name: m.DisplayName, installDir: m.InstallLocation,
    exe: m.LaunchExecutable ? path.win32.basename(m.LaunchExecutable).toLowerCase() : null,
  };
}

/** Parse `reg query ... /s` output into { keyPath: { valueName: data } }. Pure; tested. */
function parseRegQuery(text) {
  const keys = {};
  let current = null;
  for (const raw of text.split(/\r?\n/)) {
    if (/^HKEY_/i.test(raw)) {
      current = raw.trim();
      keys[current] = {};
    } else if (current) {
      const m = /^\s{4}(.+?)\s{4}(REG_\w+)\s{4}(.*)$/.exec(raw);
      if (m) keys[current][m[1]] = m[3].trim();
    }
  }
  return keys;
}

function gogGames(regText) {
  return Object.values(parseRegQuery(regText))
    .filter((v) => v.gameName && v.path)
    .map((v) => ({ store: 'GOG', id: v.gameID || v.gameName, name: v.gameName, installDir: v.path, exe: v.exe ? path.win32.basename(v.exe).toLowerCase() : null }));
}

function blizzardGames(regText) {
  return Object.values(parseRegQuery(regText))
    .filter((v) => /^Blizzard Entertainment$/i.test(v.Publisher || '') && v.InstallLocation && !/battle\.net/i.test(v.DisplayName || ''))
    .map((v) => ({ store: 'Battle.net', id: v.DisplayName, name: v.DisplayName, installDir: v.InstallLocation.replace(/"/g, ''), exe: null }));
}

/** Name and main executable from a MicrosoftGame.config. Pure; tested. */
function xboxGame(contentDir, xml) {
  const exe = /<Executable\s[^>]*Name="([^"]+)"/i.exec(xml)?.[1];
  const name = /DefaultDisplayName="([^"]+)"/i.exec(xml)?.[1] || path.win32.basename(path.win32.dirname(contentDir));
  return { store: 'Xbox', id: name, name, installDir: contentDir, exe: exe ? path.win32.basename(exe).toLowerCase() : null };
}

async function epic() {
  const dir = path.join(process.env.ProgramData || 'C:\\ProgramData', 'Epic', 'EpicGamesLauncher', 'Data', 'Manifests');
  let files = [];
  try { files = fs.readdirSync(dir).filter((f) => f.endsWith('.item')); } catch { return []; }
  const out = [];
  for (const f of files) {
    try {
      const g = epicGame(fs.readFileSync(path.join(dir, f), 'utf8'));
      if (g) out.push(g);
    } catch {
      // A manifest the launcher is rewriting.
    }
  }
  return out;
}

async function regGames(key, parse) {
  const res = await run('reg.exe', ['query', key, '/s'], { timeout: 10000 });
  return res.code === 0 ? parse(res.stdout) : [];
}

async function xbox() {
  const out = [];
  for (const letter of 'CDEFGHIJ') {
    const root = `${letter}:\\XboxGames`;
    let dirs = [];
    try { dirs = fs.readdirSync(root); } catch { continue; }
    for (const d of dirs) {
      const content = path.join(root, d, 'Content');
      try {
        out.push(xboxGame(content, fs.readFileSync(path.join(content, 'MicrosoftGame.config'), 'utf8')));
      } catch {
        // Not a game folder, or the config is not readable.
      }
    }
  }
  return out;
}

/** Every installed game we can read, plus which sources were found. */
async function installedGames() {
  const sources = {
    Steam: steam.installedGames().then((r) => r.games.map((g) => ({ store: 'Steam', id: g.appId, name: g.name, installDir: g.installDir, exe: null }))),
    Epic: epic(),
    GOG: regGames('HKLM\\SOFTWARE\\WOW6432Node\\GOG.com\\Games', gogGames),
    'Battle.net': regGames('HKLM\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall', blizzardGames),
    Xbox: xbox(),
  };
  const games = [];
  const found = {};
  for (const [store, promise] of Object.entries(sources)) {
    const list = await promise.catch(() => []);
    found[store] = list.length;
    games.push(...list);
  }
  games.sort((a, b) => a.name.localeCompare(b.name));
  return { games, found };
}

module.exports = { installedGames, epicGame, parseRegQuery, gogGames, blizzardGames, xboxGame };
