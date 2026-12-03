'use strict';

// Rasterises the Framewell mark (same shapes as src/renderer/logo.js and assets/icon.svg)
// to assets/icon.png, 256 px with 4x4 supersampling, using only Node. Run: npm run icon

const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const SIZE = 256;
const S = SIZE / 32;
const AMBER = [0xff, 0xb5, 0x47];
const INK = [0x1b, 0x14, 0x10];
const RECTS = [[9, 7, 4.5, 18], [9, 7, 14, 4.5], [9, 14.25, 10, 4], [19, 20.5, 4.5, 4.5]];

function inRoundRect(x, y) {
  const r = 9;
  const cx = Math.min(Math.max(x, 1 + r), 31 - r);
  const cy = Math.min(Math.max(y, 1 + r), 31 - r);
  return x >= 1 && x <= 31 && y >= 1 && y <= 31 && (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
}

function sample(x, y) {
  if (!inRoundRect(x, y)) return null;
  return RECTS.some(([rx, ry, w, h]) => x >= rx && x <= rx + w && y >= ry && y <= ry + h) ? INK : AMBER;
}

const raw = Buffer.alloc(SIZE * (SIZE * 4 + 1));
for (let py = 0; py < SIZE; py++) {
  raw[py * (SIZE * 4 + 1)] = 0;
  for (let px = 0; px < SIZE; px++) {
    let r = 0; let g = 0; let b = 0; let a = 0;
    for (let sy = 0; sy < 4; sy++) {
      for (let sx = 0; sx < 4; sx++) {
        const c = sample((px + (sx + 0.5) / 4) / S, (py + (sy + 0.5) / 4) / S);
        if (c) { r += c[0]; g += c[1]; b += c[2]; a++; }
      }
    }
    const o = py * (SIZE * 4 + 1) + 1 + px * 4;
    if (a) { raw[o] = r / a; raw[o + 1] = g / a; raw[o + 2] = b / a; raw[o + 3] = (a / 16) * 255; }
  }
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(zlib.crc32(body));
  return Buffer.concat([len, body, crc]);
}

const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(SIZE, 0);
ihdr.writeUInt32BE(SIZE, 4);
ihdr.set([8, 6, 0, 0, 0], 8);
const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0)),
]);
const out = path.join(__dirname, '..', 'assets', 'icon.png');
fs.writeFileSync(out, png);
console.log(`Wrote ${out}`);
