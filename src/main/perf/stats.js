'use strict';

// Frame-time statistics. Definitions (also in the README):
//   average FPS = frames / total frame time
//   1% low      = FPS at the 99th-percentile frame time
//   0.1% low    = FPS at the 99.9th-percentile frame time

function percentile(sorted, p) {
  if (!sorted.length) return null;
  const rank = Math.ceil((p / 100) * sorted.length) - 1;
  return sorted[Math.min(sorted.length - 1, Math.max(0, rank))];
}

const fps = (ms) => (ms > 0 ? 1000 / ms : null);
const round = (v, d = 1) => (v == null ? null : Math.round(v * 10 ** d) / 10 ** d);

/** frameTimes: array of milliseconds between presents. */
function frameStats(frameTimes) {
  const valid = Float64Array.from(frameTimes.filter((t) => Number.isFinite(t) && t > 0));
  if (!valid.length) return { frames: 0, durationS: 0, avgFps: null, low1Fps: null, low01Fps: null, maxFrameTimeMs: null };
  let total = 0;
  for (const t of valid) total += t;
  const sorted = valid.slice().sort();
  return {
    frames: valid.length,
    durationS: round(total / 1000, 2),
    avgFps: round((valid.length * 1000) / total),
    low1Fps: round(fps(percentile(sorted, 99))),
    low01Fps: round(fps(percentile(sorted, 99.9))),
    maxFrameTimeMs: round(sorted[sorted.length - 1], 2),
  };
}

/**
 * Reduce a frame-time series to at most `maxPoints` buckets for the graph:
 * [{ t: seconds since start, avg: ms, max: ms }]. Keeping the max per bucket keeps stutters visible.
 */
function graphPoints(frameTimes, maxPoints = 600) {
  const n = frameTimes.length;
  if (!n) return [];
  const size = Math.max(1, Math.ceil(n / maxPoints));
  const out = [];
  let elapsed = 0;
  for (let i = 0; i < n; i += size) {
    let sum = 0;
    let max = 0;
    const end = Math.min(n, i + size);
    for (let j = i; j < end; j++) {
      sum += frameTimes[j];
      if (frameTimes[j] > max) max = frameTimes[j];
    }
    elapsed += sum;
    out.push({ t: round(elapsed / 1000, 2), avg: round(sum / (end - i), 2), max: round(max, 2) });
  }
  return out;
}

module.exports = { frameStats, graphPoints, percentile };
