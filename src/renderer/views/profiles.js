import { api, h, card, na, attempt, clear, toast, button, empty, pageHead, modal, segmented } from '../ui.js';
import { shared, navigate } from '../state.js';

let root = null;

export async function render(el, arg) {
  root = el;
  delete root.dataset.mode;
  if (arg === 'new') return chooseTemplate();
  if (arg === 'detect') return renderDetect();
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
    button('Find games', () => renderDetect(), { kind: 'ghost' }),
    button('New profile', () => chooseTemplate(), { kind: 'primary' })));
  root.append(dropZone());

  if (!profiles.length) {
    root.append(h('div.card', { style: 'margin-top:14px' }, empty('No profiles yet', 'Start from a template, let Framewell find your installed and running games, or drop a game .exe above.',
      button('Find games', () => renderDetect()),
      button('Create a profile', () => chooseTemplate(), { kind: 'primary' }))));
    return;
  }
  root.append(h('div', { style: 'height:14px' }));
  const activeId = shared.session?.active?.profileId;
  profiles.forEach((p, i) => {
    const tags = [
      h('span.tag', p.powerPlan ? planName(p.powerPlan) : 'plan unchanged'),
      h('span.tag', p.pauseProcesses.length ? `pauses ${p.pauseProcesses.length}` : 'pauses nothing'),
      h('span.tag', p.recordFrames ? 'frame log' : 'no frame log'),
    ];
    root.append(h('div.profile', { class: p.id === activeId ? 'active' : '' },
      h('div.avatar', (p.name || '?').trim()[0].toUpperCase()),
      h('div.grow',
        h('div.row', h('span.title', p.name), p.id === activeId ? h('span.state.good', 'Active') : null),
        h('div.muted.small.truncate', targetLabel(p.target)),
        h('div.tags', tags),
        p.notes ? h('div.faint.small.truncate', { style: 'margin-top:4px' }, p.notes) : null),
      h('div.row.nowrap',
        button('Up', () => move(p.id, -1), { kind: 'ghost small', title: 'Move up (higher priority)', disabled: i === 0 }),
        button('Down', () => move(p.id, 1), { kind: 'ghost small', title: 'Move down', disabled: i === profiles.length - 1 }),
        !shared.session?.active ? button('Apply now', () => applyNow(p), { kind: 'small' }) : null,
        button('Edit', () => renderEditor(p.id), { kind: 'small' }),
        button('Duplicate', () => duplicate(p), { kind: 'ghost small', title: 'Duplicate' }),
        button('Delete', () => remove(p), { kind: 'ghost small danger', title: 'Delete' }))));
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
    h('div.actions', button('Cancel', () => close(false), { kind: 'ghost' }), button('Delete profile', () => close(true), { kind: 'danger' })),
  ]);
  if (ok && (await attempt(() => api.call('profiles:delete', p.id), 'Could not delete')) !== undefined) renderList();
}

function changeList(items) {
  return h('ul.changes', items.map((it) => h('li', { class: it.warn ? 'warn' : '' },
    h('div', it.text, it.detail ? h('div.detail', it.detail) : null))));
}

async function applyNow(p) {
  const items = await attempt(() => api.call('profiles:preview', p));
  if (!items) return;
  const ok = await modal((close) => [
    h('h3', `Apply ${p.name} now?`),
    h('p.muted', 'Its game is running, so this is what changes right away:'),
    changeList(items),
    h('div.actions', button('Cancel', () => close(false), { kind: 'ghost' }), button('Apply', () => close(true), { kind: 'primary' })),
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
      ? h('div.row.nowrap', h('div.avatar', (draft.target.appName || draft.target.exeName || '?')[0].toUpperCase()),
        h('div.grow', h('div', targetLabel(draft.target)), h('div.faint.small.truncate', draft.target.exePath || draft.target.installDir || '')))
      : h('div.notice', h('div.grow', 'Choose the game this profile belongs to.')));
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
      card('Game', h('div.stack',
        h('label.field', h('span', 'Profile name'), name),
        targetText,
        h('div.row',
          button('Running game', fromRunning),
          button('Browse for .exe', fromFile),
          button('Steam library', fromSteam)),
        picker)),
      card('Power plan', plan, h('p.faint.small', { style: 'margin:10px 0 0' }, 'Switching plans does not need administrator rights.')),
      card('Pause while playing', settings.pausableProcesses.length
        ? h('div.stack', h('div.grid', pauseBoxes), h('p.faint.small', 'Only programs on your pausable list in Settings can be chosen. System, security and anti-cheat processes are always refused.'))
        : h('div.row', na('Your pausable list is empty.'), button('Add programs in Settings', () => navigate('settings'), { kind: 'small' })),
      stale.length ? h('div.notice', { style: 'margin-top:12px' }, h('div.grow', `No longer on the pausable list, so not paused: ${stale.join(', ')}`)) : null),
      card('Frame times', recordHost),
      card('Notes', notes),
      h('div.row', button(existing ? 'Save changes' : 'Save profile', save, { kind: 'primary big' }), button('Cancel', () => renderList(), { kind: 'ghost' }))),
    h('div.preview', card('When the game starts', previewBody))));
  refresh();
  if (!existing) name.focus();
}

