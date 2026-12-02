// Small DOM helpers. All text goes through textContent, never innerHTML.

export const api = window.stillframe;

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

export function toast(title, body, { bad = false, ms = 4500 } = {}) {
  const el = h('div.toast', { class: bad ? 'bad' : '' }, h('strong', title), body ? h('span.muted', body) : null);
  document.getElementById('toasts').append(el);
  setTimeout(() => el.remove(), ms);
}

/** Run an API call; on failure show the error and return undefined. */
export async function attempt(fn, failTitle = 'Something went wrong') {
  try {
    return await fn();
  } catch (err) {
    toast(failTitle, err.message, { bad: true, ms: 7000 });
    return undefined;
  }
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

export function since(iso) {
  const s = Math.max(0, Math.round((Date.now() - new Date(iso)) / 1000));
  const m = Math.floor(s / 60);
  return m ? `${m}m ${String(s % 60).padStart(2, '0')}s` : `${s}s`;
}

export const fmt = (v, digits = 0, unit = '') => (v == null ? na('–') : `${Number(v).toFixed(digits)}${unit}`);

export function card(title, ...body) {
  return h('div.card', title ? h('h2', title) : null, ...body);
}

export function kv(pairs) {
  return h('dl.kv', pairs.filter(Boolean).flatMap(([k, v]) => [h('dt', k), h('dd', v == null || v === '' ? na() : v)]));
}

export function clear(el) {
  while (el.firstChild) el.firstChild.remove();
  return el;
}
