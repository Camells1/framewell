'use strict';

// Constant-memory frame-time accumulator for one swap chain. A session of any length
// costs about 0.6 MB plus 0.1 MB per hour: a 0.01 ms histogram for exact-enough percentiles, one graph
// bucket per quarter second, and a ring of the most recent frames for the live graph.
// The full per-frame data is in the CSV on disk, never in memory.

const BIN_MS = 0.01;
const BINS = 20000; // 0 to 200 ms; slower frames go to `slow`
const RING = 1 << 16; // 65,536 recent frames: 5 minutes at 218 FPS
const SLICE_MS = 250; // graph resolution

const round = (v, d = 1) => (v == null ? null : Math.round(v * 10 ** d) / 10 ** d);

class FrameSeries {
  constructor() {
    this.hist = new Uint32Array(BINS);
    this.slow = [];
    this.count = 0;
    this.sum = 0;
    this.max = 0;
    this.ring = new Float64Array(RING);
    this.ringPos = 0;
    this.slices = []; // [sumMs, count, maxMs] per quarter second of play
  }

  add(ms) {
    if (!(ms > 0) || !Number.isFinite(ms)) return;
    this.count++;
    this.sum += ms;
    if (ms > this.max) this.max = ms;
    const bin = Math.floor(ms / BIN_MS);
    if (bin < BINS) this.hist[bin]++;
    else this.slow.push(ms);
    this.ring[this.ringPos++ % RING] = ms;
    const s = Math.floor((this.sum - ms) / SLICE_MS);
    const b = this.slices[s] || (this.slices[s] = [0, 0, 0]);
    b[0] += ms;
    b[1]++;
    if (ms > b[2]) b[2] = ms;
  }

  /** Frame time at percentile p (0-100), to 0.01 ms. */
  percentile(p) {
    if (!this.count) return null;
    let rank = Math.max(1, Math.ceil((p / 100) * this.count));
    for (let i = 0; i < BINS; i++) {
      rank -= this.hist[i];
      if (rank <= 0) return (i + 1) * BIN_MS;
    }
    const slow = [...this.slow].sort((a, b) => a - b);
    return slow[Math.min(slow.length - 1, rank - 1)];
  }

  stats() {
    if (!this.count) return { frames: 0, durationS: 0, avgFps: null, low1Fps: null, low01Fps: null, maxFrameTimeMs: null };
    return {
      frames: this.count,
      durationS: round(this.sum / 1000, 2),
      avgFps: round((this.count * 1000) / this.sum),
      low1Fps: round(1000 / this.percentile(99)),
      low01Fps: round(1000 / this.percentile(99.9)),
      maxFrameTimeMs: round(this.max, 2),
    };
  }

  /** The most recent frames covering `seconds` (capped by the ring size), oldest first. */
  recent(seconds) {
    const n = Math.min(this.count, RING);
    const out = [];
    let ms = 0;
    for (let i = 1; i <= n && ms < seconds * 1000; i++) {
      const v = this.ring[(this.ringPos - i + RING * 2) % RING];
      out.push(v);
      ms += v;
    }
    return out.reverse();
  }

  /** Whole-session graph from the quarter-second buckets: at most maxPoints [{ t, avg, max }]. */
  points(maxPoints = 800) {
    const secs = this.slices;
    const size = Math.max(1, Math.ceil(secs.length / maxPoints));
    const out = [];
    for (let i = 0; i < secs.length; i += size) {
      let sum = 0;
      let count = 0;
      let max = 0;
      for (let j = i; j < Math.min(secs.length, i + size); j++) {
        const b = secs[j];
        if (!b) continue;
        sum += b[0];
        count += b[1];
        if (b[2] > max) max = b[2];
      }
      if (count) out.push({ t: round((Math.min(i + size, secs.length) * SLICE_MS) / 1000, 2), avg: round(sum / count, 2), max: round(max, 2) });
    }
    return out;
  }
}

module.exports = { FrameSeries };