// ---------- Adding games: drag and drop, and detection ----------

function exeTarget(exePath) {
  const base = exePath.split(/[\\/]/).pop();
  return { target: { type: 'exe', exeName: base.toLowerCase(), exePath }, name: base.replace(/\.exe$/i, '') };
}

function dropZone() {
  const zone = h('div.dropzone', h('strong', 'Drop a game .exe here'), h('div.small', 'or use Find games / New profile. Any program can be added by hand.'));
  zone.addEventListener('dragover', (e) => { e.preventDefault(); zone.classList.add('over'); });
  zone.addEventListener('dragleave', () => zone.classList.remove('over'));
  zone.addEventListener('drop', (e) => {
    e.preventDefault();
    zone.classList.remove('over');
    const file = e.dataTransfer.files[0];
    const full = file && api.pathForFile(file);
    if (!full || !/\.exe$/i.test(full)) return toast('Not a program', 'Drop the game\'s .exe file (for a shortcut, open its file location first).', { bad: true });
    renderEditor(null, exeTarget(full));
  });
  return zone;
}

const VERDICT = { likely: 'Likely a game', possible: 'Possibly a game', unlikely: 'Probably not a game' };

async function decide(r, decision) {
  await attempt(() => api.call('detect:decide', r.exePath, decision), 'Not saved');
}

async function renderDetect() {
  root.dataset.mode = 'detect';
  clear(root);
  root.append(pageHead('Profiles', 'Find games',
    'Framewell reads your launchers\' install records and looks at programs with a window open now. It only suggests; nothing is changed until you save a profile.',
    button('Back to profiles', () => renderList(), { kind: 'ghost' })));
  const body = h('div', card(null, h('p.muted', 'Scanning libraries and running programs… (reading GPU load takes a few seconds)')));
  root.append(body);
  const res = await attempt(() => api.call('detect:scan'), 'Scan failed');
  if (!res || root?.dataset.mode !== 'detect') return;
  clear(body);

  const running = res.running.filter((r) => r.verdict !== 'unlikely' || r.decision === 'game');
  const quiet = res.running.length - running.length;
  body.append(card(`Running now · ${res.running.length} windowed programs`,
    running.length ? h('table', h('tbody', running.map((r) => h('tr',
      h('td', h('div.confidence', { class: r.verdict }, `${r.score}%`)),
      h('td', h('div', { style: 'font-weight:600' }, r.title), h('div.faint.small', `${VERDICT[r.verdict]} · ${r.reasons.join(', ')}`), h('div.faint.small.mono.truncate', { style: 'max-width:520px' }, r.exePath)),
      h('td.num', h('div.row.nowrap', { style: 'justify-content:flex-end' },
        r.hasProfile ? h('span.state.good', 'Has a profile') : null,
        r.decision === 'not-game' ? [h('span.state', 'Marked not a game'), button('Undo', () => decide(r, null).then(renderDetect), { kind: 'small ghost' })] : null,
        !r.hasProfile && r.decision !== 'not-game' ? [
          button('Make profile', async () => { await decide(r, 'game'); renderEditor(null, exeTarget(r.exePath)); }, { kind: 'small primary' }),
          button('Not a game', () => decide(r, 'not-game').then(renderDetect), { kind: 'small ghost' })] : null))))))
      : h('p.muted', 'No running program looks like a game right now. Start the game and scan again, or add its .exe by hand.'),
    quiet ? h('p.faint.small', `${quiet} other windowed programs (browsers, launchers, tools) scored too low to list.`) : null));

  const lib = res.library;
  const stores = Object.entries(lib.found).map(([store, n]) => `${store} ${n}`).join(' · ');
  body.append(h('div', { style: 'height:14px' }), card(`Installed · ${lib.games.length} games`,
    h('p.faint.small', { style: 'margin-top:-6px' }, `Found per launcher: ${stores}. A launcher that is not installed, or keeps its list somewhere unreadable, shows 0.`),
    lib.games.length ? h('div.picker', lib.games.map((g) => h('button', {
      onclick: () => renderEditor(null, g.store === 'Steam'
        ? { target: { type: 'steam', appId: g.id, appName: g.name, installDir: g.installDir }, name: g.name }
        : g.exe ? { target: { type: 'exe', exeName: g.exe, exePath: null }, name: g.name } : { name: g.name }),
    }, g.name, h('small', `${g.store} · ${g.installDir}${g.exe ? '' : ' · pick the .exe in the editor'}`)))) : h('p.muted', 'No installed games found in Steam, Epic, GOG, Battle.net or the Xbox app.')));
}
