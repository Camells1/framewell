// Hand-drawn icon set: 24px grid, 1.8 stroke, round joins. One consistent family.

const PATHS = {
  home: 'M3.5 11 12 4l8.5 7M5.5 9.5V20h13V9.5M10 20v-5.5h4V20',
  profiles: 'M5 6h9M18 6h1M5 12h3M12 12h7M5 18h11M20 18h-1M16 4v4M10 10v4M18 16v4',
  performance: 'M3 17h4l2-9 3 12 2.5-15L17 14h4',
  clips: 'M4 6.5A1.5 1.5 0 0 1 5.5 5h13A1.5 1.5 0 0 1 20 6.5v11a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 17.5zM12 15.2a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.4',
  activity: 'M12 7v5l3 2M20 12a8 8 0 1 1-16 0 8 8 0 0 1 16 0',
  settings: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6M12 3v2.5M12 18.5V21M3 12h2.5M18.5 12H21M5.6 5.6l1.8 1.8M16.6 16.6l1.8 1.8M5.6 18.4l1.8-1.8M16.6 7.4l1.8-1.8',
  plus: 'M12 5v14M5 12h14',
  check: 'M5 12.5 10 17l9-10',
  x: 'M6 6l12 12M18 6 6 18',
  up: 'M12 19V5M6 11l6-6 6 6',
  down: 'M12 5v14M6 13l6 6 6-6',
  play: 'M8 5.5v13l10.5-6.5z',
  folder: 'M3.5 7.5A1.5 1.5 0 0 1 5 6h4.5l2 2H19a1.5 1.5 0 0 1 1.5 1.5v8A1.5 1.5 0 0 1 19 19H5a1.5 1.5 0 0 1-1.5-1.5z',
  trash: 'M5 7h14M10 7V4.5h4V7M7 7l1 12.5h8L17 7',
  bolt: 'M13 3 5.5 13.5H12L11 21l7.5-10.5H12z',
  pause: 'M9 5v14M15 5v14',
  plan: 'M7 3.5h10v17H7zM10 7.5h4M10 11h4',
  chip: 'M7 7h10v10H7zM10 3v4M14 3v4M10 17v4M14 17v4M3 10h4M3 14h4M17 10h4M17 14h4',
  gpu: 'M3 7h18v10H3zM7 17v3M3 4v3M15.5 12a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0',
  memory: 'M3 8h18v8H3zM7 8v8M11 8v8M15 8v8M5 16v3M19 16v3',
  display: 'M3.5 5h17v11h-17zM9 20h6M12 16v4',
  copy: 'M8 8h11v11H8zM5 15H4V4h11v1',
  keyboard: 'M3 7h18v10H3zM7 11h.01M11 11h.01M15 11h.01M8 14h8',
  download: 'M12 4v11M7 10l5 5 5-5M5 20h14',
  upload: 'M12 20V9M7 14l5-5 5 5M5 4h14',
  eye: 'M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12M12 14.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5',
  warn: 'M12 4 2.5 20h19zM12 10v4.5M12 17.5h.01',
  undo: 'M9 14 4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3',
  rec: 'M12 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10',
  frames: 'M4 19V5M4 19h16M8 15l3-4 3 2 5-7',
};

const NS = 'http://www.w3.org/2000/svg';

export function icon(name, size = 18) {
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', size);
  svg.setAttribute('height', size);
  svg.setAttribute('class', `icon icon-${name}`);
  svg.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS(NS, 'path');
  p.setAttribute('d', PATHS[name] || PATHS.x);
  svg.append(p);
  return svg;
}

/** The Hitchhound mark: a hound's head cut from a rounded square, made of two shapes. */
export function logo(size = 30) {
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 32 32');
  svg.setAttribute('width', size);
  svg.setAttribute('height', size);
  svg.setAttribute('class', 'logo');
  svg.setAttribute('aria-hidden', 'true');
  const badge = document.createElementNS(NS, 'rect');
  Object.entries({ x: 1, y: 1, width: 30, height: 30, rx: 9, class: 'logo-badge' }).forEach(([k, v]) => badge.setAttribute(k, v));
  const head = document.createElementNS(NS, 'path');
  head.setAttribute('d', 'M8 27 8.6 13.5 11.5 5.5 14.6 11.8H19.5L27 16.6 26.2 20.6H18.4L14.2 27Z');
  head.setAttribute('class', 'logo-head');
  const eye = document.createElementNS(NS, 'circle');
  Object.entries({ cx: 18.2, cy: 15.3, r: 1.45, class: 'logo-eye' }).forEach(([k, v]) => eye.setAttribute(k, v));
  svg.append(badge, head, eye);
  return svg;
}
