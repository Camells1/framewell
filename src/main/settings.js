'use strict';

// Every user choice lives in one settings.json. normalizeSettings() turns anything on
// disk (partial, hand-edited, imported) into a complete valid object; updateSettings()
// applies UI changes and rejects invalid ones with a reason.

const { normalizeName, protectedNameReason } = require('./protection');
const { namingPatternError } = require('./names');

const SETTINGS_VERSION = 1;

const HOME_PANELS = ['rig', 'now', 'lastSession', 'telemetry', 'clips', 'tools'];
const ACCENTS = ['#ffb547', '#ff6b5a', '#5fd3a0', '#62b6ff', '#b58cff', '#f2f0e9'];

const DEFAULTS = Object.freeze({
  version: SETTINGS_VERSION,
  setupDone: false,
  appearance: { theme: 'system', accent: ACCENTS[0] },
  home: { panels: HOME_PANELS.map((id) => ({ id, visible: true })) },
  clipFolder: null,
  clipNaming: '{game}-{date}-{time}',
  hotkeys: { toggleRecording: 'Control+Alt+F9', saveReplay: 'Control+Alt+F10' },
  pausableProcesses: [],
  watchForGames: true,
  closeToTray: true,
  gpuInterface: false,
  detection: { suggest: true, decisions: {} },
  frameLog: { enabled: true, units: 'fps', windowSeconds: 60 },
  capture: { source: 'desktop', monitor: 0, fps: 60, encoder: 'auto', quality: 'balanced', audioDevice: null },
  replay: { autoStart: false, seconds: 60 },
  tools: { ffmpegPath: null, presentMonPath: null },
});

const MODIFIERS = new Set(['Control', 'Alt', 'Shift', 'Super']);
const KEY_RE = /^(?:[A-Z0-9]|F(?:[1-9]|1[0-9]|2[0-4])|Insert|Delete|Home|End|PageUp|PageDown|Pause|Scrolllock|num[0-9])$/;
const BARE_OK_RE = /^F(?:1[3-9]|2[0-4])$/;
const COLOR_RE = /^#[0-9a-f]{6}$/i;
const MAX_DECISIONS = 1000;

/** Per-executable answers to 'is this a game?', keyed by lower-case full path. */
function normalizeDecisions(raw) {
  const out = {};
  for (const [k, v] of Object.entries(raw && typeof raw === 'object' ? raw : {}).slice(-MAX_DECISIONS)) {
    if (typeof k === 'string' && k.length <= 400 && /\.exe$/i.test(k) && (v === 'game' || v === 'not-game')) out[k.toLowerCase()] = v;
  }
  return out;
}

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

/** Known panels in the saved order, unknown ones dropped, missing ones appended. */
function normalizePanels(list) {
  const out = [];
  for (const p of Array.isArray(list) ? list : []) {
    if (p && HOME_PANELS.includes(p.id) && !out.some((o) => o.id === p.id)) out.push({ id: p.id, visible: p.visible !== false });
  }
  for (const id of HOME_PANELS) if (!out.some((o) => o.id === id)) out.push({ id, visible: true });
  return out;
}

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

  const look = src.appearance || {};
  const frame = src.frameLog || {};
  const cap = src.capture || {};
  const replay = src.replay || {};
  const tools = src.tools || {};
  const naming = str(src.clipNaming, d.clipNaming);
  return {
    version: SETTINGS_VERSION,
    setupDone: bool(src.setupDone, d.setupDone),
    appearance: {
      theme: pick(look.theme, ['system', 'dark', 'light'], d.appearance.theme),
      accent: COLOR_RE.test(look.accent || '') ? look.accent.toLowerCase() : d.appearance.accent,
    },
    home: { panels: normalizePanels(src.home?.panels) },
    clipFolder: str(src.clipFolder, null),
    clipNaming: namingPatternError(naming) ? d.clipNaming : naming,
    hotkeys,
    pausableProcesses: pausable.sort(),
    watchForGames: bool(src.watchForGames, d.watchForGames),
    closeToTray: bool(src.closeToTray, d.closeToTray),
    gpuInterface: bool(src.gpuInterface, d.gpuInterface),
    detection: {
      suggest: bool(src.detection?.suggest, d.detection.suggest),
      decisions: normalizeDecisions(src.detection?.decisions),
    },
    frameLog: {
      enabled: bool(frame.enabled, d.frameLog.enabled),
      units: pick(frame.units, ['fps', 'ms'], d.frameLog.units),
      windowSeconds: pick(frame.windowSeconds, [30, 60, 120, 300], d.frameLog.windowSeconds),
    },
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
  if (patch.appearance?.accent !== undefined && !COLOR_RE.test(patch.appearance.accent)) errors.push('accent must be a colour like #ffb547');
  if (patch.clipNaming !== undefined) {
    const err = namingPatternError(patch.clipNaming);
    if (err) errors.push(`clip naming: ${err}`);
  }
  if (errors.length) return { settings: current, errors };
  const next = normalizeSettings({
    ...current,
    ...patch,
    appearance: { ...current.appearance, ...patch.appearance },
    home: patch.home || current.home,
    hotkeys: { ...current.hotkeys, ...patch.hotkeys },
    frameLog: { ...current.frameLog, ...patch.frameLog },
    detection: { ...current.detection, ...patch.detection },
    capture: { ...current.capture, ...patch.capture },
    replay: { ...current.replay, ...patch.replay },
    tools: { ...current.tools, ...patch.tools },
  });
  return { settings: next, errors };
}

/**
 * Defaults, keeping what is tied to this PC or was explicitly approved: the clip folder,
 * tool paths, the pausable list (each name was confirmed once), game/not-game answers
 * and the finished setup.
 */
function resetSettings(current) {
  return normalizeSettings({
    setupDone: current.setupDone,
    clipFolder: current.clipFolder,
    pausableProcesses: current.pausableProcesses,
    tools: current.tools,
    detection: { decisions: current.detection.decisions },
  });
}

module.exports = { DEFAULTS, HOME_PANELS, ACCENTS, normalizeSettings, updateSettings, resetSettings, hotkeyError };
