// The Framewell mark: an F monogram with a single "frame" square, cut from a rounded
// badge. It is the only graphic in the interface; everything else is type.
// Same shapes as assets/icon.svg and scripts/make-icon.js (x, y, width, height on a 32 grid).

const NS = 'http://www.w3.org/2000/svg';
const MARK_RECTS = [[9, 7, 4.5, 18], [9, 7, 14, 4.5], [9, 14.25, 10, 4], [19, 20.5, 4.5, 4.5]];

export function logo(size = 30) {
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 32 32');
  svg.setAttribute('width', size);
  svg.setAttribute('height', size);
  svg.setAttribute('class', 'logo');
  svg.setAttribute('aria-hidden', 'true');
  const rect = (attrs) => {
    const r = document.createElementNS(NS, 'rect');
    for (const [k, v] of Object.entries(attrs)) r.setAttribute(k, v);
    return r;
  };
  svg.append(rect({ x: 1, y: 1, width: 30, height: 30, rx: 9, class: 'logo-badge' }));
  for (const [x, y, width, height] of MARK_RECTS) svg.append(rect({ x, y, width, height, rx: 1.2, class: 'logo-mark' }));
  return svg;
}
