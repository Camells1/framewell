import { api, h, card, icon, empty, pageHead, button, clear } from '../ui.js';
import { navigate } from '../state.js';

let tbody = null;
let host = null;

const ICONS = { powerplan: 'plan', process: 'pause', snapshot: 'undo', session: 'bolt', clip: 'rec', replay: 'rec', perf: 'frames', settings: 'settings', transfer: 'download' };

export async function render(root) {
  root.append(pageHead('Activity', 'Change log', 'Every change Hitchhound makes to your PC, and every undo. Also kept in logs/changes.jsonl in the data folder.'));
  host = h('div');
  root.append(host);
  const entries = await api.call('changes:recent');
  if (!entries.length) {
    host.append(h('div.card', empty('activity', 'Nothing changed yet', 'When a profile applies or reverts, each step shows up here with the time and the result.',
      button('Create a profile', () => navigate('profiles', 'new'), { kind: 'small' }))));
    return;
  }
  tbody = h('tbody', entries.map(row));
  host.append(card(null, h('table', h('thead', h('tr', h('th', ''), h('th', 'Time'), h('th', 'What happened'))), tbody)));
}

export function dispose() {
  tbody = host = null;
}

export function onChange(entry) {
  if (tbody) tbody.prepend(row(entry));
  else if (host) {
    clear(host);
    tbody = h('tbody', row(entry));
    host.append(card(null, h('table', h('thead', h('tr', h('th', ''), h('th', 'Time'), h('th', 'What happened'))), tbody)));
  }
}

function row(e) {
  const t = new Date(e.time);
  const kind = e.action.split('.')[0];
  return h('tr',
    h('td', { style: `width:30px;color:${e.ok ? 'var(--accent-text)' : 'var(--bad)'}` }, icon(e.ok ? ICONS[kind] || 'check' : 'warn', 16)),
    h('td.faint.num', { style: 'white-space:nowrap;width:170px' }, `${t.toLocaleDateString()} ${t.toLocaleTimeString()}`),
    h('td', h('div', e.detail || e.action), e.error ? h('div.small', { style: 'color:var(--bad)' }, e.error) : h('div.faint.small.mono', e.action)));
}
