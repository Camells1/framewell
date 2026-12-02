import { api, h, clear, toast, attempt, clock, icon, modal, button, segmented } from './ui.js';
import { logo } from './icons.js';
import { shared, setNavigator, navigate } from './state.js';
import * as home from './views/home.js';
import * as profiles from './views/profiles.js';
import * as performance from './views/performance.js';
import * as clips from './views/clips.js';
import * as activity from './views/activity.js';
import * as settings from './views/settings.js';

const PAGES = [
  ['home', 'Home', 'home', home],
  ['profiles', 'Profiles', 'profiles', profiles],
  ['performance', 'Performance', 'performance', performance],
  ['clips', 'Clips', 'clips', clips],
  ['activity', 'Activity', 'activity', activity],
  ['settings', 'Settings', 'settings', settings],
];
const views = Object.fromEntries(PAGES.map(([id, , , mod]) => [id, mod]));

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
  current = views[name];
  await current.render(viewEl, arg);
}
setNavigator(show);

document.getElementById('brand').append(logo(32), h('span.wordmark', 'Hitch', h('b', 'hound')));
PAGES.forEach(([id, label, iconName], i) => {
  nav.append(h('button', { 'data-view': id, onclick: () => id !== currentName && show(id) }, icon(iconName, 19), label, h('span.kbd', `Ctrl ${i + 1}`)));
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
  const s = shared.session;
  const c = shared.clips;
  clear(statusbar);
  if (s?.active) {
    statusbar.append(h('span.pill.good', h('span.dot.live'), s.active.profileName), h('span', `active ${clock(s.active.startedAt)}`));
  } else if (s?.pendingSnapshot) {
    statusbar.append(
      h('span.pill.warn', icon('warn', 14), 'Changes from an earlier session are still applied'),
      button('Restore now', () => attempt(() => api.call('session:restorePending'), 'Restore failed'), { kind: 'small', icon: 'undo' }),
    );
  } else if (shared.settings?.watchForGames) {
    statusbar.append(h('span.pill', icon('eye', 14), 'Watching for games'));
  } else {
    statusbar.append(h('span.pill', 'Not watching for games'));
  }
  if (s?.lastError) statusbar.append(h('span.pill.bad', s.lastError));
  statusbar.append(h('span.spacer'));
  if (c?.replay) statusbar.append(h('span.pill.accent', icon('rec', 13), `Replay ${c.replay.seconds}s`));
  if (c?.recording) statusbar.append(h('span.pill.rec', h('span.dot'), `REC ${clock(c.recording.startedAt)}`));
  document.body.classList.toggle('is-recording', Boolean(c?.recording));
  const clipsNav = nav.querySelector('[data-view="clips"]');
  clipsNav.querySelector('.live-dot')?.remove();
  if (c?.recording) clipsNav.append(h('span.live-dot'));
}

function appliedBanner(a) {
  document.querySelector('.banner')?.remove();
  const items = [];
  if (a.powerPlan) items.push(['plan', `Power plan → ${a.powerPlan.toName}`, `was ${a.powerPlan.fromName}`]);
  if (a.paused.length) items.push(['pause', `Paused ${a.paused.length === 1 ? a.paused[0] : `${a.paused.length} programs`}`, a.paused.length > 1 ? a.paused.join(', ') : null]);
  for (const s of a.skipped) items.push(['warn', `${s.name} left running`, s.reason]);
  if (!items.length) items.push(['check', 'Nothing to change', 'The profile only logs frame times.']);
  const el = h('div.banner', { role: 'status', onclick: () => dismiss() },
    h('div.banner-head', h('span.seal', icon('check', 18)), h('div', h('div.banner-title', 'Profile applied'), h('div.muted.small', a.profileName))),
    h('ul.changes', items.map(([ic, text, detail], i) => h('li', { class: ic === 'warn' ? 'warn' : '', style: `animation-delay:${0.25 + i * 0.12}s` },
      icon(ic, 16), h('div', text, detail ? h('div.detail', detail) : null)))),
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
api.on('profiles', (p) => current?.onProfiles?.(p));
api.on('perf', (p) => current?.onPerf?.(p));
api.on('change', (entry) => current?.onChange?.(entry));
api.on('notice', (n) => toast(n.title, n.body));
setInterval(renderStatus, 1000);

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
    h('p.muted', 'These work while the Hitchhound window is focused. The global recording hotkeys are set in Settings.'),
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
  let step = 0;
  await modal((close) => {
    const body = h('div');
    const draw = () => {
      clear(body);
      const s = shared.settings;
      body.append(h('div.steps', h('i.on'), h('i', { class: step ? 'on' : '' })));
      if (step === 0) {
        body.append(
          h('h3', 'Where should clips go?'),
          h('p.muted', 'Hitchhound saves recordings to a folder you choose. Pick a drive with free space; you can change it later.'),
          h('div.row', { style: 'margin-top:14px' },
            button(s.clipFolder ? 'Change folder' : 'Choose folder', async () => {
              const next = await attempt(() => api.call('settings:pickClipFolder'));
              if (next) { applyLook(next); draw(); }
            }, { icon: 'folder', kind: s.clipFolder ? '' : 'primary' }),
            s.clipFolder ? h('code', s.clipFolder) : h('span.faint', 'No folder yet')),
          h('div.actions', button('Skip for now', () => { step = 1; draw(); }, { kind: 'ghost' }), button('Next', () => { step = 1; draw(); }, { kind: 'primary' })),
        );
      } else {
        body.append(
          h('h3', 'Make it yours'),
          h('p.muted', 'Theme and accent colour. Everything else has sensible defaults; see Settings any time.'),
          h('div.stack', { style: 'margin-top:14px' },
            segmented([['system', 'System'], ['dark', 'Dark'], ['light', 'Light']], s.appearance.theme, (v) => api.call('settings:update', { appearance: { theme: v } }).then(() => draw())),
            settings.accentPicker(s.appearance.accent, (accent) => api.call('settings:update', { appearance: { accent } }).then(() => draw()))),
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

