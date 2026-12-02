import { api, h, card, na, bytes, attempt, clear, clock, icon, button, empty, ago, rate } from '../ui.js';
import { shared, navigate } from '../state.js';
import { drawFrameGraph } from '../graph.js';

// The home screen is a set of panels the user can show, hide and reorder (Settings).
let timer = null;
let slots = {};
let hw = null;

export async function render(root) {
  const s = shared.settings;
  root.append(h('div.page-head', h('div', h('div.eyebrow', greeting()), h('h1', 'Your rig'))));
  const grid = h('div.grid-2');
  root.append(grid);
  slots = {};
  const visible = s.home.panels.filter((p) => p.visible);
  if (!visible.length) {
    grid.append(h('div.card.span-2', empty('home', 'The home screen is empty', 'Every panel is hidden. Turn some back on in Settings under Home layout.',
      button('Open Settings', () => navigate('settings'), { kind: 'primary' }))));
    return;
  }
  for (const p of visible) {
    slots[p.id] = h('div', { class: ['rig', 'tools'].includes(p.id) ? 'span-2' : '' });
    grid.append(slots[p.id]);
  }

  renderNow(shared.session);
  if (slots.rig || slots.telemetry) {
    fill('rig', card(null, h('div.muted', 'Reading hardware from Windows…')));
    hw = await attempt(() => api.call('hardware:get'), 'Hardware detection failed');
    const plans = await api.call('powerplans:list').catch(() => []);
    fill('rig', rigPanel(hw, plans));
    startTelemetry();
  }
  if (slots.lastSession) lastSession();
  if (slots.clips) recentClips();
  if (slots.tools) fill('tools', toolsPanel());
}

export function dispose() {
  clearInterval(timer);
  timer = null;
  slots = {};
}

export function onSession(s) {
  renderNow(s);
  if (!s.active) lastSession();
}

export function onClips() {
  recentClips();
}

function fill(id, content) {
  if (slots[id]) clear(slots[id]).append(content);
}

function greeting() {
  const hr = new Date().getHours();
  return hr < 5 ? 'Late night session' : hr < 12 ? 'Good morning' : hr < 18 ? 'Good afternoon' : 'Good evening';
}

// ---------- Now ----------

function renderNow(s) {
  if (!slots.now) return;
  const a = s?.active;
  if (a) {
    const items = [];
    if (a.powerPlan) items.push(['plan', `Power plan ${a.powerPlan.toName}`, `restores ${a.powerPlan.fromName}`]);
    for (const p of a.paused) items.push(['pause', `Paused ${p}`, 'resumes when the game closes']);
    for (const x of a.skipped) items.push(['warn', `${x.name} left running`, x.reason]);
    if (!items.length) items.push(['frames', 'Logging frame times only', null]);
    fill('now', card(['bolt', 'Now playing'],
      h('div.row.spread', h('div', h('div.hero-gpu', { style: 'font-size:28px' }, a.profileName), h('div.muted.num', `active ${clock(a.startedAt)}`)),
        button('Revert now', () => attempt(() => api.call('session:revert'), 'Revert failed'), { icon: 'undo' })),
      h('ul.changes', { style: 'margin-top:12px' }, items.map(([ic, t, d]) => h('li', { class: ic === 'warn' ? 'warn' : '' }, icon(ic, 16), h('div', t, d ? h('div.detail', d) : null))))));
    return;
  }
  const watching = shared.settings.watchForGames;
  fill('now', card(['eye', 'Now'],
    h('div.watch',
      h('div.radar', icon(watching ? 'eye' : 'pause', 20)),
      h('div.grow',
        h('div', { style: 'font:600 18px var(--display)' }, s?.pendingSnapshot ? 'Changes still applied' : watching ? 'On the scent' : 'Not watching'),
        h('div.muted.small', s?.pendingSnapshot
          ? 'An earlier session did not finish. Use "Restore now" at the top.'
          : watching ? 'Start a game that has a profile and it applies on its own.' : 'Watching for games is off in Settings.'))),
    h('div.row', { style: 'margin-top:14px' }, button('Profiles', () => navigate('profiles'), { icon: 'profiles', kind: 'small' }),
      button('New profile', () => navigate('profiles', 'new'), { icon: 'plus', kind: 'small' }))));
}

