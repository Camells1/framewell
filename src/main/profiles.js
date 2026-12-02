'use strict';

const crypto = require('node:crypto');
const path = require('node:path');
const { normalizeName } = require('./protection');

const GUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Helper executables that live next to many games but are never the game itself.
const STEAM_HELPER_RE = /^(unitycrashhandler(32|64)?|crashreportclient|crashpad_handler|cefprocess|steamwebhelper|easyanticheat.*|be(service|launcher).*|.*setup|.*redist.*|vc_redist.*|dxsetup)\.exe$/i;

/**
 * Validate a profile coming from the UI. `pausable` is the user's allowed list from Settings;
 * a profile can only pause processes on that list.
 * Returns { profile, errors }.
 */
function validateProfile(input, { pausable, now = () => new Date().toISOString() }) {
  const errors = [];
  const name = typeof input.name === 'string' ? input.name.trim().slice(0, 80) : '';
  if (!name) errors.push('Name is required.');

  let target = null;
  const t = input.target || {};
  if (t.type === 'exe') {
    const exeName = normalizeName(t.exeName || (t.exePath ? path.win32.basename(t.exePath) : ''));
    if (!exeName.endsWith('.exe') || /[\\/]/.test(exeName)) errors.push('Pick a game .exe.');
    else target = { type: 'exe', exeName, exePath: typeof t.exePath === 'string' ? t.exePath : null };
  } else if (t.type === 'steam') {
    const appId = String(t.appId || '');
    if (!/^\d+$/.test(appId)) errors.push('Steam app id must be a number.');
    else if (typeof t.installDir !== 'string' || !path.win32.isAbsolute(t.installDir)) errors.push('Steam game install folder is unknown.');
    else target = { type: 'steam', appId, appName: String(t.appName || appId), installDir: t.installDir };
  } else {
    errors.push('Choose a game: a running game, an .exe or a Steam game.');
  }

  let powerPlan = null;
  if (input.powerPlan) {
    if (GUID_RE.test(input.powerPlan)) powerPlan = input.powerPlan.toLowerCase();
    else errors.push('Unknown power plan.');
  }

  const allowed = new Set(pausable);
  const pauseProcesses = [];
  for (const raw of Array.isArray(input.pauseProcesses) ? input.pauseProcesses : []) {
    const n = normalizeName(raw);
    if (!allowed.has(n)) errors.push(`${n} is not on the pausable list in Settings.`);
    else if (target?.type === 'exe' && n === target.exeName) errors.push('A profile cannot pause its own game.');
    else if (!pauseProcesses.includes(n)) pauseProcesses.push(n);
  }

  const notes = typeof input.notes === 'string' ? input.notes.slice(0, 4000) : '';
  const stamp = now();
  const profile = {
    id: typeof input.id === 'string' && input.id ? input.id : crypto.randomUUID(),
    name,
    target,
    powerPlan,
    pauseProcesses,
    recordFrames: input.recordFrames !== false,
    notes,
    createdAt: input.createdAt || stamp,
    updatedAt: stamp,
  };
  return { profile, errors };
}

/** Does this running process belong to the profile's game? proc: { name, path } */
function processMatches(profile, proc) {
  const t = profile.target;
  if (!t) return false;
  if (t.type === 'exe') return normalizeName(proc.name) === t.exeName;
  if (t.type === 'steam') {
    if (!proc.path || STEAM_HELPER_RE.test(proc.name)) return false;
    const dir = t.installDir.toLowerCase().replace(/[\\/]+$/, '') + '\\';
    return proc.path.toLowerCase().startsWith(dir);
  }
  return false;
}

/**
 * First profile (in list order) whose game is running.
 * Returns { profile, processes } with all matching processes, or null.
 */
function findRunningProfile(profiles, processes) {
  for (const profile of profiles) {
    const matching = processes.filter((p) => processMatches(profile, p));
    if (matching.length) return { profile, processes: matching };
  }
  return null;
}

const needsPaths = (profiles) => profiles.some((p) => p.target?.type === 'steam');

module.exports = { validateProfile, processMatches, findRunningProfile, needsPaths };
