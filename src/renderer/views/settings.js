import { api, h, card, na, attempt, clear, toast, button, segmented, pageHead, confirmModal, modal } from '../ui.js';
import { shared } from '../state.js';

let root = null;
let hotkeyState = null;

const ACCENTS = [['#ffb547', 'Amber'], ['#ff6b5a', 'Ember'], ['#5fd3a0', 'Moss'], ['#62b6ff', 'Glacier'], ['#b58cff', 'Dusk'], ['#f2f0e9', 'Bone']];
const PANEL_NAMES = { now: 'Now playing', rig: 'Your rig', telemetry: 'Live GPU', lastSession: 'Last session', clips: 'Recent clips', tools: 'Tools' };
const HOTKEY_LABELS = { toggleRecording: 'Start / stop recording', saveReplay: 'Save instant replay' };

export async function render(el) {
  root = el;
  ({ hotkeys: hotkeyState } = await api.call('settings:get'));
  draw();
}

export function dispose() {
  root = null;
}

export function onSettings() {
  draw();
}

const S = () => shared.settings;

async function update(patch, okText) {
  const res = await attempt(() => api.call('settings:update', patch), 'Setting not saved');
  if (res) {
    hotkeyState = res.hotkeys;
    if (okText) toast(okText);
  }
  draw();
}

export function accentPicker(value, onpick) {
  const custom = h('input', { type: 'color', value, title: 'Custom colour', onchange: () => onpick(custom.value) });
  return h('div.swatches',
    ACCENTS.map(([c, name]) => h('button.swatch', { class: c === value ? 'on' : '', style: `background:${c}`, title: name, 'aria-label': name, onclick: () => onpick(c) })),
    custom);
}

function section(id, title, ...body) {
  return h('div.card', { id: `set-${id}`, style: 'margin-top:14px' }, h('h2', title), ...body);
}

function toggle(label, checked, onchange, hint) {
  const box = h('input', { type: 'checkbox', checked, onchange: () => onchange(box.checked) });
  return h('label.check', box, h('span', label, hint ? h('div.faint.small', hint) : null));
}

function select(value, options, onchange) {
  const el = h('select', { onchange: () => onchange(el.value) },
    options.map(([v, label, locked]) => h('option', { value: v, selected: String(v) === String(value), disabled: !!locked }, label)));
  return el;
}

function draw() {
  if (!root) return;
  const scroll = root.scrollTop;
  clear(root);
  const jump = [['look', 'Appearance'], ['watch', 'General'], ['home', 'Home'], ['clips', 'Clips'], ['frames', 'Frame log'], ['keys', 'Hotkeys'], ['pause', 'Pausing'], ['tools', 'Tools'], ['backup', 'Backup']];
  root.append(
    pageHead('Settings', 'Make it yours', 'Everything here lives in one settings.json in the data folder.'),
    h('div.row', jump.map(([id, label]) => button(label, () => document.getElementById(`set-${id}`)?.scrollIntoView({ behavior: 'smooth' }), { kind: 'small ghost' }))),
    appearance(), homeLayout(), general(), clipsSection(), frameLog(), hotkeys(), pausable(), tools(), backup(), dataAndReset());
  root.scrollTop = scroll;
}

function appearance() {
  const s = S();
  return section('look', 'Appearance',
    h('div.grid-2',
      h('div', h('span.label', 'Theme'), segmented([['system', 'System'], ['dark', 'Dark'], ['light', 'Light']], s.appearance.theme, (v) => update({ appearance: { theme: v } }))),
      h('div', h('span.label', 'Accent colour'), accentPicker(s.appearance.accent, (accent) => update({ appearance: { accent } })))));
}

function homeLayout() {
  const panels = S().home.panels;
  const save = (next) => update({ home: { panels: next } });
  const moveBy = (i, d) => {
    const next = panels.map((p) => ({ ...p }));
    [next[i], next[i + d]] = [next[i + d], next[i]];
    save(next);
  };
  return section('home', 'Home layout',
    h('p.muted.small', { style: 'margin-top:-6px' }, 'Which panels the home screen shows, top to bottom.'),
    h('table', h('tbody', panels.map((p, i) => h('tr',
      h('td', toggle(PANEL_NAMES[p.id], p.visible, (v) => save(panels.map((x) => (x.id === p.id ? { ...x, visible: v } : x))))),
      h('td.num', h('div.row.nowrap', { style: 'justify-content:flex-end' },
        button('Up', () => moveBy(i, -1), { kind: 'ghost small', title: 'Move up', disabled: i === 0 }),
        button('Down', () => moveBy(i, 1), { kind: 'ghost small', title: 'Move down', disabled: i === panels.length - 1 }))))))));
}

