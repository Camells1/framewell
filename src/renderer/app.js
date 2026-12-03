import { api, h, clear, toast, attempt, clock, modal, button, segmented } from './ui.js';
import { logo } from './logo.js';
import { shared, setNavigator } from './state.js';

// Pages are loaded the first time they are opened, so a session that never visits
// Settings or Activity never parses them.
const PAGES = [['home', 'Home'], ['profiles', 'Profiles'], ['performance', 'Performance'], ['clips', 'Clips'], ['activity', 'Activity'], ['settings', 'Settings']];
const loaded = {};
const load = async (name) => (loaded[name] ||= await import(`./views/${name}.js`));

const viewEl = document.getElementById('view');
const nav = document.getElementById('nav');
const statusbar = document.getElementById('statusbar');

let current = null;
let currentName = null;

async function show(name, arg) {
  current?.dispose?.();
  currentName = name;
  for (const b of nav.querySelectorAll('button')) b.classList.toggle('active', b.dataset.view === name);
  clear(viewEl);
  viewEl.scrollTop = 0;
  current = await load(name);
  if (currentName === name) await current.render(viewEl, arg);
}
setNavigator(show);

document.getElementById('brand').append(logo(32), h('span.wordmark', 'Frame', h('b', 'well')));
PAGES.forEach(([id, label], i) => {
  nav.append(h('button', { 'data-view': id, onclick: () => id !== currentName && show(id) }, h('span', label), h('span.kbd', `Ctrl ${i + 1}`)));
});

// ---------- Theme ----------

const dark = window.matchMedia('(prefers-color-scheme: dark)');

function inkFor(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.32 ? '#1b1410' : '#fffaf2';
}

function applyLook(s) {
  if (!s) return;
  shared.settings = s;
  const root = document.documentElement;
  root.dataset.theme = s.appearance.theme === 'system' ? (dark.matches ? 'dark' : 'light') : s.appearance.theme;
  root.style.setProperty('--accent', s.appearance.accent);
  root.style.setProperty('--accent-ink', inkFor(s.appearance.accent));
}
dark.addEventListener('change', () => applyLook(shared.settings));

// ---------- Status bar, recording state, "profile applied" banner ----------

function renderStatus() {
  if (document.hidden) return;
  const s = shared.session;
  const c = shared.clips;
  clear(statusbar);
  if (s?.active) {
    statusbar.append(h('span.state.good', 'Playing'), h('span.state-name', s.active.profileName), h('span.faint.num', clock(s.active.startedAt)));
  } else if (s?.pendingSnapshot) {
    statusbar.append(h('span.state.warn', 'Not restored'), h('span', 'Changes from an earlier session are still applied.'),
      button('Restore now', () => attempt(() => api.call('session:restorePending'), 'Restore failed'), { kind: 'small' }));
  } else {
    statusbar.append(h('span.state', shared.settings?.watchForGames ? 'Watching' : 'Paused'),
      h('span.faint', shared.settings?.watchForGames ? 'for games with a profile' : 'game detection is off'));
  }
  if (s?.lastError) statusbar.append(h('span.state.bad', s.lastError));
  statusbar.append(h('span.spacer'));
  if (c?.replay) statusbar.append(h('span.state.accent', `Replay ${c.replay.seconds}s`));
  if (c?.recording) statusbar.append(h('span.state.rec', `REC ${clock(c.recording.startedAt)}`));
  document.body.classList.toggle('is-recording', Boolean(c?.recording));
  nav.querySelector('[data-view="clips"]').classList.toggle('live', Boolean(c?.recording));
}

function appliedBanner(a) {
  document.querySelector('.banner')?.remove();
  const items = [];
  if (a.powerPlan) items.push([`Power plan: ${a.powerPlan.toName}`, `was ${a.powerPlan.fromName}`]);
  if (a.paused.length) items.push([`Paused ${a.paused.length === 1 ? a.paused[0] : `${a.paused.length} programs`}`, a.paused.length > 1 ? a.paused.join(', ') : null]);
  for (const s of a.skipped) items.push([`Left running: ${s.name}`, s.reason, true]);
  if (!items.length) items.push(['Nothing to change', 'This profile only logs frame times.']);
  const el = h('div.banner', { role: 'status', onclick: () => dismiss() },
    h('div.banner-kicker', 'Profile applied'),
    h('div.banner-title', a.profileName),
    h('ul.changes', items.map(([text, detail, warn], i) => h('li', { class: warn ? 'warn' : '', style: `animation-delay:${0.2 + i * 0.12}s` },
      h('div', text, detail ? h('div.detail', detail) : null)))),
    h('div.faint.small', { style: 'margin-top:8px' }, 'Everything is put back when the game closes.'));
  document.querySelector('main').append(el);
  const dismiss = () => { el.classList.add('leaving'); setTimeout(() => el.remove(), 250); };
  setTimeout(dismiss, 7000);
}

