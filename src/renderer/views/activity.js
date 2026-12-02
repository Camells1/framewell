import { api, h, card, na } from '../ui.js';

let tbody = null;

export async function render(root) {
  root.append(h('h1', 'Activity'), h('p.lead', 'Every change Stillframe makes to your system, and every undo. Kept in changes.jsonl in the data folder.'));
  const entries = await api.call('changes:recent');
  tbody = h('tbody');
  if (!entries.length) {
    root.append(card(null, na('Nothing has been changed yet.')));
    return;
  }
  for (const e of entries) tbody.append(row(e));
  root.append(card(null, h('table', h('thead', h('tr', h('th', 'Time'), h('th', 'Action'), h('th', 'Details'))), tbody)));
}

export function dispose() {
  tbody = null;
}

export function onChange(entry) {
  tbody?.prepend(row(entry));
}

function row(e) {
  const t = new Date(e.time);
  return h('tr',
    h('td.faint', { style: 'white-space:nowrap' }, `${t.toLocaleDateString()} ${t.toLocaleTimeString()}`),
    h('td', { style: 'white-space:nowrap' }, h('span', { class: e.ok ? 'activity-ok' : 'activity-fail' }, e.ok ? '✓ ' : '✕ '), e.action),
    h('td', [e.detail, e.error ? ` — ${e.error}` : null].filter(Boolean).join('') || '–'));
}