function general() {
  const s = S();
  return section('watch', 'General', h('div.stack',
    toggle('Watch for games and apply their profiles', s.watchForGames, (v) => update({ watchForGames: v }),
      'Checks the list of running programs every 2 seconds. Only games you made a profile for are ever changed.'),
    toggle('Suggest programs that look like games', s.detection.suggest, (v) => update({ detection: { suggest: v } }),
      'Every 10 seconds, new windowed programs are scored once. You are asked; nothing is applied.'),
    toggle('Closing the window keeps Framewell in the tray', s.closeToTray, (v) => update({ closeToTray: v }),
      'The window is unloaded to save memory; profiles, hotkeys and recording keep working. Quit from the tray menu.'),
    toggle('Draw this window with the GPU', s.gpuInterface, (v) => update({ gpuInterface: v }, 'Applies the next time Framewell starts'),
      'Off keeps video memory and GPU time for your game and uses less RAM. Takes effect after a restart.'),
    h('div', button('Quit Framewell', () => api.call('app:quit'), { kind: 'ghost small' }), h('span.faint.small', ' Undoes any active profile first.'))));
}

function clipsSection() {
  const s = S();
  const c = s.capture;
  const env = shared.info?.clipEnv || { encoders: [] };
  const { maxFps = 60, qualities = ['small', 'balanced', 'high'] } = shared.info?.features || {};
  const displays = shared.info?.displays || 1;
  const audioSel = h('select', { onchange: () => update({ capture: { audioDevice: audioSel.value || null } }) },
    h('option', { value: '' }, 'No audio'),
    c.audioDevice ? h('option', { value: c.audioDevice, selected: true }, c.audioDevice) : null);
  api.call('clips:audioDevices').then((devices) => {
    for (const d of devices) if (d !== c.audioDevice) audioSel.append(h('option', { value: d }, d));
  }).catch(() => {});

  const naming = h('input', { type: 'text', value: s.clipNaming, maxlength: 80, spellcheck: false });
  const example = h('div.faint.small', { style: 'margin-top:6px' });
  const showExample = () => {
    const d = new Date();
    const p = (n) => String(n).padStart(2, '0');
    const out = naming.value.replace(/\{game\}/g, 'elden-ring').replace(/\{date\}/g, `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`)
      .replace(/\{time\}/g, `${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`);
    example.textContent = `Example: ${out}.mp4`;
  };
  naming.addEventListener('input', showExample);
  showExample();

  return section('clips', 'Clips',
    h('div.stack',
      h('div', h('span.label', 'Clip folder'), h('div.row',
        s.clipFolder ? h('code', s.clipFolder) : na('not chosen'),
        button('Choose…', () => attempt(() => api.call('settings:pickClipFolder')), { kind: 'small' }))),
      h('div', h('span.label', 'File names'), h('div.row.nowrap', naming,
        button('Save', () => update({ clipNaming: naming.value }, 'Clip naming saved'), { kind: 'small' })),
      h('div.faint.small', { style: 'margin-top:6px' }, 'Use {game}, {date} and {time}. A number is added if a name is taken.'), example),
      h('div.grid',
        h('label.field', h('span', 'Record'), select(c.source, [['desktop', 'Display'], ['window', 'Game window']], (v) => update({ capture: { source: v } }))),
        h('label.field', h('span', 'Display'), select(c.monitor, Array.from({ length: Math.max(displays, c.monitor + 1) }, (_, i) => [i, `Display ${i + 1}${i === 0 ? ' (main)' : ''}`]), (v) => update({ capture: { monitor: Number(v) } }))),
        h('label.field', h('span', 'Frame rate'), select(c.fps, [[30, '30 fps'], [60, '60 fps (Plus)', maxFps < 60]], (v) => update({ capture: { fps: Number(v) } }))),
        h('label.field', h('span', 'Quality'), select(c.quality, [['small', 'Smaller files'], ['balanced', 'Balanced'], ['high', 'High (Plus)', !qualities.includes('high')]], (v) => update({ capture: { quality: v } }))),
        h('label.field', h('span', 'Encoder'), select(c.encoder, [['auto', `Automatic${env.encoders[0] ? ` (${env.encoders[0]})` : ''}`], ...env.encoders.map((e) => [e, e])], (v) => update({ capture: { encoder: v } }))),
        h('label.field', h('span', 'Audio input'), audioSel),
        h('label.field', h('span', 'Instant replay length'), select(s.replay.seconds, [[30, '30 seconds'], [60, '60 seconds'], [120, '2 minutes']], (v) => update({ replay: { seconds: Number(v) } })))),
      toggle('Turn on instant replay while a profile is active', s.replay.autoStart, (v) => update({ replay: { autoStart: v } })),
      h('p.faint.small', 'Audio comes from a DirectShow input, such as a microphone or "Stereo Mix" if your sound driver has one. "Game window" uses GDI and can be black for some full-screen games; "Display" works for those.')));
}

