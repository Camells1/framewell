'use strict';

const { normalizeName, protectedNameReason } = require('./protection');

const SETTINGS_VERSION = 1;

const DEFAULTS = Object.freeze({
  version: SETTINGS_VERSION,
  clipFolder: null,
  hotkeys: { toggleRecording: 'Control+Alt+F9', saveReplay: 'Control+Alt+F10' },
  pausableProcesses: [],
  watchForGames: true,
  frameLog: true,
  capture: { source: 'desktop', monitor: 0, fps: 60, encoder: 'auto', quality: 'balanced', audioDevice: null },
  replay: { autoStart: false, seconds: 60 },
  tools: { ffmpegPath: null, presentMonPath: null },
});

const MODIFIERS = new Set(['Control', 'Alt', 'Shift', 'Super']);
const KEY_RE = /^(?:[A-Z0-9]|F(?:[1-9]|1[0-9]|2[0-4])|Insert|Delete|Home|End|PageUp|PageDown|Pause|Scrolllock|num[0-9])$/;
const BARE_OK_RE = /^F(?:1[3-9]|2[0-4])$/;

/**
 * Validate an Electron accelerator for a global hotkey. Returns an error string or null.
 * A modifier is required (except F13-F24) so a hotkey never steals a key the game uses.
 */
function hotkeyError(accel) {
  if (typeof accel !== 'string' || !accel) return 'empty';
  const parts = accel.split('+');
  const key = parts.pop();
  if (!KEY_RE.test(key)) return `unsupported key "${key}"`;
  const mods = new Set();
  for (const m of parts) {
    if (!MODIFIERS.has(m)) return `unsupported modifier "${m}"`;
    if (mods.has(m)) return `repeated modifier "${m}"`;
    mods.add(m);
  }
  if (mods.size === 0 && !BARE_OK_RE.test(key)) return 'needs at least one modifier (Ctrl, Alt, Shift or Win)';
  return null;
}

const pick = (value, allowed, fallback) => (allowed.includes(value) ? value : fallback);
const str = (value, fallback) => (typeof value === 'string' && value.trim() ? value.trim() : fallback);
const bool = (value, fallback) => (typeof value === 'boolean' ? value : fallback);
const int = (value, min, max, fallback) => (Number.isInteger(value) && value >= min && value <= max ? value : fallback);

/** Turn whatever is on disk (old, partial or hand-edited) into a complete, valid settings object. */
function normalizeSettings(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const d = DEFAULTS;

  const hotkeys = {};
  for (const [name, fallback] of Object.entries(d.hotkeys)) {
    const value = src.hotkeys?.[name];
    hotkeys[name] = value === null ? null : hotkeyError(value) ? fallback : value;
  }

  const pausable = [];
  for (const name of Array.isArray(src.pausableProcesses) ? src.pausableProcesses : []) {
    const n = normalizeName(name);
    if (!protectedNameReason(n) && !pausable.includes(n)) pausable.push(n);
  }

  const cap = src.capture || {};
  const replay = src.replay || {};
  const tools = src.tools || {};
  return {
    version: SETTINGS_VERSION,
    clipFolder: str(src.clipFolder, null),
    hotkeys,
    pausableProcesses: pausable.sort(),
    watchForGames: bool(src.watchForGames, d.watchForGames),
    frameLog: bool(src.frameLog, d.frameLog),
    capture: {
      source: pick(cap.source, ['desktop', 'window'], d.capture.source),
      monitor: int(cap.monitor, 0, 15, d.capture.monitor),
      fps: pick(cap.fps, [30, 60], d.capture.fps),
      encoder: str(cap.encoder, d.capture.encoder),
      quality: pick(cap.quality, ['small', 'balanced', 'high'], d.capture.quality),
      audioDevice: str(cap.audioDevice, null),
    },
    replay: {
      autoStart: bool(replay.autoStart, d.replay.autoStart),
      seconds: int(replay.seconds, 15, 300, d.replay.seconds),
    },
    tools: {
      ffmpegPath: str(tools.ffmpegPath, null),
      presentMonPath: str(tools.presentMonPath, null),
    },
  };
}

/** Apply a partial update from the UI. Rejects invalid input instead of silently fixing it. */
function updateSettings(current, patch) {
  const errors = [];
  if (patch.hotkeys) {
    for (const [name, value] of Object.entries(patch.hotkeys)) {
      if (!(name in DEFAULTS.hotkeys)) errors.push(`unknown hotkey "${name}"`);
      else if (value !== null) {
        const err = hotkeyError(value);
        if (err) errors.push(`${name}: ${err}`);
      }
    }
    const merged = { ...current.hotkeys, ...patch.hotkeys };
    const used = Object.values(merged).filter(Boolean);
    if (new Set(used).size !== used.length) errors.push('two actions use the same hotkey');
  }
  if (patch.pausableProcesses) {
    for (const name of patch.pausableProcesses) {
      const err = protectedNameReason(name);
      if (err) errors.push(`${name}: ${err}`);
    }
  }
  if (errors.length) return { settings: current, errors };
  const next = normalizeSettings({
    ...current,
    ...patch,
    hotkeys: { ...current.hotkeys, ...patch.hotkeys },
    capture: { ...current.capture, ...patch.capture },
    replay: { ...current.replay, ...patch.replay },
    tools: { ...current.tools, ...patch.tools },
  });
  return { settings: next, errors };
}

module.exports = { DEFAULTS, normalizeSettings, updateSettings, hotkeyError };
