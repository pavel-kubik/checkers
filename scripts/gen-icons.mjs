// Generates the app icons in public/icons/ (PWA manifest, apple-touch-icon, favicon).
// Zero dependencies: draws with signed distances, 4x4 supersampling, writes PNG with node:zlib.
//   node scripts/gen-icons.mjs
// The design is a red king piece on the felt green of the app; the piece stays inside the
// central 80% circle so the same art works as a maskable icon.
import { deflateSync } from 'node:zlib';
import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const FELT = [18, 53, 40], FELT2 = [12, 39, 29], RED = [179, 38, 46], RED_DK = [122, 22, 28], IVORY = [243, 234, 216], GOLD = [242, 179, 61];

// Colour of one point (u, v in 0..1). rounded = transparent corners (purpose "any").
function shade(u, v, rounded) {
  const x = u - 0.5, y = v - 0.5;
  if (rounded) { // rounded square, radius 22% of the size
    const r = 0.22, qx = Math.max(Math.abs(x) - (0.5 - r), 0), qy = Math.max(Math.abs(y) - (0.5 - r), 0);
    if (Math.hypot(qx, qy) > r) return null;
  }
  const d = Math.hypot(x, y - 0.02);
  let c = mix(FELT, FELT2, Math.min(1, Math.hypot(x, y + 0.3) / 0.9)); // radial felt
  if (Math.hypot(x, y - 0.06) < 0.33) c = mix(c, [0, 0, 0], 0.35); // soft drop shadow
  if (d < 0.32) c = RED_DK; // piece rim
  if (d < 0.29) c = RED;
  if (d < 0.25 && d > 0.225) c = RED_DK; // inner groove
  if (crown(x, y - 0.02)) c = GOLD;
  if (d < 0.32 && d > 0.305 && y < 0) c = mix(c, IVORY, 0.4 * Math.min(1, -y / 0.25)); // highlight on the top edge
  return c;
}
// Simple three-point crown, centred.
function crown(x, y) {
  if (y > 0.08 || y < -0.11 || Math.abs(x) > 0.13) return false;
  if (y > 0.03) return true; // band
  const t = (y + 0.11) / 0.14; // 0 at the tips, 1 at the band
  const ax = Math.abs(x);
  const tip = (cx) => Math.abs(ax - cx) < 0.045 * t + 0.008;
  return tip(0) || tip(0.12) || (t > 0.55 && ax < 0.13);
}
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);

// RGBA pixels of the icon art at size x size.
export function pixels(size, rounded) {
  const S = 4, px = Buffer.alloc(size * size * 4);
  for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) {
    let r = 0, g = 0, b = 0, a = 0;
    for (let sj = 0; sj < S; sj++) for (let si = 0; si < S; si++) {
      const c = shade((i + (si + 0.5) / S) / size, (j + (sj + 0.5) / S) / size, rounded);
      if (c) { r += c[0]; g += c[1]; b += c[2]; a++; }
    }
    const o = (j * size + i) * 4;
    if (a) { px[o] = Math.round(r / a); px[o + 1] = Math.round(g / a); px[o + 2] = Math.round(b / a); }
    px[o + 3] = Math.round(255 * a / (S * S));
  }
  return px;
}
export const render = (size, rounded) => png(size, size, pixels(size, rounded));

const CRC = new Int32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c; });
function crc32(buf) { let c = -1; for (const b of buf) c = CRC[(c ^ b) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; }
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
// PNG from 8-bit pixels: 4 channels = RGBA, 3 = RGB (no alpha channel, e.g. the App Store icon).
export function png(w, h, data, ch = 4) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = ch === 3 ? 2 : 6;
  const raw = Buffer.alloc((w * ch + 1) * h);
  for (let y = 0; y < h; y++) data.copy(raw, y * (w * ch + 1) + 1, y * w * ch, (y + 1) * w * ch);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

export const ICONS = [
  { file: 'icon-192.png', size: 192, rounded: true },
  { file: 'icon-512.png', size: 512, rounded: true },
  { file: 'maskable-512.png', size: 512, rounded: false },
  { file: 'apple-touch-icon.png', size: 180, rounded: false },
  { file: 'favicon-32.png', size: 32, rounded: true },
];

if (import.meta.url === `file://${process.argv[1]}`) {
  const dir = new URL('../public/icons/', import.meta.url).pathname;
  mkdirSync(dir, { recursive: true });
  for (const ic of ICONS) { writeFileSync(join(dir, ic.file), render(ic.size, ic.rounded)); console.log('wrote public/icons/' + ic.file); }
}
