'use strict';

// Game detection, in layers. It is a heuristic: it suggests, the user decides. Nothing is
// ever applied to a program until the user has made a profile for it.
//
//   1. Installed-library match (Steam, Epic, GOG, Battle.net, Xbox app)    strongest
//   2. Running-process signals: a full-screen window without a title bar,
//      a Direct3D/Vulkan/OpenGL runtime loaded, GPU load, a game-store path
//   3. Known non-games (browsers, launchers, chat, streaming) are capped low
//   4. The user's own answer per executable overrides all of the above

const path = require('node:path');

const NOT_GAMES = new Set([
  // browsers
  'chrome.exe', 'msedge.exe', 'firefox.exe', 'brave.exe', 'opera.exe', 'opera_gx.exe', 'vivaldi.exe', 'arc.exe', 'iexplore.exe',
  // launchers and stores
  'steam.exe', 'steamwebhelper.exe', 'epicgameslauncher.exe', 'epicwebhelper.exe', 'battle.net.exe', 'galaxyclient.exe',
  'eadesktop.exe', 'origin.exe', 'upc.exe', 'ubisoftconnect.exe', 'riotclientservices.exe', 'riotclientux.exe',
  'xboxpcapp.exe', 'gamingservices.exe', 'playnite.desktopapp.exe', 'heroic.exe', 'itch.exe', 'minecraftlauncher.exe',
  // chat, streaming, recording, overlays
  'discord.exe', 'slack.exe', 'teams.exe', 'ms-teams.exe', 'zoom.exe', 'skype.exe', 'telegram.exe', 'whatsapp.exe',
  'obs64.exe', 'obs32.exe', 'streamlabs obs.exe', 'medal.exe', 'nvidia overlay.exe', 'nvidia app.exe', 'gamebar.exe',
  'spotify.exe', 'vlc.exe', 'mpc-hc64.exe', 'potplayermini64.exe', 'wmplayer.exe',
  // desktop and tools
  'explorer.exe', 'code.exe', 'devenv.exe', 'claude.exe', 'electron.exe', 'notepad.exe', 'powershell.exe', 'windowsterminal.exe',
  'blender.exe', 'unity.exe', 'unrealeditor.exe', 'photoshop.exe', 'msiafterburner.exe', 'rtss.exe',
]);

const GAME_PATH_RE = /\\(steamapps\\common|epic games|gog galaxy\\games|gog games|xboxgames|riot games|battle\.net|ubisoft game launcher\\games|ea games)\\/i;
const API_DLLS = { 'd3d12.dll': 'Direct3D 12', 'vulkan-1.dll': 'Vulkan', 'd3d11.dll': 'Direct3D 11', 'd3d9.dll': 'Direct3D 9', 'opengl32.dll': 'OpenGL' };

const LIKELY = 60;
const POSSIBLE = 35;

/** Graphics APIs among a process's loaded DLL names. */
function graphicsApis(modules) {
  return (modules || []).filter((m) => API_DLLS[m]).map((m) => API_DLLS[m]);
}

/** Installed game whose folder contains this executable, if any. */
function libraryMatch(exePath, libraries) {
  if (!exePath) return null;
  const p = exePath.toLowerCase();
  return libraries.find((g) => g.installDir && p.startsWith(g.installDir.toLowerCase().replace(/[\\/]+$/, '') + '\\')) || null;
}

/**
 * Score one program. signals: { name, path, fullscreen, apis: [], gpuPct (null = unknown), library }
 * Returns { score 0-100, verdict: 'likely' | 'possible' | 'unlikely', reasons: [] }.
 */
function scoreProgram(signals) {
  const reasons = [];
  let score = 0;
  const name = (signals.name || '').toLowerCase();
  if (signals.library) {
    score += 60;
    reasons.push(`installed by ${signals.library.store} as "${signals.library.name}"`);
  } else if (signals.path && GAME_PATH_RE.test(signals.path)) {
    score += 35;
    reasons.push('lives in a game-store folder');
  }
  if (signals.fullscreen) {
    score += 25;
    reasons.push('full-screen window');
  }
  const apis = signals.apis || [];
  if (apis.some((a) => a === 'Direct3D 12' || a === 'Vulkan')) {
    score += 20;
    reasons.push(`uses ${apis.filter((a) => a === 'Direct3D 12' || a === 'Vulkan').join(' and ')}`);
  } else if (apis.length) {
    score += 15;
    reasons.push(`uses ${apis.join(', ')}`);
  }
  if (signals.gpuPct != null) {
    if (signals.gpuPct >= 25) {
      score += 25;
      reasons.push(`GPU load ${Math.round(signals.gpuPct)}%`);
    } else if (signals.gpuPct >= 8) {
      score += 10;
      reasons.push(`GPU load ${Math.round(signals.gpuPct)}%`);
    }
  }
  if (NOT_GAMES.has(name)) {
    score = Math.min(score, 10);
    reasons.unshift('known browser, launcher or app, not a game');
  }
  score = Math.max(0, Math.min(100, score));
  if (!reasons.length) reasons.push('no game signals');
  return { score, verdict: score >= LIKELY ? 'likely' : score >= POSSIBLE ? 'possible' : 'unlikely', reasons };
}

/**
 * Combine everything for the running programs that have a window.
 * input: { windows: [{pid, fullscreen}], processes: [{pid, name, path}], modules(pid), gpu: {pid: pct} | null,
 *          libraries: [], decisions: {lowercasePath: 'game'|'not-game'}, profiled: Set<lowercase exe name> }
 */
function detectRunning({ windows, processes, modules, gpu, libraries, decisions, profiled }) {
  const byPid = new Map(processes.map((p) => [p.pid, p]));
  const seen = new Map();
  for (const w of windows) {
    const p = byPid.get(w.pid);
    if (!p?.path) continue;
    const key = p.path.toLowerCase();
    const prev = seen.get(key);
    if (prev) {
      prev.fullscreen ||= w.fullscreen;
      prev.pids.add(p.pid);
      continue;
    }
    seen.set(key, { name: p.name.toLowerCase(), path: p.path, fullscreen: w.fullscreen, pids: new Set([p.pid]) });
  }
  const out = [];
  for (const [key, c] of seen) {
    const pids = [...c.pids];
    const apis = [...new Set(pids.flatMap((pid) => graphicsApis(modules(pid))))];
    const gpuPct = gpu ? pids.reduce((sum, pid) => sum + (gpu[pid] || 0), 0) : null;
    const result = scoreProgram({ name: c.name, path: c.path, fullscreen: c.fullscreen, apis, gpuPct, library: libraryMatch(c.path, libraries) });
    out.push({
      exeName: c.name,
      exePath: c.path,
      title: path.win32.basename(c.path, '.exe'),
      decision: decisions[key] || null,
      hasProfile: profiled.has(c.name),
      ...result,
    });
  }
  return out.sort((a, b) => b.score - a.score);
}

/** Parse Get-Counter "GPU Engine" instance names into { pid: percent } (3D engines). Pure; tested. */
function parseGpuCounters(lines) {
  const out = {};
  for (const line of lines) {
    const m = /pid_(\d+)_.*engtype_3d\s+([\d.]+)/i.exec(line);
    if (m) out[Number(m[1])] = (out[Number(m[1])] || 0) + Number(m[2]);
  }
  return out;
}

module.exports = { scoreProgram, detectRunning, libraryMatch, graphicsApis, parseGpuCounters, NOT_GAMES, LIKELY, POSSIBLE };
