import { api, h, card, na, attempt, clear, toast, icon, button, empty, pageHead, modal, segmented } from '../ui.js';
import { shared, navigate } from '../state.js';

let root = null;

export async function render(el, arg) {
  root = el;
  delete root.dataset.mode;
  if (arg === 'new') return chooseTemplate();
  if (typeof arg === 'string') return renderEditor(arg);
  return renderList();
}

export function dispose() {
  if (root) delete root.dataset.mode;
  root = null;
}

export function onSession() {
  if (root?.dataset.mode === 'list') renderList();
}

export function onProfiles() {
  if (root?.dataset.mode === 'list') renderList();
}

const targetLabel = (t) => (!t ? 'no game chosen' : t.type === 'steam' ? `Steam · ${t.appName}` : t.exeName);

async function renderList() {
  const [profiles, plans] = await Promise.all([api.call('profiles:list'), api.call('powerplans:list').catch(() => [])]);
  if (!root) return;
  root.dataset.mode = 'list';
  clear(root);
  const planName = (guid) => plans.find((p) => p.guid === guid)?.name || 'missing plan';
  root.append(pageHead(`Profiles · ${profiles.length}`, 'Game profiles',
    'A profile applies when its game starts and is undone when it closes. When several games run, the higher one wins.',
    button('New profile', () => chooseTemplate(), { kind: 'primary', icon: 'plus' })));

  if (!profiles.length) {
    root.append(h('div.card', empty('profiles', 'No profiles yet', 'Start from a template, pick the game, and see exactly what will change before you save.',
      button('Create your first profile', () => chooseTemplate(), { kind: 'primary', icon: 'plus' }))));
    return;
  }
  const activeId = shared.session?.active?.profileId;
  profiles.forEach((p, i) => {
    const tags = [
      h('span.tag', icon('plan', 13), p.powerPlan ? planName(p.powerPlan) : 'plan unchanged'),
      h('span.tag', icon('pause', 13), p.pauseProcesses.length ? `pauses ${p.pauseProcesses.length}` : 'pauses nothing'),
      h('span.tag', icon('frames', 13), p.recordFrames ? 'frame log' : 'no frame log'),
    ];
    root.append(h('div.profile', { class: p.id === activeId ? 'active' : '' },
      h('div.avatar', (p.name || '?').trim()[0].toUpperCase()),
      h('div.grow',
        h('div.row', h('span.title', p.name), p.id === activeId ? h('span.pill.good', h('span.dot.live'), 'active') : null),
        h('div.muted.small.truncate', targetLabel(p.target)),
        h('div.tags', tags),
        p.notes ? h('div.faint.small.truncate', { style: 'margin-top:4px' }, p.notes) : null),
      h('div.row.nowrap',
        button('', () => move(p.id, -1), { kind: 'ghost icon-only', icon: 'up', title: 'Move up (higher priority)', disabled: i === 0 }),
        button('', () => move(p.id, 1), { kind: 'ghost icon-only', icon: 'down', title: 'Move down', disabled: i === profiles.length - 1 }),
        !shared.session?.active ? button('Apply now', () => applyNow(p), { kind: 'small', icon: 'bolt' }) : null,
        button('Edit', () => renderEditor(p.id), { kind: 'small' }),
        button('', () => duplicate(p), { kind: 'ghost icon-only', icon: 'copy', title: 'Duplicate' }),
        button('', () => remove(p), { kind: 'ghost icon-only danger', icon: 'trash', title: 'Delete' }))));
  });
}

async function move(id, delta) {
  await attempt(() => api.call('profiles:move', id, delta));
  renderList();
}

async function duplicate(p) {
  const { id, createdAt, updatedAt, ...rest } = p;
  const copy = await attempt(() => api.call('profiles:save', { ...rest, name: `${p.name} copy`.slice(0, 80) }), 'Could not duplicate');
  if (copy) renderEditor(copy.id);
}