function frameLog() {
  const f = S().frameLog;
  return section('frames', 'Frame log',
    h('div.stack',
      toggle('Log frame times while a profile is active', f.enabled, (v) => update({ frameLog: { enabled: v } }), 'Uses PresentMon. Each profile can also turn this off.'),
      h('div.grid-2',
        h('div', h('span.label', 'Show rates as'), segmented([['fps', 'Frames per second'], ['ms', 'Milliseconds per frame']], f.units, (v) => update({ frameLog: { units: v } }))),
        h('div', h('span.label', 'Live graph window'), segmented([[30, '30s'], [60, '60s'], [120, '2 min'], [300, '5 min']], f.windowSeconds, (v) => update({ frameLog: { windowSeconds: Number(v) } }))))));
}

const KEY_NAMES = { Insert: 'Insert', Delete: 'Delete', Home: 'Home', End: 'End', PageUp: 'PageUp', PageDown: 'PageDown', Pause: 'Pause', ScrollLock: 'Scrolllock' };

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

const pretty = (accel) => (accel ? accel.replace('Control', 'Ctrl').replace(/\+/g, ' + ') : 'Disabled');

function hotkeys() {
  const rows = Object.entries(HOTKEY_LABELS).map(([action, label]) => {
    const st = hotkeyState?.[action];
    const accel = S().hotkeys[action];
    const input = h('button.hotkey-input', pretty(accel));
    input.addEventListener('focus', () => { input.textContent = 'Press keys… (Esc cancels)'; });
    input.addEventListener('blur', () => { input.textContent = pretty(accel); });
    input.addEventListener('keydown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Escape') return input.blur();
      if (['Control', 'Alt', 'Shift', 'Meta'].includes(e.key)) return;
      const next = accelFromEvent(e);
      if (!next) { input.textContent = 'Not supported, try another key'; return; }
      update({ hotkeys: { [action]: next } }, `Hotkey set: ${pretty(next)}`);
    });
    const status = !accel ? h('span.pill', 'off') : st?.registered ? h('span.pill.good', 'active') : h('span.pill.bad', st?.reason || 'not registered');
    return h('tr', h('td', label), h('td', input), h('td', status),
      h('td.num', accel ? button('Disable', () => update({ hotkeys: { [action]: null } }), { kind: 'small ghost' }) : null));
  });
  return section('keys', 'Hotkeys',
    h('table', h('tbody', rows)),
    h('p.faint.small', 'These work everywhere, including in games. A modifier (Ctrl, Alt, Shift or Win) is required except for F13–F24. Windows tells Framewell only when these exact combinations are pressed; no other keys are seen or stored.'));
}

