import { api, h, card, attempt, clear, when, fmt, icon, button, empty, pageHead, segmented, confirmModal, rate } from '../ui.js';
import { shared, navigate } from '../state.js';
import { drawFrameGraph, attachHover } from '../graph.js';

let root = null;
let liveEl = null;
let liveGraph = null;
let historyEl = null;
let detailEl = null;
let selected = null;
let lastLive = null;
let lastDetail = null;
let prevStatus = null;

const units = () => shared.settings.frameLog.units;

export async function render(el, openId) {
  root = el;
  selected = openId || null;
  const controls = h('div.row');
  root.append(pageHead('Performance', 'Frame times',
    'Logged with Intel PresentMon while a profile is active. Every session is saved as a CSV you can open anywhere.', controls));
  drawControls(controls);
  liveEl = h('div');
  historyEl = h('div', { style: 'margin-top:14px' });
  detailEl = h('div', { style: 'margin-top:14px' });
  root.append(liveEl, historyEl, detailEl);
  onPerf(await api.call('perf:live'));
  await renderHistory();
  if (selected) openDetail(selected);
  window.addEventListener('resize', redraw);
}

export function dispose() {
  window.removeEventListener('resize', redraw);
  root = liveEl = liveGraph = detailEl = historyEl = null;
}

export function onSettings() {
  if (!root) return;
  drawControls(root.querySelector('.page-head .row'));
  liveGraph = null;
  if (lastLive) onPerf(lastLive);
  renderHistory();
  if (lastDetail && detailEl?.firstChild) openDetail(lastDetail.id);
}

function drawControls(el) {
  const f = shared.settings.frameLog;
  clear(el).append(
    segmented([['fps', 'FPS'], ['ms', 'ms']], f.units, (v) => api.call('settings:update', { frameLog: { units: v } })),
    segmented([[30, '30s'], [60, '60s'], [120, '2m'], [300, '5m']], f.windowSeconds, (v) => api.call('settings:update', { frameLog: { windowSeconds: Number(v) } })));
}

function redraw() {
  if (lastLive && liveGraph) drawFrameGraph(liveGraph.canvas, lastLive.points, units());
  const c = detailEl?.querySelector('canvas');
  if (lastDetail && c) drawFrameGraph(c, lastDetail.points, units());
}

function bignum(label, fps, accent) {
  const r = rate(fps, units(), 0);
  return h('div.bignum', { class: accent ? 'accent' : '' }, h('div.v', r.v, h('small', r.unit)), h('div.k', label));
}

function graphBox() {
  const canvas = h('canvas.graph');
  const tip = h('div.graph-tip');
  attachHover(canvas, tip);
  return { canvas, el: h('div.graph-wrap', { style: 'margin-top:16px' }, canvas, tip) };
}

export function onPerf(p) {
  if (!liveEl) return;
  lastLive = p;
  if (prevStatus === 'recording' && p.status !== 'recording') renderHistory();
  prevStatus = p.status;

  if (p.available === false && p.status !== 'recording') {
    liveGraph = null;
    clear(liveEl).append(h('div.notice', icon('warn', 18), h('div.grow',
      h('strong', 'Frame logging is off: PresentMon was not found.'),
      h('div.muted', 'From source, run "npm run fetch:presentmon". Or point Settings → Tools at PresentMon.exe.'),
      button('Open Settings', () => navigate('settings'), { kind: 'small' }))));
    return;
  }
  if (p.status === 'error' || p.status === 'unavailable') {
    liveGraph = null;
    clear(liveEl).append(h('div.notice.bad', icon('warn', 18), h('div.grow', h('strong', 'Frame logging stopped'), h('div', p.message))));
    return;
  }
  if (p.status !== 'recording') {
    liveGraph = null;
    clear(liveEl).append(card(['frames', 'Live'], h('div.watch',
      h('div.radar', icon('frames', 20)),
      h('div', h('div', { style: 'font:600 17px var(--display)' }, 'Waiting for a game'),
        h('div.muted.small', p.lastMessage || 'Logging starts by itself when a profiled game starts.')))));
    return;
  }
  const s = p.recentStats;
  if (!liveGraph) {
    liveGraph = graphBox();
    liveGraph.stats = h('div.bignums');
    clear(liveEl).append(card(['frames', `Live · ${p.gameName}`],
      h('div.row.spread', liveGraph.stats, h('span.pill.good', h('span.dot.live'), p.app || 'capturing')),
      liveGraph.el,
      h('p.faint.small', { style: 'margin:8px 0 0' }, `Last ${shared.settings.frameLog.windowSeconds}s. Red bands are hitches: frames that took far longer than their neighbours.`)));
  }
  clear(liveGraph.stats).append(
    bignum('average', s.avgFps, true),
    bignum('1% low', s.low1Fps),
    h('div.bignum', h('div.v', p.totalFrames.toLocaleString()), h('div.k', 'frames logged')));
  drawFrameGraph(liveGraph.canvas, p.points, units());
}