async function remove(p) {
  const ok = await modal((close) => [
    h('h3', `Delete ${p.name}?`),
    h('p.muted', 'The profile is removed. Frame logs and clips from it stay where they are.'),
    h('div.actions', button('Cancel', () => close(false), { kind: 'ghost' }), button('Delete profile', () => close(true), { kind: 'danger', icon: 'trash' })),
  ]);
  if (ok && (await attempt(() => api.call('profiles:delete', p.id), 'Could not delete')) !== undefined) renderList();
}

function changeList(items) {
  return h('ul.changes', items.map((it) => h('li', { class: it.warn ? 'warn' : '' },
    icon(it.warn ? 'warn' : { plan: 'plan', pause: 'pause', frames: 'frames', none: 'check' }[it.kind], 16),
    h('div', it.text, it.detail ? h('div.detail', it.detail) : null))));
}

async function applyNow(p) {
  const items = await attempt(() => api.call('profiles:preview', p));
  if (!items) return;
  const ok = await modal((close) => [
    h('h3', `Apply ${p.name} now?`),
    h('p.muted', 'Its game is running, so this is what changes right away:'),
    changeList(items),
    h('div.actions', button('Cancel', () => close(false), { kind: 'ghost' }), button('Apply', () => close(true), { kind: 'primary', icon: 'bolt' })),
  ]);
  if (ok) attempt(() => api.call('session:apply', p.id), 'Could not apply');
}

async function chooseTemplate() {
  const templates = await api.call('templates:list');
  const choice = await modal((close) => [
    h('h3', 'New profile'),
    h('p.muted', 'Start from a template; you can change every part before saving.'),
    h('div.templates', { style: 'margin-top:16px' },
      h('button.template', { onclick: () => close('blank') }, h('b', 'Blank'), h('span', 'Nothing changes except an optional frame log.')),
      templates.map((t) => h('button.template', { onclick: () => close(t.id) }, h('b', t.name), h('span', t.blurb)))),
    h('div.actions', button('Cancel', () => close(), { kind: 'ghost' })),
  ]);
  if (!choice) {
    if (root && !root.dataset.mode) renderList();
    return;
  }
  const draft = choice === 'blank' ? null : await attempt(() => api.call('templates:draft', choice));
  renderEditor(null, draft);
}

