import { api, h, card, attempt, clear, when, bytes, toast, clock, button, empty, pageHead, confirmModal } from '../ui.js';
import { shared, navigate } from '../state.js';

let root = null;
let controlsEl = null;
let listEl = null;
let hotkeyState = null;
let timer = null;

export async function render(el) {
  root = el;
  ({ hotkeys: hotkeyState } = await api.call('settings:get'));
  root.append(pageHead('Clips', 'Record',
    'Your display or the game window, through ffmpeg, saved as MP4 in your clip folder.'));
  controlsEl = h('div');
  listEl = h('div', { style: 'margin-top:14px' });
  root.append(controlsEl, listEl);
  renderControls(shared.clips);
  renderList();
  timer = setInterval(() => {
    if (document.hidden) return;
    const t = controlsEl?.querySelector('.rec-time');
    if (t && shared.clips?.recording) t.textContent = clock(shared.clips.recording.startedAt);
  }, 500);
}

export function dispose() {
  clearInterval(timer);
  root = controlsEl = listEl = null;
}

export function onClips(status) {
  const wasRecording = controlsEl?.dataset.recording === 'yes';
  renderControls(status);
  if (wasRecording && !status.recording) renderList();
}

export function onSettings() {
  if (!root) return;
  renderControls(shared.clips);
  renderList();
}

function keys(action) {
  const s = hotkeyState?.[action];
  if (!s?.accel) return h('span.faint.small', 'no hotkey set');
  return h('span.row', { style: 'gap:4px' }, s.accel.split('+').map((k) => h('kbd', k === 'Control' ? 'Ctrl' : k)),
    s.registered ? null : h('span.pill.bad', 'in use by another app'));
}

function renderControls(status) {
  if (!controlsEl) return;
  clear(controlsEl);
  controlsEl.dataset.recording = status?.recording ? 'yes' : 'no';
  const env = shared.info?.clipEnv;
  const settings = shared.settings;
  if (env && !env.ffmpeg) {
    controlsEl.append(h('div.notice.bad', h('div.grow', h('strong', 'Recording is off: ffmpeg was not found.'),
      h('div.muted', 'Point Settings → Tools at an ffmpeg.exe, or reinstall dependencies with npm install.'),
      button('Open Settings', () => navigate('settings'), { kind: 'small' }))));
    return;
  }
  if (!settings.clipFolder) {
    controlsEl.append(h('div.card', empty('Choose a clip folder first', 'Recordings need somewhere to go. Pick a folder on a drive with free space.',
      button('Choose folder', async () => { await attempt(() => api.call('settings:pickClipFolder')); }, { kind: 'primary' }))));
    return;
  }
  const rec = status?.recording;
  const replay = status?.replay;
  controlsEl.append(h('div.grid-2',
    card('Record',
      h('div.rec-panel',
        h('button.rec-button', { class: rec ? 'on' : '', onclick: toggle }, rec ? 'Stop' : 'Record'),
        h('div.grow',
          h('div.rec-time', { class: rec ? 'on' : '' }, rec ? clock(rec.startedAt) : '00:00'),
          h('div.muted.small', { style: 'margin-top:6px' }, rec ? `Recording ${rec.source}` : 'Ready', ' · ', keys('toggleRecording')))),
      status?.lastError ? h('div.notice.bad', { style: 'margin-top:14px' }, h('div.grow', status.lastError)) : null),
    card('Instant replay',
      h('div.stack',
        h('div.row.spread',
          h('div', h('div', { style: 'font:600 17px var(--display)' }, replay ? `Keeping the last ${replay.seconds}s` : 'Off'),
            h('div.muted.small', replay ? `${replay.source} · save with ` : 'Records in the background so you can keep a moment after it happens.', replay ? keys('saveReplay') : null)),
          replay ? h('span.state.accent', 'Buffering') : null),
        h('div.row', replay
          ? [button(`Save last ${replay.seconds}s`, saveReplay, { kind: 'primary' }), button('Turn off', () => attempt(() => api.call('clips:stopReplay')), { kind: 'ghost' })]
          : [button('Turn on', () => attempt(() => api.call('clips:startReplay'), 'Replay buffer failed'))]),
        h('p.faint.small', { style: 'margin:0' }, 'While on, the video encoder runs the whole time and the footage ring lives in the data folder.')))));
}

async function toggle() {
  const file = await attempt(() => api.call('clips:toggleRecording'), 'Recording failed');
  if (file && !shared.clips?.recording) toast('Clip saved', file.split(/[\\/]/).pop(), { action: { label: 'Play', run: () => api.call('clips:play', file.split(/[\\/]/).pop()) } });
}

async function saveReplay() {
  const file = await attempt(() => api.call('clips:saveReplay'), 'Replay not saved');
  if (file) {
    toast('Replay saved', file.split(/[\\/]/).pop());
    renderList();
  }
}

async function renderList() {
  const settings = shared.settings;
  if (!listEl || !settings.clipFolder) return listEl && clear(listEl);
  const { clips, total } = await api.call('clips:list', 100);
  if (!listEl) return;
  clear(listEl);
  const head = h('div.row.spread', { style: 'margin-bottom:6px' },
    h('h2', { style: 'margin:0' }, total > clips.length ? `Saved clips · newest ${clips.length} of ${total}` : `Saved clips · ${clips.length}`),
    button('Open folder', () => attempt(() => api.call('clips:openFolder')), { kind: 'small ghost' }));
  if (!clips.length) {
    listEl.append(card(null, head, empty('No clips yet', `New clips are named like ${settings.clipNaming} and land in ${settings.clipFolder}.`)));
    return;
  }
  const recordingFile = shared.clips?.recording?.file;
  listEl.append(card(null, head, h('table',
    h('tbody', clips.map((c) => {
      const live = c.path === recordingFile;
      return h('tr',
        live ? h('td', { style: 'width:56px' }, h('span.state.rec', 'REC')) : h('td', { style: 'width:56px' }, ''),
        h('td.truncate', { style: 'max-width:420px', title: c.path }, c.name),
        h('td.faint', when(c.modified)),
        h('td.num.num', bytes(c.bytes)),
        h('td.num', h('div.row.nowrap', { style: 'justify-content:flex-end' },
          button('Play', () => attempt(() => api.call('clips:play', c.name), 'Could not play'), { kind: 'small', disabled: live }),
          button('', async () => {
            if (!(await confirmModal(`Delete ${c.name}?`, 'It goes to the Recycle Bin, so you can still restore it from there.', { ok: 'Move to Recycle Bin', danger: true }))) return;
            if (await attempt(() => api.call('clips:delete', c.name), 'Could not delete')) renderList();
          }, { kind: 'ghost small danger', title: 'Move to the Recycle Bin', disabled: live }))));
    })))));
}