async function renderHistory() {
  const list = await api.call('perf:list');
  if (!historyEl) return;
  clear(historyEl);
  if (!list.length) {
    historyEl.append(h('div.card', empty('frames', 'No saved sessions', 'Each time a profiled game closes, its frame log is saved here with average FPS and 1% lows.',
      button('Set up a profile', () => navigate('profiles'), { kind: 'small' }))));
    return;
  }
  const u = units();
  const cell = (fps, digits = 1) => { const r = rate(fps, u, digits); return `${r.v}`; };
  const rows = list.map((s) => h('tr.clickable', { class: s.id === selected ? 'selected' : '', onclick: (e) => openDetail(s.id, e.currentTarget) },
    h('td', when(s.startedAt)),
    h('td', s.gameName),
    h('td.num.num', `${Math.round(s.stats.durationS)}s`),
    h('td.num.num', cell(s.stats.avgFps)),
    h('td.num.num', cell(s.stats.low1Fps)),
    h('td.num.num', cell(s.stats.low01Fps))));
  historyEl.append(card(['activity', `Saved sessions · ${list.length}`], h('table',
    h('thead', h('tr', h('th', 'Started'), h('th', 'Game'), h('th.num', 'Length'), h('th.num', `Avg ${u}`), h('th.num', `1% low ${u}`), h('th.num', `0.1% low ${u}`))),
    h('tbody', rows))));
}

async function openDetail(id, tr) {
  selected = id;
  if (tr) {
    for (const r of historyEl.querySelectorAll('tr.selected')) r.classList.remove('selected');
    tr.classList.add('selected');
  }
  const s = await attempt(() => api.call('perf:get', id), 'Could not open the log');
  if (!s || !detailEl) return;
  lastDetail = s;
  const g = graphBox();
  clear(detailEl).append(card(['frames', `${s.gameName} · ${when(s.startedAt)}`],
    h('div.bignums',
      bignum('average', s.stats.avgFps, true),
      bignum('1% low', s.stats.low1Fps),
      bignum('0.1% low', s.stats.low01Fps),
      h('div.bignum', h('div.v', fmt(s.stats.maxFrameTimeMs, 0), h('small', 'ms')), h('div.k', 'worst frame')),
      h('div.bignum', h('div.v', s.stats.frames.toLocaleString()), h('div.k', 'frames'))),
    g.el,
    h('p.faint.small', `Captured ${s.app}. 1% low is the rate at the 99th-percentile frame time. File: ${s.csv}`),
    h('div.row',
      button('Show CSV in folder', () => api.call('perf:showCsv', id), { icon: 'folder' }),
      button('Delete', async () => {
        if (!(await confirmModal('Delete this frame log?', 'The CSV and its summary are removed permanently.', { ok: 'Delete', danger: true }))) return;
        if (await attempt(() => api.call('perf:delete', id))) {
          clear(detailEl);
          selected = null;
          lastDetail = null;
          renderHistory();
        }
      }, { kind: 'danger', icon: 'trash' }))));
  requestAnimationFrame(() => drawFrameGraph(g.canvas, s.points, units()));
  detailEl.scrollIntoView({ block: 'nearest' });
}
