import { api, h, card, na, attempt, clear, when, bytes, toast, since } from '../ui.js';
import { shared, navigate } from '../state.js';

let root = null;
let controlsEl = null;
let listEl = null;
let settings = null;
let hotkeyState = null;

export async function render(el) {
  root = el;
  ({ settings, hotkeys: hotkeyState } = await api.call('settings:get'));
  root.append(h('h1', 'Clips'), h('p.lead', 'Record the game window or your display with ffmpeg. Clips are saved as MP4 in your clip folder.'));
  controlsEl = h('div');
  listEl = h('div');
  root.append(controlsEl, listEl);
  renderControls(shared.clips);
  renderList();
  timer = setInterval(() => { if (shared.clips?.recording) renderControls(shared.clips); }, 1000);
}

let timer = null;

export function dispose() {
  clearInterval(timer);
  root = controlsEl = listEl = null;
}

export function onClips(status) {
  const wasRecording = controlsEl?.dataset.recording === 'yes';
  renderControls(status);
  if (wasRecording && !status.recording) renderList();
}

function hotkeyText(action) {
  const s = hotkeyState?.[action];
  if (!s?.accel) return 'no hotkey';
  return s.registered ? s.accel.replace(/\+/g, ' + ') : `${s.accel} (not available: ${s.reason})`;
}

function renderControls(status) {
  if (!controlsEl) return;
  clear(controlsEl);
  controlsEl.dataset.recording = status?.recording ? 'yes' : 'no';
  const env = shared.info?.clipEnv;
  if (env && !env.ffmpeg) {
    controlsEl.append(h('div.notice.bad', 'ffmpeg was not found, so recording is off. Set the path to ffmpeg.exe in Settings.'));
    return;
  }
  if (!settings.clipFolder) {
    controlsEl.append(h('div.notice', h('div.row', h('span', 'Choose where clips are saved before recording.'),
      h('button.btn.small', { onclick: () => navigate('settings') }, 'Open Settings'))));
    return;
  }
  const rec = status?.recording;
  const replay = status?.replay;
  const recordBtn = rec
    ? h('button.btn.rec', { onclick: () => toggle() }, `Stop recording (${since(rec.startedAt)})`)
    : h('button.btn.primary', { onclick: () => toggle() }, 'Start recording');
  const replayBtns = replay
    ? [h('button.btn', { onclick: () => saveReplay() }, `Save last ${replay.seconds}s`),
      h('button.btn', { onclick: () => attempt(() => api.call('clips:stopReplay')) }, 'Turn off replay buffer')]
    : [h('button.btn', { onclick: () => attempt(() => api.call('clips:startReplay'), 'Replay buffer failed') }, 'Turn on replay buffer')];

  controlsEl.append(card('Record',
    h('div.row', recordBtn, h('span.faint', `Hotkey: ${hotkeyText('toggleRecording')}`)),
    rec ? h('p.faint', `Recording ${rec.source} to ${rec.file}`) : null,
    h('div.row', { style: 'margin-top:12px' }, ...replayBtns, h('span.faint', `Save hotkey: ${hotkeyText('saveReplay')}`)),
    h('p.faint', replay
      ? `The replay buffer keeps the last ${replay.seconds} seconds of ${replay.source} on disk in Stillframe's data folder and overwrites older footage.`
      : 'The replay buffer records continuously in the background (using the video encoder the whole time) so you can save the last moments after they happen.'),
    status?.lastError ? h('div.notice.bad', status.lastError) : null));
}

async function toggle() {
  const file = await attempt(() => api.call('clips:toggleRecording'), 'Recording failed');
  if (file && !shared.clips?.recording) toast('Clip saved', file.split(/[\\/]/).pop());
}

async function saveReplay() {
  const file = await attempt(() => api.call('clips:saveReplay'), 'Replay not saved');
  if (file) {
    toast('Replay saved', file.split(/[\\/]/).pop());
    renderList();
  }
}

async function renderList() {
  const clips = await api.call('clips:list');
  if (!listEl) return;
  clear(listEl);
  if (!settings.clipFolder) return;
  const header = h('div.row.spread', h('h2', `Saved clips (${clips.length})`),
    h('button.btn.small', { onclick: () => attempt(() => api.call('clips:openFolder')) }, 'Open folder'));
  if (!clips.length) {
    listEl.append(card(null, header, na(`No clips in ${settings.clipFolder} yet.`)));
    return;
  }
  const recordingFile = shared.clips?.recording?.file;
  listEl.append(card(null, header, h('table',
    h('thead', h('tr', h('th', 'Name'), h('th', 'Saved'), h('th.num', 'Size'), h('th', ''))),
    h('tbody', clips.map((c) => h('tr',
      h('td.truncate', { style: 'max-width:380px', title: c.path }, c.name),
      h('td', when(c.modified)),
      h('td.num', bytes(c.bytes)),
      h('td.num', h('div.row', { style: 'justify-content:flex-end' },
        h('button.btn.small', { disabled: c.path === recordingFile, onclick: () => attempt(() => api.call('clips:play', c.name), 'Could not play') }, 'Play'),
        h('button.btn.small.danger', {
          disabled: c.path === recordingFile,
          onclick: async () => { if (await attempt(() => api.call('clips:delete', c.name), 'Could not delete')) renderList(); },
        }, 'Delete')))))))));
}
