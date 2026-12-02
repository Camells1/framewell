import { api, h, card, na, attempt, clear, toast } from '../ui.js';
import { shared, navigate } from '../state.js';

let root = null;

export async function render(el, editId) {
  root = el;
  if (editId !== undefined) return renderEditor(editId);
  return renderList();
}

export function dispose() {
  root = null;
}

export function onSession() {
  if (root?.dataset.mode === 'list') renderList();
}

function targetLabel(t) {
  if (!t) return 'no game';
  return t.type === 'steam' ? `Steam: ${t.appName} (app ${t.appId})` : t.exeName;
}

async function renderList() {
  const [profiles, plans] = await Promise.all([api.call('profiles:list'), api.call('powerplans:list').catch(() => [])]);
  if (!root) return;
  root.dataset.mode = 'list';
  clear(root);
  const planName = (guid) => plans.find((p) => p.guid === guid)?.name || 'unknown plan';
  root.append(
    h('div.row.spread', h('div', h('h1', 'Profiles'), h('p.lead', 'A profile applies when its game starts and is undone when the game closes. If several games run, the first matching profile wins.')),
      h('button.btn.primary', { onclick: () => renderEditor(null) }, 'New profile')),
  );
  if (!profiles.length) {
    root.append(card(null, h('p.muted', 'No profiles yet. Create one from a running game, an .exe, or your Steam library.')));
    return;
  }
  const activeId = shared.session?.active?.profileId;
  profiles.forEach((p, i) => {
    const parts = [
      p.powerPlan ? `Power plan: ${planName(p.powerPlan)}` : 'Power plan unchanged',
      p.pauseProcesses.length ? `Pauses ${p.pauseProcesses.join(', ')}` : 'Pauses nothing',
      p.recordFrames ? 'Logs frame times' : 'No frame log',
    ];
    root.append(h('div.list-item',
      h('div.grow',
        h('div.row', h('span.title', p.name), p.id === activeId ? h('span.pill.good', h('span.dot'), 'active') : null),
        h('div.muted.truncate', targetLabel(p.target)),
        h('div.faint.truncate', parts.join(' · ')),
        p.notes ? h('div.faint.truncate', `Notes: ${p.notes}`) : null),
      h('button.btn.small', { title: 'Move up', disabled: i === 0, onclick: () => move(p.id, -1) }, '↑'),
      h('button.btn.small', { title: 'Move down', disabled: i === profiles.length - 1, onclick: () => move(p.id, 1) }, '↓'),
      p.id !== activeId && !shared.session?.active
        ? h('button.btn.small', { onclick: () => attempt(() => api.call('session:apply', p.id), 'Could not apply') }, 'Apply now')
        : null,
      h('button.btn.small', { onclick: () => renderEditor(p.id) }, 'Edit'),
      h('button.btn.small.danger', { onclick: () => remove(p) }, 'Delete'),
    ));
  });
}

async function move(id, delta) {
  await attempt(() => api.call('profiles:move', id, delta));
  renderList();
}

async function remove(p) {
  if (!window.confirm(`Delete the profile "${p.name}"? This cannot be undone.`)) return;
  if ((await attempt(() => api.call('profiles:delete', p.id), 'Could not delete')) !== undefined) renderList();
}