function pausable() {
  const s = S();
  const chips = s.pausableProcesses.map((n) => h('span.chip', n,
    h('button', { title: `Remove ${n}`, onclick: () => attempt(() => api.call('settings:removePausable', n)) }, 'Remove')));
  const picker = h('div');
  const input = h('input', { type: 'text', placeholder: 'program.exe', spellcheck: false });
  const add = (name) => attempt(() => api.call('settings:addPausable', name), 'Not added');
  const showRunning = async () => {
    clear(picker).append(h('p.muted', 'Listing running programs…'));
    const list = await attempt(() => api.call('settings:pausableCandidates'));
    clear(picker);
    if (!list) return;
    const fresh = list.filter((p) => !s.pausableProcesses.includes(p.name));
    if (!fresh.length) return picker.append(na('Nothing else to add.'));
    picker.append(h('div.picker', fresh.map((p) => h('button', { onclick: () => add(p.name) }, p.name, h('small', p.path)))));
  };
  return section('pause', 'Programs profiles may pause',
    h('div.stack',
      h('p.muted', { style: 'margin:0' }, 'A profile can only pause programs on this list, and you confirm each one when adding it. Windows, security, driver and anti-cheat processes are always refused, as is anything in the Windows folder or running as a service.'),
      chips.length ? h('div.chips', chips) : na('Nothing yet.'),
      h('div.row', h('div', { style: 'width:240px' }, input),
        button('Add', () => input.value.trim() && add(input.value.trim())),
        button('Pick from running programs', showRunning, { kind: 'ghost' })),
      picker));
}

function tools() {
  const s = S();
  const info = shared.info || {};
  const pick = (kind) => attempt(() => api.call('settings:pickTool', kind)).then(refreshInfo);
  const reset = (key) => update({ tools: { [key]: null } }).then(refreshInfo);
  const row = (label, configured, found, kind, key) => h('tr', h('td', label),
    h('td', configured || found ? h('code', configured || found) : h('span.pill.bad', 'not found')),
    h('td.num', h('div.row.nowrap', { style: 'justify-content:flex-end' }, button('Browse…', () => pick(kind), { kind: 'small' }),
      configured ? button('Use bundled', () => reset(key), { kind: 'small ghost' }) : null)));
  return section('tools', 'Tools', h('table', h('tbody',
    row('ffmpeg', s.tools.ffmpegPath, info.clipEnv?.ffmpeg, 'ffmpeg', 'ffmpegPath'),
    row('PresentMon', s.tools.presentMonPath, info.presentMon, 'presentMon', 'presentMonPath'))));
}

async function refreshInfo() {
  shared.info = await api.call('app:info');
  draw();
}

function backup() {
  const doImport = async () => {
    try {
      const res = await api.call('transfer:import');
      if (!res) return;
      toast('Imported', `${res.profiles.length} profile(s) and your settings.${res.clipFolderDropped ? ' The clip folder in the file does not exist here; choose one.' : ''}`);
    } catch (err) {
      await modal((close) => [
        h('h3', 'That file could not be imported'),
        h('p.muted', 'Nothing was changed. Here is what is wrong:'),
        h('ul.changes', err.message.replace(/^Nothing was imported\.\s*/, '').split(/(?<=\.)\s+(?=[A-Z"P])/).map((line) => h('li.warn', h('div', line)))),
        h('p.faint.small', 'Use a file made with Export in Framewell, or fix the listed fields and try again.'),
        h('div.actions', button('OK', () => close(), { kind: 'primary' })),
      ]);
    }
  };
  return section('backup', 'Backup and move',
    h('p.muted', { style: 'margin-top:-6px' }, 'One JSON file with your settings and profiles. Tool paths stay on this PC. Imports are checked first and either fully apply or change nothing.'),
    h('div.row',
      button('Export…', async () => { const p = await attempt(() => api.call('transfer:export'), 'Export failed'); if (p) toast('Exported', p); }),
      button('Import…', doImport)));
}

function dataAndReset() {
  return h('div.grid-2', { style: 'margin-top:14px' },
    card('Data and privacy',
      h('div.row', h('code', shared.info?.dataDir || ''), button('Open', () => api.call('settings:openDataDir'), { kind: 'small ghost' })),
      h('p.faint.small', 'Framewell makes no network connections: no telemetry, no update checks, no accounts.')),
    card('Reset',
      h('p.muted.small', { style: 'margin-top:0' }, 'Back to the defaults for look, layout, hotkeys, naming, capture and frame log. Your clip folder, tool paths, pausable list and profiles are kept.'),
      button('Reset to defaults', async () => {
        if (!(await confirmModal('Reset settings to defaults?', 'Your profiles, clip folder, tool paths and pausable list stay as they are.', { ok: 'Reset', danger: true }))) return;
        const res = await attempt(() => api.call('settings:reset'));
        if (res) { hotkeyState = res.hotkeys; toast('Settings reset'); draw(); }
      }, { kind: 'danger' })));
}
