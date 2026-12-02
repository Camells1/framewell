import { api, h, clear, toast, since, attempt } from './ui.js';
import { shared, setNavigator } from './state.js';
import * as home from './views/home.js';
import * as profiles from './views/profiles.js';
import * as performance from './views/performance.js';
import * as clips from './views/clips.js';
import * as activity from './views/activity.js';
import * as settings from './views/settings.js';

const views = { home, profiles, performance, clips, activity, settings };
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

nav.addEventListener('click', (e) => {
  const name = e.target.closest('button')?.dataset.view;
  if (name && name !== currentName) show(name);
});

function renderStatus() {
  const s = shared.session;
  const c = shared.clips;
  clear(statusbar);
  if (s?.active) {
    statusbar.append(
      h('span.pill.good', h('span.dot'), `${s.active.profileName} active`),
      h('span', `for ${since(s.active.startedAt)}`),
    );
  } else if (s?.pendingSnapshot) {
    statusbar.append(
      h('span.pill.warn', 'Changes from an earlier session are still applied'),
      h('button.btn.small', { onclick: () => attempt(() => api.call('session:restorePending'), 'Restore failed') }, 'Restore now'),
    );
  } else {
    statusbar.append(h('span.pill', 'No game running'));
  }
  if (s?.lastError) statusbar.append(h('span.pill.bad', s.lastError));
  statusbar.append(h('span.spacer'));
  if (c?.replay) statusbar.append(h('span.pill', h('span.dot'), `Replay buffer ${c.replay.seconds}s`));
  if (c?.recording) statusbar.append(h('span.pill.rec', h('span.dot'), `REC ${since(c.recording.startedAt)}`));
}

api.on('session', (s) => {
  shared.session = s;
  renderStatus();
  current?.onSession?.(s);
});
api.on('clips', (c) => {
  shared.clips = c;
  renderStatus();
  current?.onClips?.(c);
});
api.on('perf', (p) => current?.onPerf?.(p));
api.on('change', (entry) => current?.onChange?.(entry));
api.on('notice', (n) => toast(n.title, n.body));

setInterval(renderStatus, 1000);

(async () => {
  [shared.session, shared.clips] = await Promise.all([api.call('session:status'), api.call('clips:status')]);
  renderStatus();
  api.call('app:info').then((info) => {
    shared.info = info;
    document.getElementById('sidebar-foot').append(h('div', `v${info.version}`), h('div', 'Local only. No telemetry.'));
  });
  show('home');
})();
