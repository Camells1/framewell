// Small DOM helpers and the shared pieces every page uses. All text goes through
// textContent, never innerHTML.

import { icon } from './icons.js';
import { navigate } from './state.js';

export { icon };
export const api = window.hitchhound;

/** h('div.card', { onclick }, 'text', child, ...) */
export function h(tag, props, ...children) {
  const [name, ...classes] = tag.split('.');
  const el = document.createElement(name || 'div');
  if (classes.length) el.className = classes.join(' ');
  if (props && (typeof props !== 'object' || props instanceof Node || Array.isArray(props))) {
    children.unshift(props);
    props = null;
  }
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className += (el.className ? ' ' : '') + v;
    else if (k === 'style') el.style.cssText = v;
    else if (k in el && typeof v !== 'string') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

export const na = (text = 'not available') => h('span.na', text);

export function clear(el) {
  while (el.firstChild) el.firstChild.remove();
  return el;
}

export function pageHead(eyebrow, title, lead, ...actions) {
  return h('div.page-head',
    h('div', h('div.eyebrow', eyebrow), h('h1', title), lead ? h('p.lead', lead) : null),
    actions.length ? h('div.row', actions) : null);
}

export function card(title, ...body) {
  const head = !title ? null : Array.isArray(title) ? h('h2', icon(title[0], 15), title[1]) : h('h2', title);
  return h('div.card', head, ...body);
}

export function kv(pairs) {
  return h('dl.kv', pairs.filter(Boolean).flatMap(([k, v]) => [h('dt', k), h('dd', v == null || v === '' ? na() : v)]));
}

export function empty(iconName, title, text, ...actions) {
  return h('div.empty', icon(iconName, 34), h('div.empty-title', title), h('p', text), actions.length ? h('div.row', { style: 'justify-content:center' }, actions) : null);
}

export function segmented(options, value, onchange) {
  return h('div.segmented', options.map(([v, label]) => h('button', {
    class: String(v) === String(value) ? 'on' : '',
    onclick: () => { if (String(v) !== String(value)) onchange(v); },
  }, label)));
}

export function button(label, onclick, { kind = '', icon: iconName, title, disabled } = {}) {
  return h(`button.btn${kind ? `.${kind.split(' ').join('.')}` : ''}`, { onclick, title, disabled }, iconName ? icon(iconName, 16) : null, label);
}

/** A suggested next step for an error message, if we can tell which page fixes it. */
function nextStep(message) {
  if (/Settings/.test(message)) return { label: 'Open Settings', run: () => navigate('settings') };
  if (/Revert now|profile is active/i.test(message)) return { label: 'Go to Home', run: () => navigate('home') };
  return null;
}

export function toast(title, body, { bad = false, ms = 4500, action } = {}) {
  const act = action || (bad && body ? nextStep(body) : null);
  const el = h('div.toast', { class: bad ? 'bad' : '' }, icon(bad ? 'warn' : 'check', 18),
    h('div.grow', h('strong', title), body ? h('span.muted.small', body) : null,
      act ? h('div', button(act.label, () => { act.run(); el.remove(); }, { kind: 'small' })) : null));
  document.getElementById('toasts').append(el);
  setTimeout(() => el.remove(), act ? ms + 4000 : ms);
}

/** Run an API call; on failure show the error (with a next step when known) and return undefined. */
export async function attempt(fn, failTitle = 'That did not work') {
  try {
    return await fn();
  } catch (err) {
    toast(failTitle, err.message, { bad: true, ms: 8000 });
    return undefined;
  }
}

/** Open a modal. build(close) returns its content. Resolves with whatever close() gets. */
export function modal(build) {
  return new Promise((resolve) => {
    const prevFocus = document.activeElement;
    const close = (value) => {
      back.remove();
      document.removeEventListener('keydown', onKey, true);
      prevFocus?.focus?.();
      resolve(value);
    };
    const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(undefined); } };
    const box = h('div.modal', { role: 'dialog', 'aria-modal': 'true', tabindex: '-1' }, build(close));
    const back = h('div.modal-back', { onclick: (e) => { if (e.target === back) close(undefined); } }, box);
    document.body.append(back);
    document.addEventListener('keydown', onKey, true);
    (box.querySelector('[autofocus]') || box.querySelector('button.primary') || box).focus();
  });
}

export function confirmModal(title, text, { ok = 'Continue', danger = false, body } = {}) {
  return modal((close) => [
    h('h3', title),
    text ? h('p.muted', text) : null,
    body || null,
    h('div.actions', button('Cancel', () => close(false), { kind: 'ghost' }), button(ok, () => close(true), { kind: danger ? 'danger' : 'primary' })),
  ]);
}

export function bytes(n) {
  if (n == null) return null;
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  while (n >= 1024 && i < units.length - 1) { n /= 1024; i++; }
  return `${n.toFixed(n >= 10 || i === 0 ? 0 : 1)} ${units[i]}`;
}

export function when(iso) {
  if (!iso) return '';
  return new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

export function ago(iso) {
  const s = Math.round((Date.now() - new Date(iso)) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} d ago`;
}

export function clock(iso) {
  const s = Math.max(0, Math.round((Date.now() - new Date(iso)) / 1000));
  const p = (n) => String(n).padStart(2, '0');
  return s >= 3600 ? `${Math.floor(s / 3600)}:${p(Math.floor(s / 60) % 60)}:${p(s % 60)}` : `${p(Math.floor(s / 60))}:${p(s % 60)}`;
}

export const fmt = (v, digits = 0, unit = '') => (v == null ? '–' : `${Number(v).toFixed(digits)}${unit}`);

/** A frame-rate figure in the user's chosen unit: FPS, or the equivalent frame time. */
export function rate(fps, units, digits = 0) {
  if (fps == null) return { v: '–', unit: '' };
  return units === 'ms' ? { v: (1000 / fps).toFixed(1), unit: 'ms' } : { v: fps.toFixed(digits), unit: 'fps' };
}
