'use strict';

// Incremental parser for PresentMon CSV output (1.x and 2.x column sets).
// Games often have more than one swap chain (launcher, overlay, the real 3D view);
// statistics use the swap chain with the most frames.

const { FrameSeries } = require('./series');

const FRAME_COLUMNS = ['MsBetweenPresents', 'FrameTime'];

class FrameCollector {
  constructor() {
    this.pending = '';
    this.columns = null;
    this.frameCol = -1;
    this.chains = new Map();
    this.lines = 0;
  }

  /** Feed raw CSV text in any chunk sizes. */
  push(text) {
    const data = this.pending + text;
    const parts = data.split(/\r?\n/);
    this.pending = parts.pop();
    for (const line of parts) this.line(line);
  }

  line(raw) {
    const line = raw.replace(/^﻿/, '').trim();
    if (!line) return;
    const cells = line.split(',');
    if (!this.columns) {
      this.columns = cells;
      this.frameCol = FRAME_COLUMNS.map((c) => cells.indexOf(c)).find((i) => i >= 0) ?? -1;
      this.appCol = cells.indexOf('Application');
      this.pidCol = cells.indexOf('ProcessID');
      this.chainCol = cells.indexOf('SwapChainAddress');
      if (this.frameCol < 0) throw new Error('PresentMon output has no frame-time column');
      return;
    }
    const ms = Number(cells[this.frameCol]);
    if (!Number.isFinite(ms) || ms <= 0) return;
    const key = `${cells[this.pidCol]}:${cells[this.chainCol]}`;
    let chain = this.chains.get(key);
    if (!chain) {
      chain = { app: cells[this.appCol], pid: Number(cells[this.pidCol]), series: new FrameSeries() };
      this.chains.set(key, chain);
    }
    chain.series.add(ms);
    this.lines++;
  }

  /** The busiest swap chain: { app, pid, series } or null. */
  primary() {
    let best = null;
    for (const c of this.chains.values()) if (!best || c.series.count > best.series.count) best = c;
    return best;
  }
}

module.exports = { FrameCollector };