// ---------- Rig ----------

function shortGpu(name) {
  return (name || 'Unknown GPU').replace(/^(NVIDIA|AMD|Intel\(R\)|Intel)\s+/i, '').replace(/\(TM\)|\(R\)/gi, '');
}

function rigPanel(hw, plans) {
  if (!hw) return h('div.card', empty('chip', 'Hardware not available', 'Windows did not answer the hardware query. Try again, or check that WMI is working.', button('Try again', () => navigate('home'))));
  const gpu = hw.gpus.find((g) => g.active) || hw.gpus[0];
  const cpu = hw.cpus[0];
  const plan = plans.find((p) => p.active);
  const spec = (ic, value, label) => h('div.spec', icon(ic, 16), h('b', value ?? '–'), h('span', label));
  return h('div.card.hero',
    h('div.eyebrow', gpu ? `${gpu.vendor} graphics` : 'Graphics'),
    h('div.hero-gpu', gpu ? shortGpu(gpu.model) : 'No GPU reported'),
    h('div.hero-cpu', cpu?.model || na('CPU not reported')),
    h('div.hero-specs',
      gpu?.vramBytes ? spec('gpu', bytes(gpu.vramBytes), 'VRAM') : null,
      cpu?.cores ? spec('chip', `${cpu.cores}C / ${cpu.threads}T`, cpu.maxMHz ? `${(cpu.maxMHz / 1000).toFixed(1)} GHz` : '') : null,
      hw.memory.totalBytes ? spec('memory', bytes(hw.memory.totalBytes), hw.memory.speedMTs ? `${hw.memory.speedMTs} MT/s` : 'RAM') : null,
      gpu?.resolution ? spec('display', gpu.resolution.replace('x', '×'), gpu.refreshHz ? `${gpu.refreshHz} Hz` : '') : null,
      spec('plan', plan?.name || '–', 'power plan'),
      gpu ? spec('bolt', gpu.nvidiaDriver || gpu.driverVersion, 'driver') : null),
    hw.gpus.length > 1 ? h('div.faint.small', { style: 'margin-top:12px' }, `Also installed: ${hw.gpus.filter((g) => g !== gpu).map((g) => g.model).join(', ')}`) : null);
}

function startTelemetry() {
  if (!slots.telemetry) return;
  if (!hw?.telemetrySource) {
    fill('telemetry', card(['performance', 'Live GPU'], h('p.muted', 'Live load and temperature need a vendor tool. nvidia-smi was not found, so this is not available for this GPU.'),
      h('p.faint.small', 'Hitchhound shows nothing rather than guessing.')));
    return;
  }
  const body = h('div');
  fill('telemetry', card(['performance', 'Live GPU · nvidia-smi'], body));
  const meter = (label, pct, text, hot) => h('div.meter', h('span.muted', label),
    h('div.bar', h('i', { class: hot ? 'hot' : '', style: `width:${Math.max(0, Math.min(100, pct ?? 0))}%` })), h('span.val', text ?? '–'));
  const poll = async () => {
    const list = await api.call('hardware:telemetry').catch(() => null);
    if (!body.isConnected) return;
    const g = list?.[0];
    if (!g) return clear(body).append(na('nvidia-smi did not answer.'));
    clear(body).append(...[
      meter('Load', g.utilPct, g.utilPct == null ? null : `${g.utilPct}%`),
      meter('Temperature', g.tempC == null ? null : (g.tempC / 95) * 100, g.tempC == null ? null : `${g.tempC}°C`, g.tempC >= 83),
      meter('VRAM', g.memTotalMiB ? (g.memUsedMiB / g.memTotalMiB) * 100 : null, g.memUsedMiB == null ? null : `${(g.memUsedMiB / 1024).toFixed(1)} GB`),
      meter('Core clock', g.clockMHz == null ? null : (g.clockMHz / 3000) * 100, g.clockMHz == null ? null : `${g.clockMHz} MHz`),
      g.powerW != null ? meter('Power', null, `${g.powerW} W`) : null,
    ].filter(Boolean));
  };
  poll();
  timer = setInterval(poll, 2000);
}

