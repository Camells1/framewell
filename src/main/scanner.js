'use strict';

// Runs game detection against the live system. A full scan (on request) also reads
// per-process GPU load, which takes a few seconds; the background watcher skips that
// and only looks at programs it has not seen before, once each.

const { EventEmitter } = require('node:events');
const win32 = require('./system/win32');
const { topLevelWindows, loadedModules } = require('./system/windows');
const libraries = require('./system/libraries');
const { powershellJson } = require('./system/exec');
const { detectRunning, parseGpuCounters, LIKELY } = require('./detect');

const WATCH_MS = 10000;
const LIBRARY_TTL_MS = 30 * 60 * 1000;

async function gpuByPid() {
  const lines = await powershellJson(
    "@((Get-Counter '\\GPU Engine(*engtype_3D)\\Utilization Percentage' -ErrorAction SilentlyContinue).CounterSamples | Where-Object CookedValue -gt 0.5 | ForEach-Object { '{0} {1}' -f $_.InstanceName, $_.CookedValue }) | ConvertTo-Json -Compress",
    { timeout: 15000 },
  ).catch(() => null);
  return lines ? parseGpuCounters(Array.isArray(lines) ? lines : [lines]) : null;
}

class GameScanner extends EventEmitter {
  /** getSettings(), getProfiles(), extraLibraries: games to add to the library list (tests). */
  constructor({ getSettings, getProfiles, extraLibraries = [] }) {
    super();
    Object.assign(this, { getSettings, getProfiles, extraLibraries });
    this.library = null;
    this.libraryAt = 0;
    this.seen = new Set();
  }

  async libraries(refresh = false) {
    if (refresh || !this.library || Date.now() - this.libraryAt > LIBRARY_TTL_MS) {
      const res = await libraries.installedGames();
      this.library = { games: [...res.games, ...this.extraLibraries], found: res.found };
      this.libraryAt = Date.now();
    }
    return this.library;
  }

  async scan({ withGpu = true, onlyNew = false } = {}) {
    const lib = await this.libraries();
    const windows = topLevelWindows();
    const pids = new Set(windows.map((w) => w.pid));
    const processes = win32.listProcesses().filter((p) => pids.has(p.pid) && p.pid !== process.pid);
    for (const p of processes) p.path = win32.imagePath(p.pid);
    const fresh = onlyNew ? processes.filter((p) => p.path && !this.seen.has(p.path.toLowerCase())) : processes;
    if (onlyNew && !fresh.length) return [];
    const settings = this.getSettings();
    const profiled = new Set(this.getProfiles().filter((p) => p.target?.type === 'exe').map((p) => p.target.exeName));
    return detectRunning({
      windows: windows.filter((w) => fresh.some((p) => p.pid === w.pid)),
      processes: fresh,
      modules: loadedModules,
      gpu: withGpu ? await gpuByPid() : null,
      libraries: lib.games,
      decisions: settings.detection.decisions,
      profiled,
    });
  }

  /** Background: suggest each new, undecided, likely game once per run. */
  startWatching() {
    this.timer = setInterval(async () => {
      if (!this.getSettings().detection.suggest || !this.getSettings().watchForGames) return;
      try {
        const results = await this.scan({ withGpu: false, onlyNew: true });
        for (const r of results) {
          this.seen.add(r.exePath.toLowerCase());
          if (r.score >= LIKELY && !r.decision && !r.hasProfile) this.emit('suggest', r);
        }
      } catch (err) {
        this.emit('error', err);
      }
    }, WATCH_MS);
  }

  stop() {
    clearInterval(this.timer);
  }
}

module.exports = { GameScanner };
