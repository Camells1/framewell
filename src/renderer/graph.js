// Frame-time graph on a canvas. The line is the average per bucket; the worst frame in
// each bucket is drawn as a soft band so stutters (hitches) stay visible. Units are FPS
// or milliseconds; common refresh targets get a dashed guide; hover shows exact values.

const TARGETS = [30, 60, 144, 240];

function css(name) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

function niceTop(v) {
  for (const top of [8, 20, 40, 60, 80, 100, 160, 200, 300, 400, 600, 1000]) if (v <= top) return top;
  return Math.ceil(v / 500) * 500;
}

/** points: [{ t, avg, max }] (seconds, ms, ms); units: 'fps' | 'ms' */
export function drawFrameGraph(canvas, points, units = 'fps') {
  const dpr = window.devicePixelRatio || 1;
  const w = canvas.clientWidth;
  const hgt = canvas.clientHeight;
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(hgt * dpr);
  const ctx = canvas.getContext('2d');
  ctx.scale(dpr, dpr);
  ctx.font = `11px ${css('--body')}`;
  const c = { line: css('--line'), faint: css('--faint'), accent: css('--accent'), bad: css('--bad') };

  const pad = { l: 46, r: 14, t: 12, b: 24 };
  const pw = w - pad.l - pad.r;
  const ph = hgt - pad.t - pad.b;
  canvas._layout = null;
  if (!points.length || pw <= 0 || ph <= 0) {
    ctx.fillStyle = c.faint;
    ctx.fillText('Waiting for frames…', pad.l, pad.t + 18);
    return;
  }

  const fps = units === 'fps';
  const val = (ms) => (fps ? 1000 / ms : ms);
  const line = points.map((p) => val(p.avg));
  const worst = points.map((p) => val(p.max));
  // Scale to the 99th percentile so a single huge hitch does not flatten the rest.
  const sorted = [...(fps ? line : worst)].sort((a, b) => a - b);
  const top = niceTop(sorted[Math.floor(sorted.length * 0.99)] * 1.15);
  const t0 = points[0].t - (points[1] ? points[1].t - points[0].t : 0);
  const t1 = points[points.length - 1].t;
  const x = (t) => pad.l + ((t - t0) / Math.max(0.001, t1 - t0)) * pw;
  const y = (v) => pad.t + ph - (Math.min(Math.max(v, 0), top) / top) * ph;

  ctx.lineWidth = 1;
  for (let i = 0; i <= 4; i++) {
    const v = (top / 4) * i;
    const yy = Math.round(y(v)) + 0.5;
    ctx.strokeStyle = c.line;
    ctx.beginPath();
    ctx.moveTo(pad.l, yy);
    ctx.lineTo(pad.l + pw, yy);
    ctx.stroke();
    ctx.fillStyle = c.faint;
    ctx.textAlign = 'right';
    ctx.fillText(`${Math.round(v)}${i === 4 ? (fps ? ' fps' : ' ms') : ''}`, pad.l - 8, yy + 4);
  }
  ctx.setLineDash([3, 4]);
  let lastLabelY = -100;
  for (const target of TARGETS) {
    const v = fps ? target : 1000 / target;
    if (v >= top * 0.97 || v <= top * 0.05) continue;
    const yy = Math.round(y(v)) + 0.5;
    ctx.strokeStyle = c.faint;
    ctx.globalAlpha = 0.6;
    ctx.beginPath();
    ctx.moveTo(pad.l, yy);
    ctx.lineTo(pad.l + pw, yy);
    ctx.stroke();
    ctx.globalAlpha = 1;
    if (Math.abs(yy - lastLabelY) < 14) continue;
    lastLabelY = yy;
    ctx.textAlign = 'left';
    ctx.fillStyle = c.faint;
    ctx.fillText(`${target} Hz`, pad.l + 6, yy - 4);
  }
  ctx.setLineDash([]);
  ctx.textAlign = 'center';
  ctx.fillStyle = c.faint;
  for (let i = 0; i <= 4; i++) {
    const t = t0 + ((t1 - t0) / 4) * i;
    ctx.fillText(`${Math.round(t)}s`, x(t), hgt - 6);
  }

  // Hitch band: from the average down (fps) or up (ms) to the worst frame.
  ctx.fillStyle = c.bad;
  ctx.globalAlpha = 0.35;
  points.forEach((p, i) => {
    if (p.max > p.avg * 1.5) ctx.fillRect(x(p.t) - 1, Math.min(y(line[i]), y(worst[i])), 2, Math.abs(y(worst[i]) - y(line[i])));
  });
  ctx.globalAlpha = 1;

  const grad = ctx.createLinearGradient(0, pad.t, 0, pad.t + ph);
  grad.addColorStop(0, `${c.accent}55`);
  grad.addColorStop(1, `${c.accent}00`);
  ctx.beginPath();
  points.forEach((p, i) => (i ? ctx.lineTo(x(p.t), y(line[i])) : ctx.moveTo(x(p.t), y(line[i]))));
  ctx.lineTo(x(t1), pad.t + ph);
  ctx.lineTo(x(points[0].t), pad.t + ph);
  ctx.closePath();
  ctx.fillStyle = grad;
  ctx.fill();

  ctx.strokeStyle = c.accent;
  ctx.lineWidth = 1.8;
  ctx.lineJoin = 'round';
  ctx.beginPath();
  points.forEach((p, i) => (i ? ctx.lineTo(x(p.t), y(line[i])) : ctx.moveTo(x(p.t), y(line[i]))));
  ctx.stroke();

  canvas._layout = { points, line, worst, x, y, pad, pw, fps };
}

/** Hover readout. Call once per canvas; it reads the latest layout on every move. */
export function attachHover(canvas, tip) {
  canvas.addEventListener('mousemove', (e) => {
    const L = canvas._layout;
    if (!L) return;
    const rect = canvas.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    let best = 0;
    for (let i = 1; i < L.points.length; i++) if (Math.abs(L.x(L.points[i].t) - mx) < Math.abs(L.x(L.points[best].t) - mx)) best = i;
    const p = L.points[best];
    const unit = L.fps ? 'fps' : 'ms';
    const fmt = (v) => (L.fps ? Math.round(v) : v.toFixed(1));
    tip.textContent = `${p.t.toFixed(1)}s  avg ${fmt(L.line[best])} ${unit}  worst ${fmt(L.worst[best])} ${unit}`;
    tip.style.left = `${L.x(p.t)}px`;
    tip.style.top = `${L.y(L.line[best])}px`;
    tip.style.display = 'block';
  });
  canvas.addEventListener('mouseleave', () => { tip.style.display = 'none'; });
}