// ---------- Last session ----------

async function lastSession() {
  if (!slots.lastSession) return;
  const list = await api.call('perf:list').catch(() => []);
  if (!slots.lastSession) return;
  if (!list.length) {
    fill('lastSession', card(['frames', 'Last session'], empty('frames', 'No sessions yet',
      'Play a game that has a profile and its frame times land here: average FPS, 1% lows and the hitches in between.')));
    return;
  }
  const s = await api.call('perf:get', list[0].id);
  const units = shared.settings.frameLog.units;
  const avg = rate(s.stats.avgFps, units);
  const low = rate(s.stats.low1Fps, units);
  const canvas = h('canvas.graph', { style: 'height:120px;margin-top:14px' });
  fill('lastSession', card(['frames', 'Last session'],
    h('div.row.spread', h('div', h('div', { style: 'font:600 18px var(--display)' }, s.gameName), h('div.faint.small', ago(s.endedAt))),
      button('Details', () => navigate('performance', s.id), { kind: 'small ghost' })),
    h('div.bignums', { style: 'margin-top:12px' },
      h('div.bignum.accent', h('div.v', avg.v, h('small', avg.unit)), h('div.k', 'average')),
      h('div.bignum', h('div.v', low.v, h('small', low.unit)), h('div.k', '1% low')),
      h('div.bignum', h('div.v', `${Math.round(s.stats.durationS / 60) || '<1'}`, h('small', 'min')), h('div.k', 'played'))),
    canvas));
  requestAnimationFrame(() => drawFrameGraph(canvas, s.points, units));
}

// ---------- Clips ----------

async function recentClips() {
  if (!slots.clips) return;
  const list = await api.call('clips:list').catch(() => []);
  if (!slots.clips) return;
  if (!shared.settings.clipFolder) {
    fill('clips', card(['clips', 'Recent clips'], empty('folder', 'No clip folder yet', 'Choose where recordings go, then press your record hotkey in any game.',
      button('Choose folder', () => navigate('settings'), { kind: 'primary small' }))));
    return;
  }
  if (!list.length) {
    fill('clips', card(['clips', 'Recent clips'], empty('rec', 'No clips yet', `Press ${shared.settings.hotkeys.toggleRecording?.replace(/\+/g, ' + ') || 'the record button'} to start recording.`)));
    return;
  }
  fill('clips', card(['clips', 'Recent clips'],
    h('div.stack-sm', list.slice(0, 4).map((c) => h('div.row.nowrap',
      h('span', { style: 'color:var(--accent-text)' }, icon('play', 16)),
      h('div.grow', h('div.truncate', c.name), h('div.faint.small', `${ago(c.modified)} · ${bytes(c.bytes)}`)),
      button('Play', () => attempt(() => api.call('clips:play', c.name), 'Could not play'), { kind: 'small ghost' })))),
    h('div', { style: 'margin-top:12px' }, button('All clips', () => navigate('clips'), { kind: 'small' }))));
}

// ---------- Tools ----------

function toolsPanel() {
  const info = shared.info;
  const env = info.clipEnv;
  const item = (ok, label, okText, badText) => h('div.spec', icon(ok ? 'check' : 'warn', 16), h('b', label), h('span', ok ? okText : badText));
  return card(['settings', 'Tools'], h('div.hero-specs', { style: 'margin-top:0' },
    item(Boolean(info.presentMon), 'PresentMon', 'frame times on', 'not found: frame logs off'),
    item(Boolean(env.ffmpeg), 'ffmpeg', env.encoders[0] ? `encoder ${env.encoders[0]}` : 'found', 'not found: clips off'),
    item(env.ddagrab, 'Desktop capture', 'Desktop Duplication', env.ffmpeg ? 'GDI fallback' : 'off')));
}
