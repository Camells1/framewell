// Frame-time graph on a canvas: average frame time per bucket as a line, the worst
// frame in each bucket as a faint band so stutters stay visible.

const COLORS = { grid: '#2a2f3a', label: '#6b7283', line: '#6aa9ff', spike: 'rgba(239,107,107,0.35)' };

// Axis tops whose quarters are round numbers.
function niceMax(v) {
  for (const top of [8, 20, 40, 60, 100, 200, 400, 1000]) if (v <= top) return top;
  return Math.ceil(v / 1000) * 1000;
}

/** points: [{ t, avg, max }] (seconds, ms, ms) */
export function drawFrameGraph(canvas, points) {
  const dpr = window.devicePixelRatio || 1;
  const w = canvas.clientWidth;
  const hgt = canvas.clientHeight;
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(hgt * dpr);
  const ctx = canvas.getContext('2d');
  ctx.scale(dpr, dpr);
  ctx.clearRect(0, 0, w, hgt);
  ctx.font = '11px "Segoe UI", sans-serif';

  const pad = { l: 48, r: 54, t: 10, b: 22 };
  const pw = w - pad.l - pad.r;
  const ph = hgt - pad.t - pad.b;
  if (!points.length || pw <= 0 || ph <= 0) {
    ctx.fillStyle = COLORS.label;
    ctx.fillText('No frames yet', pad.l, pad.t + 16);
    return;
  }

  // Scale to the 99th percentile of bucket maxima so one huge hitch does not flatten the graph.
  const maxima = points.map((p) => p.max).sort((a, b) => a - b);
  const yMax = niceMax(Math.max(maxima[Math.floor(maxima.length * 0.99)] || 0, ...points.map((p) => p.avg)) * 1.15);
  const t0 = points[0].t - (points[1] ? points[1].t - points[0].t : 0);
  const t1 = points[points.length - 1].t;
  const x = (t) => pad.l + ((t - t0) / Math.max(0.001, t1 - t0)) * pw;
  const y = (ms) => pad.t + ph - (Math.min(ms, yMax) / yMax) * ph;

  ctx.strokeStyle = COLORS.grid;
  ctx.fillStyle = COLORS.label;
  ctx.lineWidth = 1;
  for (let i = 0; i <= 4; i++) {
    const ms = (yMax / 4) * i;
    const yy = Math.round(y(ms)) + 0.5;
    ctx.beginPath();
    ctx.moveTo(pad.l, yy);
    ctx.lineTo(pad.l + pw, yy);
    ctx.stroke();
    ctx.textAlign = 'right';
    ctx.fillText(`${ms.toFixed(ms < 10 ? 1 : 0)} ms`, pad.l - 6, yy + 4);
    ctx.textAlign = 'left';
    if (ms > 0) ctx.fillText(`${Math.round(1000 / ms)} fps`, pad.l + pw + 6, yy + 4);
  }
  ctx.textAlign = 'center';
  for (let i = 0; i <= 4; i++) {
    const t = t0 + ((t1 - t0) / 4) * i;
    ctx.fillText(`${Math.round(t)}s`, x(t), hgt - 6);
  }

  ctx.fillStyle = COLORS.spike;
  for (const p of points) {
    if (p.max > p.avg * 1.5) ctx.fillRect(x(p.t) - 1, y(p.max), 2, y(p.avg) - y(p.max));
  }

  ctx.strokeStyle = COLORS.line;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  points.forEach((p, i) => (i ? ctx.lineTo(x(p.t), y(p.avg)) : ctx.moveTo(x(p.t), y(p.avg))));
  ctx.stroke();
}
