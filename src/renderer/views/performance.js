import { api, h, card, na, attempt, clear, when, fmt } from '../ui.js';
import { drawFrameGraph } from '../graph.js';

let root = null;
let liveEl = null;
let liveCanvas = null;
let detailEl = null;
let historyEl = null;
let selected = null;

export async function render(el) {
  root = el;
  root.append(h('h1', 'Performance'), h('p.lead', 'Frame times are logged while a profile is active, using Intel PresentMon. Each session is saved as a CSV.'));
  liveEl = h('div');
  historyEl = h('div');
  detailEl = h('div');
  root.append(liveEl, historyEl, detailEl);
  onPerf(await api.call('perf:live'));
  await renderHistory();
  window.addEventListener('resize', redraw);
}

export function dispose() {
  window.removeEventListener('resize', redraw);
  root = liveEl = liveCanvas = detailEl = historyEl = null;
}

let lastDetail = null;
function redraw() {
  if (lastDetail && detailEl?.querySelector('canvas')) drawFrameGraph(detailEl.querySelector('canvas'), lastDetail.points);
}

function statBlock(label, value) {
  return h('div', h('div.stat-label', label), h('div.big', value));
}

let prevStatus = null;

export function onPerf(p) {
  if (!liveEl) return;
  if (prevStatus === 'recording' && p.status !== 'recording') renderHistory();
  prevStatus = p.status;
  if (p.available === false && p.status !== 'recording') {
    clear(liveEl).append(h('div.notice', 'PresentMon was not found, so frame-time logging is disabled. Run "npm run fetch:presentmon" (from source) or set the path to PresentMon.exe in Settings.'));
    liveCanvas = null;
    return;
  }
  if (p.status === 'error' || p.status === 'unavailable') {
    clear(liveEl).append(h('div.notice.bad', p.message));
    liveCanvas = null;
    return;
  }
  if (p.status !== 'recording') {
    clear(liveEl).append(card('Live', h('p.muted', p.lastMessage || 'Nothing is being logged. Logging starts automatically when a profiled game starts.')));
    liveCanvas = null;
    return;
  }
  const s = p.recentStats;
  const stats = h('div.row', { style: 'gap:36px' },
    statBlock('Avg FPS (recent)', fmt(s.avgFps)),
    statBlock('1% low (recent)', fmt(s.low1Fps)),
    statBlock('Frames logged', p.totalFrames.toLocaleString()));
  if (!liveCanvas) {
    liveCanvas = h('canvas.graph');
    clear(liveEl).append(card(`Live: ${p.gameName}${p.app ? ` (${p.app})` : ''}`, h('div.stats'), liveCanvas));
  }
  clear(liveEl.querySelector('.stats')).append(stats);
  drawFrameGraph(liveCanvas, p.points);
}

async function renderHistory() {
  const list = await api.call('perf:list');
  if (!historyEl) return;
  clear(historyEl);
  if (!list.length) {
    historyEl.append(card('Saved sessions', na('No frame logs yet.')));
    return;
  }
  const rows = list.map((s) => {
    const tr = h('tr.clickable', { onclick: () => openDetail(s.id, tr) },
      h('td', when(s.startedAt)),
      h('td', s.gameName),
      h('td.num', `${Math.round(s.stats.durationS)}s`),
      h('td.num', fmt(s.stats.avgFps, 1)),
      h('td.num', fmt(s.stats.low1Fps, 1)),
      h('td.num', fmt(s.stats.low01Fps, 1)));
    if (s.id === selected) tr.classList.add('selected');
    return tr;
  });
  historyEl.append(card('Saved sessions', h('table',
    h('thead', h('tr', h('th', 'Started'), h('th', 'Game'), h('th.num', 'Length'), h('th.num', 'Avg FPS'), h('th.num', '1% low'), h('th.num', '0.1% low'))),
    h('tbody', rows))));
}

async function openDetail(id, tr) {
  selected = id;
  for (const r of historyEl.querySelectorAll('tr.selected')) r.classList.remove('selected');
  tr?.classList.add('selected');
  const s = await attempt(() => api.call('perf:get', id), 'Could not open the log');
  if (!s || !detailEl) return;
  lastDetail = s;
  const canvas = h('canvas.graph');
  clear(detailEl).append(card(`${s.gameName} · ${when(s.startedAt)}`,
    h('div.row', { style: 'gap:36px;margin-bottom:12px' },
      statBlock('Avg FPS', fmt(s.stats.avgFps, 1)),
      statBlock('1% low', fmt(s.stats.low1Fps, 1)),
      statBlock('0.1% low', fmt(s.stats.low01Fps, 1)),
      statBlock('Worst frame', fmt(s.stats.maxFrameTimeMs, 1, ' ms')),
      statBlock('Frames', s.stats.frames.toLocaleString())),
    canvas,
    h('p.faint', `Captured process: ${s.app}. 1% low is the FPS at the 99th-percentile frame time. File: ${s.csv}`),
    h('div.row',
      h('button.btn', { onclick: () => api.call('perf:showCsv', id) }, 'Show CSV in folder'),
      h('button.btn.danger', {
        onclick: async () => {
          if (await attempt(() => api.call('perf:delete', id))) {
            clear(detailEl);
            selected = null;
            renderHistory();
          }
        },
      }, 'Delete'))));
  drawFrameGraph(canvas, s.points);
}
