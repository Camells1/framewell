import { api, h, card, na, attempt, clear, toast } from '../ui.js';
import { shared } from '../state.js';

let root = null;
let settings = null;
let hotkeyState = null;

const HOTKEY_LABELS = { toggleRecording: 'Start / stop recording', saveReplay: 'Save replay' };

export async function render(el) {
  root = el;
  ({ settings, hotkeys: hotkeyState } = await api.call('settings:get'));
  draw();
}

export function dispose() {
  root = null;
}

async function update(patch, okText) {
  const res = await attempt(() => api.call('settings:update', patch), 'Setting not saved');
  if (!res) return draw();
  ({ settings, hotkeys: hotkeyState } = res);
  if (okText) toast(okText);
  draw();
}

function draw() {
  if (!root) return;
  clear(root);
  root.append(h('h1', 'Settings'), h('p.lead', 'Stored in settings.json inside the data folder.'));
  root.append(general(), clipsCard(), hotkeysCard(), pausableCard(), toolsCard(), dataCard());
}

function toggle(label, checked, onchange, hint) {
  const box = h('input', { type: 'checkbox', checked, onchange: () => onchange(box.checked) });
  return h('label.check', box, h('span', label, hint ? h('div.faint', hint) : null));
}

function select(value, options, onchange) {
  const el = h('select', { onchange: () => onchange(el.value) },
    options.map(([v, label]) => h('option', { value: v, selected: String(v) === String(value) }, label)));
  return el;
}

function general() {
  return card('General', h('div.stack',
    toggle('Watch for games and apply their profiles', settings.watchForGames, (v) => update({ watchForGames: v }),
      'Checks the process list every 2 seconds. No other information is read.'),
    toggle('Log frame times while a profile is active', settings.frameLog, (v) => update({ frameLog: v }),
      'Needs PresentMon. Each profile can also turn this off.')));
}

function clipsCard() {
  const c = settings.capture;
  const env = shared.info?.clipEnv || { encoders: [] };
  const displays = shared.info?.displays || 1;
  const audioSel = h('select', { onchange: () => update({ capture: { audioDevice: audioSel.value || null } }) },
    h('option', { value: '' }, 'No audio'),
    c.audioDevice ? h('option', { value: c.audioDevice, selected: true }, c.audioDevice) : null);
  api.call('clips:audioDevices').then((devices) => {
    for (const d of devices) if (d !== c.audioDevice) audioSel.append(h('option', { value: d }, d));
  }).catch(() => {});

  return card('Clips', h('div.stack',
    h('label.field', h('span', 'Clip folder'), h('div.row',
      h('code', settings.clipFolder || 'not chosen'),
      h('button.btn.small', { onclick: async () => { const s = await attempt(() => api.call('settings:pickClipFolder')); if (s) { settings = s; draw(); } } }, 'Choose…'))),
    h('div.grid',
      h('label.field', h('span', 'Record'), select(c.source, [['desktop', 'Display'], ['window', 'Game window (when a profile is active)']], (v) => update({ capture: { source: v } }))),
      h('label.field', h('span', 'Display'), select(c.monitor, Array.from({ length: Math.max(displays, c.monitor + 1) }, (_, i) => [i, `Display ${i + 1}${i === 0 ? ' (main)' : ''}`]), (v) => update({ capture: { monitor: Number(v) } }))),
      h('label.field', h('span', 'Frame rate'), select(c.fps, [[30, '30 fps'], [60, '60 fps']], (v) => update({ capture: { fps: Number(v) } }))),
      h('label.field', h('span', 'Quality'), select(c.quality, [['small', 'Smaller files'], ['balanced', 'Balanced'], ['high', 'High']], (v) => update({ capture: { quality: v } }))),
      h('label.field', h('span', 'Encoder'), select(c.encoder, [['auto', `Automatic${env.encoders[0] ? ` (${env.encoders[0]})` : ''}`], ...env.encoders.map((e) => [e, e])], (v) => update({ capture: { encoder: v } }))),
      h('label.field', h('span', 'Audio input (optional)'), audioSel),
      h('label.field', h('span', 'Replay buffer length'), select(settings.replay.seconds, [[30, '30 seconds'], [60, '60 seconds'], [120, '2 minutes']], (v) => update({ replay: { seconds: Number(v) } })))),
    h('p.faint', 'Audio uses a DirectShow input such as a microphone or "Stereo Mix". Game sound is only captured if your audio driver offers a Stereo Mix style device. Game-window capture uses GDI and can show a black image for some full-screen games; Display capture works for those.'),
    toggle('Turn on the replay buffer automatically while a profile is active', settings.replay.autoStart, (v) => update({ replay: { autoStart: v } }))));
}

const KEY_NAMES = { ' ': null, Insert: 'Insert', Delete: 'Delete', Home: 'Home', End: 'End', PageUp: 'PageUp', PageDown: 'PageDown', Pause: 'Pause', ScrollLock: 'Scrolllock' };

function accelFromEvent(e) {
  let key = null;
  if (/^Key[A-Z]$/.test(e.code)) key = e.code.slice(3);
  else if (/^Digit[0-9]$/.test(e.code)) key = e.code.slice(5);
  else if (/^Numpad[0-9]$/.test(e.code)) key = `num${e.code.slice(6)}`;
  else if (/^F([1-9]|1[0-9]|2[0-4])$/.test(e.key)) key = e.key;
  else key = KEY_NAMES[e.key] ?? null;
  if (!key) return null;
  const mods = [];
  if (e.ctrlKey) mods.push('Control');
  if (e.altKey) mods.push('Alt');
  if (e.shiftKey) mods.push('Shift');
  if (e.metaKey) mods.push('Super');
  return [...mods, key].join('+');
}