api.on('session', (s) => {
  const before = shared.session?.active;
  shared.session = s;
  if (!before && s.active) appliedBanner(s.active);
  if (before && !s.active) toast('All put back', `${before.profileName} ended. Power plan and paused programs are restored.`);
  renderStatus();
  current?.onSession?.(s);
});
api.on('clips', (c) => {
  shared.clips = c;
  renderStatus();
  current?.onClips?.(c);
});
api.on('settings', (s) => {
  applyLook(s);
  renderStatus();
  current?.onSettings?.(s);
});
api.on('suggest', (r) => toast(`Looks like a game: ${r.title}`, `${r.score}% sure: ${r.reasons.join(', ')}.`, {
  action: { label: 'Review', run: () => show('profiles', 'detect') },
  ms: 9000,
}));
api.on('profiles', (p) => current?.onProfiles?.(p));
api.on('perf', (p) => current?.onPerf?.(p));
api.on('change', (entry) => current?.onChange?.(entry));
api.on('notice', (n) => toast(n.title, n.body));
setInterval(renderStatus, 1000);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) renderStatus();
  current?.onVisibility?.(!document.hidden);
});

// ---------- Keyboard shortcuts (inside the app window only) ----------

const SHORTCUTS = [
  ['Go to a page', 'Ctrl 1 – 6'],
  ['New profile', 'Ctrl N'],
  ['Start / stop recording', 'Ctrl Shift R'],
  ['Settings', 'Ctrl ,'],
  ['Show this list', '?'],
  ['Close a dialog', 'Esc'],
];

function showShortcuts() {
  return modal((close) => [
    h('h3', 'Keyboard shortcuts'),
    h('p.muted', 'These work while the Framewell window is focused. The global recording hotkeys are set in Settings.'),
    h('div.shortcuts', SHORTCUTS.flatMap(([label, keys]) => [h('span', label), h('span', keys.split(' ').map((k) => h('kbd', k)))])),
    h('div.actions', button('Close', () => close(), { kind: 'primary' })),
  ]);
}

document.addEventListener('keydown', (e) => {
  if (document.querySelector('.modal-back')) return;
  const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) || e.target.classList?.contains('hotkey-input');
  if (e.ctrlKey && !e.altKey && /^[1-6]$/.test(e.key)) {
    e.preventDefault();
    show(PAGES[Number(e.key) - 1][0]);
  } else if (e.ctrlKey && !e.shiftKey && e.key.toLowerCase() === 'n') {
    e.preventDefault();
    show('profiles', 'new');
  } else if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'r') {
    e.preventDefault();
    attempt(() => api.call('clips:toggleRecording'), 'Recording failed');
  } else if (e.ctrlKey && e.key === ',') {
    e.preventDefault();
    show('settings');
  } else if (!typing && (e.key === '?' || e.key === 'F1')) {
    e.preventDefault();
    showShortcuts();
  }
});

// ---------- First run: only what is needed ----------

async function firstRun() {
  const { accentPicker } = await load('settings');
  let step = 0;
  await modal((close) => {
    const body = h('div');
    const draw = () => {
      clear(body);
      const s = shared.settings;
      body.append(h('div.steps', h('i.on'), h('i', { class: step ? 'on' : '' })));
      if (step === 0) {
        body.append(
          h('div.eyebrow', 'Step 1 of 2'),
          h('h3', 'Where should clips go?'),
          h('p.muted', 'Framewell saves recordings to a folder you choose. Pick a drive with free space; you can change it later.'),
          h('div.row', { style: 'margin-top:14px' },
            button(s.clipFolder ? 'Change folder' : 'Choose folder', async () => {
              const next = await attempt(() => api.call('settings:pickClipFolder'));
              if (next) { applyLook(next); draw(); }
            }, { kind: s.clipFolder ? '' : 'primary' }),
            s.clipFolder ? h('code', s.clipFolder) : h('span.faint', 'No folder yet')),
          h('div.actions', button('Skip for now', () => { step = 1; draw(); }, { kind: 'ghost' }), button('Next', () => { step = 1; draw(); }, { kind: 'primary' })),
        );
      } else {
        body.append(
          h('div.eyebrow', 'Step 2 of 2'),
          h('h3', 'Make it yours'),
          h('p.muted', 'Theme and accent colour. Everything else has sensible defaults; see Settings any time.'),
          h('div.stack', { style: 'margin-top:14px' },
            segmented([['system', 'System'], ['dark', 'Dark'], ['light', 'Light']], s.appearance.theme, (v) => api.call('settings:update', { appearance: { theme: v } }).then(() => draw())),
            accentPicker(s.appearance.accent, (accent) => api.call('settings:update', { appearance: { accent } }).then(() => draw()))),
          h('p.faint.small', { style: 'margin-top:16px' }, 'Next: create a profile for a game. Nothing on your PC changes until that game runs, and every change is undone when it closes.'),
          h('div.actions', button('Back', () => { step = 0; draw(); }, { kind: 'ghost' }), button('Done', () => close(), { kind: 'primary' })),
        );
      }
    };
    draw();
    return body;
  });
  await api.call('settings:update', { setupDone: true });
}

// ---------- Start ----------

(async () => {
  const [session, clipStatus, { settings: s }] = await Promise.all([api.call('session:status'), api.call('clips:status'), api.call('settings:get')]);
  shared.session = session;
  shared.clips = clipStatus;
  applyLook(s);
  renderStatus();
  shared.info = await api.call('app:info');
  document.getElementById('sidebar-foot').append(
    h('span', `v${shared.info.version} · local only, no telemetry`),
    h('button', { onclick: showShortcuts }, 'Keyboard shortcuts  ?'),
  );
  show('home');
  if (!s.setupDone) firstRun();
})();
