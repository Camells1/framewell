'use strict';

// One frame-time log per game session: PresentMon's raw CSV plus a small JSON
// summary (stats and graph points) next to it.

const fs = require('node:fs');
const path = require('node:path');
const { PresentMonCapture } = require('./presentmon');
const { frameStats, graphPoints } = require('./stats');
const { uniqueName } = require('../names');
const { readJson, writeJson } = require('../store');


/** The frames covering the last `seconds` of play. */
function lastSeconds(frames, seconds) {
  let ms = 0;
  let i = frames.length;
  while (i > 0 && ms < seconds * 1000) ms += frames[--i];
  return frames.slice(i);
}

class PerfLog {
  /** dir: sessions folder; locate(): PresentMon path or null. */
  constructor({ dir, locate, log, windowSeconds = () => 60 }) {
    Object.assign(this, { dir, locate, log, windowSeconds });
    this.capture = null;
    this.state = { status: 'idle' };
    this.listeners = new Set();
  }

  onChange(fn) {
    this.listeners.add(fn);
  }

  emit() {
    for (const fn of this.listeners) fn(this.live());
  }

  available() {
    return Boolean(this.locate());
  }

  start({ gameName, processNames }) {
    const exe = this.locate();
    if (!exe) {
      this.state = { status: 'unavailable', message: 'PresentMon not found. Frame logging is off. Run "npm run fetch:presentmon" or set its path in Settings.' };
      this.emit();
      return;
    }
    fs.mkdirSync(this.dir, { recursive: true });
    const csvName = uniqueName(gameName, '.csv', (n) => fs.existsSync(path.join(this.dir, n)));
    const csvPath = path.join(this.dir, csvName);
    this.state = { status: 'recording', gameName, csvPath, startedAt: new Date().toISOString() };
    this.capture = new PresentMonCapture({
      exe,
      processNames,
      csvPath,
      onUpdate: () => this.emit(),
      onExit: (c) => {
        if (c.error && this.state.status === 'recording') {
          this.state = { ...this.state, status: 'error', message: c.error };
          this.log.write({ action: 'perf.capture', ok: false, error: c.error });
          this.emit();
        }
      },
    });
    this.capture.start();
    this.emit();
  }

  /** Current stats for the UI while a capture runs. */
  live() {
    const primary = this.capture?.collector.primary();
    const recent = lastSeconds(primary?.frames || [], this.windowSeconds());
    return {
      ...this.state,
      app: primary?.app || null,
      totalFrames: primary?.frames.length || 0,
      recentStats: frameStats(recent),
      points: graphPoints(recent, 300),
    };
  }

  /** Stop capturing and save the summary. Returns the summary, or null if nothing was captured. */
  async stop() {
    const capture = this.capture;
    if (!capture) return null;
    await capture.stop();
    this.capture = null;
    const primary = capture.collector.primary();
    const { csvPath, gameName, startedAt } = this.state;
    if (!primary) {
      fs.rmSync(csvPath, { force: true });
      const message = capture.error || 'No frames were captured for this game.';
      this.state = { status: 'idle', lastMessage: message };
      this.emit();
      return null;
    }
    const summary = {
      id: path.basename(csvPath, '.csv'),
      gameName,
      app: primary.app,
      startedAt,
      endedAt: new Date().toISOString(),
      csv: path.basename(csvPath),
      stats: frameStats(primary.frames),
      points: graphPoints(primary.frames, 800),
    };
    writeJson(csvPath.replace(/\.csv$/, '.json'), summary);
    this.log.write({ action: 'perf.saved', detail: `Frame log saved: ${summary.csv} (${summary.stats.frames} frames, avg ${summary.stats.avgFps} FPS)` });
    this.state = { status: 'idle' };
    this.emit();
    return summary;
  }

  list() {
    let files = [];
    try {
      files = fs.readdirSync(this.dir).filter((f) => f.endsWith('.json'));
    } catch {
      return [];
    }
    return files
      .map((f) => readJson(path.join(this.dir, f), null))
      .filter(Boolean)
      .map(({ points, ...rest }) => rest)
      .sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  }

  get(id) {
    if (!/^[\w.-]+$/.test(id)) return null;
    return readJson(path.join(this.dir, `${id}.json`), null);
  }

  csvPath(id) {
    return /^[\w.-]+$/.test(id) ? path.join(this.dir, `${id}.csv`) : null;
  }

  remove(id) {
    if (!/^[\w.-]+$/.test(id)) return;
    fs.rmSync(path.join(this.dir, `${id}.json`), { force: true });
    fs.rmSync(path.join(this.dir, `${id}.csv`), { force: true });
  }
}

module.exports = { PerfLog };
