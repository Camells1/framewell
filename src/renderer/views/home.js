import { api, h, card, kv, na, bytes, attempt, clear, since } from '../ui.js';
import { shared, navigate } from '../state.js';

let timer = null;
let sessionCard = null;

export async function render(root) {
  root.append(h('h1', 'Home'), h('p.lead', 'Your hardware, and what Stillframe is doing right now.'));
  sessionCard = h('div');
  root.append(sessionCard);
  renderSession(shared.session);

  const hwWrap = h('div', card(null, h('span.muted', 'Reading hardware from Windows…')));
  root.append(hwWrap);
  const toolsWrap = h('div');
  root.append(toolsWrap);

  const [hw, plans] = await Promise.all([
    attempt(() => api.call('hardware:get'), 'Hardware detection failed'),
    attempt(() => api.call('powerplans:list'), 'Could not read power plans'),
  ]);
  if (!hwWrap.isConnected) return;
  clear(hwWrap).append(hardwareCards(hw, plans));
  renderTools(toolsWrap);

  if (hw?.telemetrySource) {
    const tele = h('div');
    hwWrap.append(tele);
    const poll = async () => {
      const t = await api.call('hardware:telemetry').catch(() => null);
      if (tele.isConnected) clear(tele).append(telemetryCard(t));
    };
    poll();
    timer = setInterval(poll, 2000);
  }
}

export function dispose() {
  clearInterval(timer);
  timer = null;
}

export function onSession(s) {
  renderSession(s);
}

function renderSession(s) {
  if (!sessionCard) return;
  clear(sessionCard);
  const a = s?.active;
  if (!a) {
    sessionCard.append(card('Session',
      h('p.muted', s?.pendingSnapshot
        ? 'Changes from an earlier session are still applied. Use "Restore now" at the top.'
        : 'No profiled game is running. Stillframe applies a profile when its game starts and undoes it when the game closes.'),
      h('button.btn', { onclick: () => navigate('profiles') }, 'Manage profiles')));
    return;
  }
  const plan = a.powerPlan ? 'switched for this session' : 'unchanged';
  sessionCard.append(card(`Active: ${a.profileName}`,
    kv([
      ['Running for', since(a.startedAt)],
      ['Game process', a.gamePids.join(', ')],
      ['Power plan', plan],
      ['Paused', a.paused.length ? a.paused.join(', ') : 'nothing'],
      a.skipped.length ? ['Not paused', a.skipped.map((x) => `${x.name}: ${x.reason}`).join('; ')] : null,
    ]),
    h('div.row', { style: 'margin-top:12px' },
      h('button.btn', { onclick: () => attempt(() => api.call('session:revert'), 'Revert failed') }, 'Revert now'),
      h('span.faint', 'Undoes every change now; the profile will not re-apply until the game restarts.'))));
}

function hardwareCards(hw, plans) {
  if (!hw) return card('Hardware', na('Hardware information could not be read.'));
  const active = plans?.find((p) => p.active);
  const gpuCards = hw.gpus.length
    ? hw.gpus.map((g) => card(hw.gpus.length > 1 ? `GPU (${g.active ? 'driving a display' : 'no display'})` : 'GPU', kv([
      ['Model', g.model],
      ['Vendor', g.vendor],
      ['Driver', g.nvidiaDriver ? `${g.nvidiaDriver} (${g.driverVersion})` : g.driverVersion],
      ['Video memory', g.vramBytes ? bytes(g.vramBytes) : null],
      ['Display', g.resolution ? `${g.resolution}${g.refreshHz ? ` @ ${g.refreshHz} Hz` : ''}` : null],
    ])))
    : [card('GPU', na('No display adapter reported by Windows.'))];
  return h('div.grid',
    hw.cpus.map((c) => card('CPU', kv([
      ['Model', c.model],
      ['Cores / threads', c.cores ? `${c.cores} / ${c.threads}` : null],
      ['Max clock', c.maxMHz ? `${(c.maxMHz / 1000).toFixed(2)} GHz` : null],
    ]))),
    gpuCards,
    card('Memory', kv([
      ['Installed', hw.memory.totalBytes ? bytes(hw.memory.totalBytes) : null],
      ['Modules', hw.memory.modules],
      ['Speed', hw.memory.speedMTs ? `${hw.memory.speedMTs} MT/s` : null],
    ])),
    card('System', kv([
      ['Power plan', active?.name],
      ['Windows', hw.os ? `${hw.os.name} (build ${hw.os.build})` : null],
    ])),
  );
}

function telemetryCard(list) {
  if (!list?.length) return card('Live GPU telemetry', na('nvidia-smi did not answer.'));
  return card('Live GPU telemetry (nvidia-smi)', h('div.grid', list.map((g) => h('div', kv([
    ['GPU', g.name],
    ['Load', g.utilPct == null ? null : `${g.utilPct}%`],
    ['Temperature', g.tempC == null ? null : `${g.tempC} °C`],
    ['Core clock', g.clockMHz == null ? null : `${g.clockMHz} MHz`],
    ['Memory used', g.memUsedMiB == null ? null : `${g.memUsedMiB} / ${g.memTotalMiB} MiB`],
    ['Power draw', g.powerW == null ? null : `${g.powerW} W`],
  ])))));
}

async function renderTools(el) {
  const info = shared.info || (await api.call('app:info').catch(() => null));
  if (!info || !el.isConnected) return;
  const env = info.clipEnv;
  el.append(card('Tools', kv([
    ['Frame times', info.presentMon ? `PresentMon found` : na('PresentMon not found: frame logging is off')],
    ['Clips', env.ffmpeg ? `ffmpeg found` : na('ffmpeg not found: clips are off')],
    ['Video encoders', env.encoders.length ? env.encoders.join(', ') : null],
    ['Desktop capture', env.ffmpeg ? (env.ddagrab ? 'Desktop Duplication (ddagrab)' : 'GDI (gdigrab)') : null],
    ['GPU telemetry', na('only with nvidia-smi (NVIDIA)')],
  ])));
  const tele = el.querySelector('dl.kv dd:last-child');
  api.call('hardware:get').then((hw) => {
    if (hw.telemetrySource) clear(tele).append('nvidia-smi');
    else clear(tele).append(na('no vendor tool found for this GPU'));
  }).catch(() => {});
}