async function renderEditor(id) {
  const [profiles, plans, { settings }] = await Promise.all([
    api.call('profiles:list'), api.call('powerplans:list').catch(() => []), api.call('settings:get'),
  ]);
  if (!root) return;
  root.dataset.mode = 'edit';
  const existing = profiles.find((p) => p.id === id);
  const draft = existing ? structuredClone(existing) : { name: '', target: null, powerPlan: null, pauseProcesses: [], recordFrames: true, notes: '' };

  clear(root);
  root.append(h('h1', existing ? `Edit ${existing.name}` : 'New profile'), h('p.lead', 'Nothing changes on your PC until the game is running.'));

  const name = h('input', { type: 'text', value: draft.name, maxlength: 80, placeholder: 'e.g. Counter-Strike 2' });
  const targetText = h('div.muted');
  const picker = h('div');
  const showTarget = () => {
    clear(targetText).append(draft.target ? targetLabel(draft.target) : na('No game chosen yet'));
    if (draft.target?.type === 'exe' && draft.target.exePath) targetText.append(h('div.faint.truncate', draft.target.exePath));
    if (draft.target?.type === 'steam') targetText.append(h('div.faint.truncate', draft.target.installDir));
  };
  const setTarget = (target, suggestedName) => {
    draft.target = target;
    if (!name.value.trim() && suggestedName) name.value = suggestedName;
    clear(picker);
    showTarget();
  };
  showTarget();

  const fromRunning = async () => {
    clear(picker).append(h('p.muted', 'Looking for windows…'));
    const apps = await attempt(() => api.call('apps:windowed'), 'Could not list running apps');
    clear(picker);
    if (!apps?.length) return picker.append(na('No windowed apps found. Start the game first, or browse for its .exe.'));
    picker.append(h('div.picker', apps.map((a) => h('button', { onclick: () => setTarget({ type: 'exe', exeName: a.name, exePath: a.path }, a.title) },
      a.title, h('small', `${a.name} · ${a.path}`)))));
  };
  const fromFile = async () => {
    const file = await attempt(() => api.call('profiles:pickExe'));
    if (file) {
      const base = file.split(/[\\/]/).pop();
      setTarget({ type: 'exe', exeName: base.toLowerCase(), exePath: file }, base.replace(/\.exe$/i, ''));
    }
  };
  const fromSteam = async () => {
    clear(picker).append(h('p.muted', 'Reading Steam library…'));
    const res = await attempt(() => api.call('steam:games'), 'Could not read Steam library');
    clear(picker);
    if (!res?.available) return picker.append(na('Steam is not installed for this Windows user.'));
    if (!res.games.length) return picker.append(na('No installed Steam games found.'));
    picker.append(h('div.picker', res.games.map((g) => h('button', { onclick: () => setTarget({ type: 'steam', appId: g.appId, appName: g.name, installDir: g.installDir }, g.name) },
      g.name, h('small', `app ${g.appId} · ${g.installDir}`)))));
  };

  const plan = h('select',
    h('option', { value: '' }, 'Do not change the power plan'),
    plans.map((p) => h('option', { value: p.guid, selected: p.guid === draft.powerPlan }, `${p.name}${p.active ? ' (current)' : ''}`)));

  const pauseBoxes = settings.pausableProcesses.map((n) => {
    const box = h('input', { type: 'checkbox', checked: draft.pauseProcesses.includes(n) });
    box.dataset.name = n;
    return h('label.check', box, h('span', n));
  });
  const stale = draft.pauseProcesses.filter((n) => !settings.pausableProcesses.includes(n));

  const record = h('input', { type: 'checkbox', checked: draft.recordFrames });
  const notes = h('textarea', { maxlength: 4000, placeholder: 'Anything you want to remember: settings, driver notes, mods…' });
  notes.value = draft.notes;

  const save = async () => {
    const input = {
      ...draft,
      name: name.value,
      powerPlan: plan.value || null,
      pauseProcesses: pauseBoxes.map((l) => l.querySelector('input')).filter((b) => b.checked).map((b) => b.dataset.name),
      recordFrames: record.checked,
      notes: notes.value,
    };
    const saved = await attempt(() => api.call('profiles:save', input), 'Profile not saved');
    if (saved) {
      toast('Profile saved', saved.name);
      renderList();
    }
  };

  root.append(
    card('Game', h('div.stack',
      h('label.field', h('span', 'Profile name'), name),
      targetText,
      h('div.row',
        h('button.btn', { onclick: fromRunning }, 'Pick a running game'),
        h('button.btn', { onclick: fromFile }, 'Browse for .exe'),
        h('button.btn', { onclick: fromSteam }, 'From Steam library')),
      picker)),
    card('Power plan', plan, h('p.faint', 'Switching plans does not need administrator rights. The previous plan comes back when the game closes.')),
    card('Pause while playing', settings.pausableProcesses.length
      ? h('div.stack', h('div.grid', pauseBoxes), h('p.faint', 'Only programs on your pausable list (Settings) can be chosen. System, security and anti-cheat processes can never be paused.'))
      : h('div.row', na('Your pausable list is empty.'), h('button.btn.small', { onclick: () => navigate('settings') }, 'Add programs in Settings')),
    stale.length ? h('div.notice', `Removed from the pausable list since this profile was saved, so they will not be paused: ${stale.join(', ')}`) : null),
    card('Frame times', h('label.check', record, h('span', 'Log frame times with PresentMon while this game runs'))),
    card('Notes', notes),
    h('div.row', { style: 'margin-top:16px' },
      h('button.btn.primary', { onclick: save }, 'Save profile'),
      h('button.btn', { onclick: () => renderList() }, 'Cancel')),
  );
}