function hotkeysCard() {
  const rows = Object.entries(HOTKEY_LABELS).map(([action, label]) => {
    const st = hotkeyState?.[action];
    const accel = settings.hotkeys[action];
    const input = h('button.hotkey-input', accel ? accel.replace(/\+/g, ' + ') : 'Disabled');
    input.addEventListener('focus', () => { input.textContent = 'Press the new combination… (Esc cancels)'; });
    input.addEventListener('blur', () => { input.textContent = accel ? accel.replace(/\+/g, ' + ') : 'Disabled'; });
    input.addEventListener('keydown', (e) => {
      e.preventDefault();
      if (e.key === 'Escape') return input.blur();
      if (['Control', 'Alt', 'Shift', 'Meta'].includes(e.key)) return;
      const next = accelFromEvent(e);
      if (!next) { input.textContent = 'That key is not supported. Try another.'; return; }
      update({ hotkeys: { [action]: next } }, `Hotkey set: ${next}`);
    });
    const status = !accel ? h('span.pill', 'disabled')
      : st?.registered ? h('span.pill.good', 'active') : h('span.pill.bad', st?.reason || 'not registered');
    return h('tr', h('td', label), h('td', input), h('td', status),
      h('td', accel ? h('button.btn.small', { onclick: () => update({ hotkeys: { [action]: null } }) }, 'Disable') : null));
  });
  return card('Hotkeys', h('table', h('tbody', rows)),
    h('p.faint', 'Click a field and press the keys. A modifier (Ctrl, Alt, Shift or Win) is required, except for F13–F24. Windows tells Stillframe only when these exact combinations are pressed; no other keys are seen or stored.'));
}

function pausableCard() {
  const chips = settings.pausableProcesses.map((n) => h('span.chip', n,
    h('button', { title: `Remove ${n}`, onclick: async () => { const s = await attempt(() => api.call('settings:removePausable', n)); if (s) { settings = s; draw(); } } }, '×')));
  const picker = h('div');
  const input = h('input', { type: 'text', placeholder: 'program.exe' });
  const add = async (name) => {
    const s = await attempt(() => api.call('settings:addPausable', name), 'Not added');
    if (s) { settings = s; draw(); }
  };
  const showRunning = async () => {
    clear(picker).append(h('p.muted', 'Listing running programs…'));
    const list = await attempt(() => api.call('settings:pausableCandidates'));
    clear(picker);
    if (!list) return;
    const fresh = list.filter((p) => !settings.pausableProcesses.includes(p.name));
    if (!fresh.length) return picker.append(na('Nothing else to add.'));
    picker.append(h('div.picker', fresh.map((p) => h('button', { onclick: () => add(p.name) }, p.name, h('small', p.path)))));
  };
  return card('Programs that profiles may pause', h('div.stack',
    h('p.muted', 'A profile can only pause programs on this list. Windows, security, driver and anti-cheat processes are refused, and so is anything in the Windows folder or running as a service.'),
    chips.length ? h('div.chips', chips) : na('The list is empty.'),
    h('div.row', h('div', { style: 'width:240px' }, input),
      h('button.btn', { onclick: () => input.value.trim() && add(input.value.trim()) }, 'Add'),
      h('button.btn', { onclick: showRunning }, 'Pick from running programs')),
    picker));
}

function toolsCard() {
  const info = shared.info || {};
  const pick = async (kind) => {
    const s = await attempt(() => api.call('settings:pickTool', kind));
    if (s) { settings = s; refreshInfo(); }
  };
  const reset = (key) => update({ tools: { [key]: null } }).then(refreshInfo);
  return card('Tools', h('table', h('tbody',
    h('tr', h('td', 'ffmpeg'), h('td', h('code', settings.tools.ffmpegPath || info.clipEnv?.ffmpeg || 'not found')),
      h('td.num', h('div.row', { style: 'justify-content:flex-end' }, h('button.btn.small', { onclick: () => pick('ffmpeg') }, 'Browse…'),
        settings.tools.ffmpegPath ? h('button.btn.small', { onclick: () => reset('ffmpegPath') }, 'Use bundled') : null))),
    h('tr', h('td', 'PresentMon'), h('td', h('code', settings.tools.presentMonPath || info.presentMon || 'not found')),
      h('td.num', h('div.row', { style: 'justify-content:flex-end' }, h('button.btn.small', { onclick: () => pick('presentMon') }, 'Browse…'),
        settings.tools.presentMonPath ? h('button.btn.small', { onclick: () => reset('presentMonPath') }, 'Use bundled') : null))))));
}

async function refreshInfo() {
  shared.info = await api.call('app:info');
  draw();
}

function dataCard() {
  return card('Data and privacy', h('div.stack',
    h('div.row', h('code', shared.info?.dataDir || ''), h('button.btn.small', { onclick: () => api.call('settings:openDataDir') }, 'Open folder')),
    h('p.faint', 'Stillframe makes no network connections: no telemetry, no update checks, no accounts. Settings, profiles, frame logs and the change log stay in this folder.')));
}