async function renderEditor(id, template) {
  const [profiles, plans, { settings }] = await Promise.all([
    api.call('profiles:list'), api.call('powerplans:list').catch(() => []), api.call('settings:get'),
  ]);
  if (!root) return;
  root.dataset.mode = 'edit';
  const existing = profiles.find((p) => p.id === id);
  const draft = existing ? structuredClone(existing)
    : { name: '', target: null, powerPlan: null, pauseProcesses: [], recordFrames: true, notes: '', ...template };

  clear(root);
  root.append(pageHead(existing ? 'Edit profile' : 'New profile', existing ? existing.name : 'Pick a game', 'Nothing on your PC changes until the game is running.'));

  const name = h('input', { type: 'text', value: draft.name, maxlength: 80, placeholder: 'e.g. Counter-Strike 2' });
  const targetText = h('div');
  const picker = h('div');
  const showTarget = () => {
    clear(targetText).append(draft.target
      ? h('div.row.nowrap', h('div.avatar', icon(draft.target.type === 'steam' ? 'play' : 'chip', 20)),
        h('div.grow', h('div', targetLabel(draft.target)), h('div.faint.small.truncate', draft.target.exePath || draft.target.installDir || '')))
      : h('div.notice', icon('warn', 18), h('div.grow', 'Choose the game this profile belongs to.')));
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
    clear(picker).append(h('p.muted', 'Reading your Steam library…'));
    const res = await attempt(() => api.call('steam:games'), 'Could not read the Steam library');
    clear(picker);
    if (!res?.available) return picker.append(na('Steam is not installed for this Windows user. Use "Browse for .exe" instead.'));
    if (!res.games.length) return picker.append(na('No installed Steam games found.'));
    picker.append(h('div.picker', res.games.map((g) => h('button', { onclick: () => setTarget({ type: 'steam', appId: g.appId, appName: g.name, installDir: g.installDir }, g.name) },
      g.name, h('small', `app ${g.appId} · ${g.installDir}`)))));
  };

  const plan = h('select', { onchange: () => refresh() },
    h('option', { value: '' }, 'Leave the power plan alone'),
    plans.map((p) => h('option', { value: p.guid, selected: p.guid === draft.powerPlan }, `${p.name}${p.active ? ' (current)' : ''}`)));

  const pauseBoxes = settings.pausableProcesses.map((n) => {
    const box = h('input', { type: 'checkbox', checked: draft.pauseProcesses.includes(n), onchange: () => refresh() });
    box.dataset.name = n;
    return h('label.check', box, h('span.mono', n));
  });
  const stale = draft.pauseProcesses.filter((n) => !settings.pausableProcesses.includes(n));
  let recordFrames = draft.recordFrames;
  const recordHost = h('div');
  const drawRecord = () => clear(recordHost).append(segmented([[true, 'Log frame times'], [false, 'Off']], recordFrames, (v) => { recordFrames = v === true || v === 'true'; drawRecord(); refresh(); }));
  drawRecord();
  const notes = h('textarea', { maxlength: 4000, placeholder: 'Anything to remember: in-game settings, driver notes, mods…' });
  notes.value = draft.notes;

  const collect = () => ({
    ...draft,
    name: name.value,
    powerPlan: plan.value || null,
    pauseProcesses: pauseBoxes.map((l) => l.querySelector('input')).filter((b) => b.checked).map((b) => b.dataset.name),
    recordFrames,
    notes: notes.value,
  });

  const previewBody = h('div');
  let pending = 0;
  async function refresh() {
    const ticket = ++pending;
    const items = await api.call('profiles:preview', collect()).catch(() => null);
    if (ticket === pending && items && previewBody.isConnected) clear(previewBody).append(changeList(items));
  }

  const save = async () => {
    const saved = await attempt(() => api.call('profiles:save', collect()), 'Profile not saved');
    if (saved) {
      toast('Profile saved', `${saved.name} applies the next time ${targetLabel(saved.target)} starts.`);
      renderList();
    }
  };

  root.append(h('div.editor',
    h('div.stack',
      card(['play', 'Game'], h('div.stack',
        h('label.field', h('span', 'Profile name'), name),
        targetText,
        h('div.row',
          button('Running game', fromRunning, { icon: 'eye' }),
          button('Browse for .exe', fromFile, { icon: 'folder' }),
          button('Steam library', fromSteam, { icon: 'play' })),
        picker)),
      card(['plan', 'Power plan'], plan, h('p.faint.small', { style: 'margin:10px 0 0' }, 'Switching plans does not need administrator rights.')),
      card(['pause', 'Pause while playing'], settings.pausableProcesses.length
        ? h('div.stack', h('div.grid', pauseBoxes), h('p.faint.small', 'Only programs on your pausable list in Settings can be chosen. System, security and anti-cheat processes are always refused.'))
        : h('div.row', na('Your pausable list is empty.'), button('Add programs in Settings', () => navigate('settings'), { kind: 'small' })),
      stale.length ? h('div.notice', { style: 'margin-top:12px' }, icon('warn', 18), h('div.grow', `No longer on the pausable list, so not paused: ${stale.join(', ')}`)) : null),
      card(['frames', 'Frame times'], recordHost),
      card(['activity', 'Notes'], notes),
      h('div.row', button(existing ? 'Save changes' : 'Save profile', save, { kind: 'primary big', icon: 'check' }), button('Cancel', () => renderList(), { kind: 'ghost' }))),
    h('div.preview', card(['eye', 'When the game starts'], previewBody))));
  refresh();
  if (!existing) name.focus();
}
