// QR encoder in public/vendor/qr.js: known vectors from ISO/IEC 18004 tables plus a
// round-trip reader that walks the matrix back to the original bytes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const src = readFileSync(new URL('../public/vendor/qr.js', import.meta.url), 'utf8');
const QR = new Function(src + ';return QR;')();
const I = QR._;
const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');

test('Reed-Solomon: HELLO WORLD 1-M codewords give the published EC bytes', () => {
  // thonky.com QR tutorial / ISO 18004 annex example: version 1-M, 10 EC codewords.
  const data = [32, 91, 11, 120, 209, 114, 220, 77, 67, 64, 236, 17, 236, 17, 236, 17];
  assert.deepEqual(I.rsRemainder(data, I.rsDivisor(10)), [196, 35, 39, 119, 235, 215, 231, 226, 93, 23]);
});

test('format information strings match the standard table', () => {
  const L = ['111011111000100', '111001011110011', '111110110101010', '111100010011101',
    '110011000101111', '110001100011000', '110110001000001', '110100101110110'];
  const M = ['101010000010010', '101000100100101', '101111001111100', '101101101001011',
    '100010111111001', '100000011001110', '100111110010111', '100101010100000'];
  for (let k = 0; k < 8; k++) {
    assert.equal(I.formatBits('L', k).toString(2).padStart(15, '0'), L[k], 'L mask ' + k);
    assert.equal(I.formatBits('M', k).toString(2).padStart(15, '0'), M[k], 'M mask ' + k);
  }
});

test('version information strings match the standard table', () => {
  assert.equal(I.versionBits(7).toString(2).padStart(18, '0'), '000111110010010100');
  assert.equal(I.versionBits(8).toString(2).padStart(18, '0'), '001000010110111100');
  assert.equal(I.versionBits(40).toString(2).padStart(18, '0'), '101000110001101001');
});

test('byte-mode capacities match the standard table', () => {
  const cases = [[1, 'L', 17], [1, 'M', 14], [2, 'L', 32], [5, 'M', 84], [10, 'L', 271], [10, 'M', 213],
    [20, 'L', 858], [20, 'M', 666], [27, 'L', 1465], [40, 'L', 2953], [40, 'M', 2331], [40, 'H', 1273]];
  for (const [v, l, n] of cases) assert.equal(I.byteCapacity(v, l), n, v + '-' + l);
});

test('alignment pattern centres match the standard table', () => {
  assert.deepEqual(I.alignmentPositions(1), []);
  assert.deepEqual(I.alignmentPositions(2), [6, 18]);
  assert.deepEqual(I.alignmentPositions(7), [6, 22, 38]);
  assert.deepEqual(I.alignmentPositions(32), [6, 34, 60, 86, 112, 138]);
  assert.deepEqual(I.alignmentPositions(40), [6, 30, 58, 86, 114, 142, 170]);
});

// Minimal reader: format info -> unmask -> codewords -> de-interleave -> RS check -> bytes.
function read(q) {
  const n = q.size, at = (x, y) => q.modules[y * n + x];
  let fmt = 0;
  for (let i = 0; i <= 5; i++) fmt |= at(8, i) << i;
  fmt |= at(8, 7) << 6 | at(8, 8) << 7 | at(7, 8) << 8;
  for (let i = 9; i < 15; i++) fmt |= at(14 - i, 8) << i;
  let ecl, mask;
  for (const l of 'LMQH') for (let k = 0; k < 8; k++) if (I.formatBits(l, k) === fmt) { ecl = l; mask = k; }
  assert.ok(ecl, 'format info decodes');
  const ver = (n - 17) / 4;
  // function-module map rebuilt from an all-light encode of the same version
  const fn = new Uint8Array(n * n);
  const mark = (x, y) => { if (x >= 0 && y >= 0 && x < n && y < n) fn[y * n + x] = 1; };
  for (let i = 0; i < n; i++) { mark(6, i); mark(i, 6); }
  for (const [cx, cy] of [[3, 3], [n - 4, 3], [3, n - 4]]) for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) mark(cx + dx, cy + dy);
  const al = I.alignmentPositions(ver);
  al.forEach((a, i) => al.forEach((b, j) => {
    if ((i === 0 && j === 0) || (i === 0 && j === al.length - 1) || (i === al.length - 1 && j === 0)) return;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) mark(a + dx, b + dy);
  }));
  for (let i = 0; i < 9; i++) { mark(8, i); mark(i, 8); }
  for (let i = 0; i < 8; i++) { mark(n - 1 - i, 8); mark(8, n - 1 - i); }
  if (ver >= 7) for (let i = 0; i < 18; i++) { mark(n - 11 + i % 3, Math.floor(i / 3)); mark(Math.floor(i / 3), n - 11 + i % 3); }
  const maskFn = [(x, y) => (x + y) % 2 === 0, (x, y) => y % 2 === 0, x => x % 3 === 0, (x, y) => (x + y) % 3 === 0,
    (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0, (x, y) => x * y % 2 + x * y % 3 === 0,
    (x, y) => (x * y % 2 + x * y % 3) % 2 === 0, (x, y) => ((x + y) % 2 + x * y % 3) % 2 === 0][mask];
  const bits = [];
  for (let right = n - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let v = 0; v < n; v++) for (let j = 0; j < 2; j++) {
      const x = right - j, y = ((right + 1) & 2) === 0 ? n - 1 - v : v;
      if (!fn[y * n + x]) bits.push(at(x, y) ^ (maskFn(x, y) ? 1 : 0));
    }
  }
  const raw = Math.floor(I.rawDataModules(ver) / 8);
  assert.equal(bits.length >= raw * 8, true);
  const cw = [];
  for (let i = 0; i < raw; i++) { let b = 0; for (let k = 0; k < 8; k++) b = b << 1 | bits[i * 8 + k]; cw.push(b); }
  const o = I.ECL[ecl].o, nb = I.NUM_BLOCKS[o][ver], ecc = I.ECC_PER_BLOCK[o][ver];
  const nShort = nb - raw % nb, shortLen = Math.floor(raw / nb);
  const blocks = Array.from({ length: nb }, (_, j) => ({ d: [], e: [], dl: shortLen - ecc + (j < nShort ? 0 : 1) }));
  let k = 0;
  for (let i = 0; i < shortLen - ecc + 1; i++) for (const b of blocks) if (i < b.dl) b.d.push(cw[k++]);
  for (let i = 0; i < ecc; i++) for (const b of blocks) b.e.push(cw[k++]);
  const data = [];
  for (const b of blocks) { assert.deepEqual(I.rsRemainder(b.d, I.rsDivisor(ecc)), b.e, 'RS block'); data.push(...b.d); }
  const db = data.flatMap(b => [7, 6, 5, 4, 3, 2, 1, 0].map(s => b >> s & 1));
  let p = 0; const take = c => { let v = 0; for (let i = 0; i < c; i++) v = v << 1 | db[p++]; return v; };
  assert.equal(take(4), 4, 'byte mode');
  const len = take(ver <= 9 ? 8 : 16);
  const out = []; for (let i = 0; i < len; i++) out.push(take(8));
  return { ecl, mask, ver, text: new TextDecoder().decode(new Uint8Array(out)) };
}

test('round trip: short, unicode and invite-sized payloads read back exactly', () => {
  const invite = 'https://checkers.kubiklabs.eu/#join=z' + 'AbCdEf-_0123456789'.repeat(40);
  for (const [s, ecl] of [['A', 'L'], ['Hello, checkers! é ✓', 'M'], ['x'.repeat(300), 'M'], [invite, 'L'], ['y'.repeat(2900), 'L']]) {
    const q = QR.encode(s, { ecl });
    const r = read(q);
    assert.equal(r.text, s);
    assert.equal(r.ver, q.version);
    assert.equal(q.size, q.version * 4 + 17);
  }
});

test('every mask reads back', () => {
  for (let m = 0; m < 8; m++) assert.equal(read(QR.encode('mask ' + m, { ecl: 'M', mask: m, minVersion: 7 })).mask, m);
});

test('picks the smallest version and raises EC level when it fits for free', () => {
  const q = QR.encode('x'.repeat(17), { ecl: 'L' });
  assert.equal(q.version, 1); assert.equal(q.ecl, 'L');
  assert.equal(QR.encode('x'.repeat(18), { ecl: 'L' }).version, 2);
  assert.equal(QR.encode('hi', { ecl: 'L' }).ecl, 'H');
  assert.throws(() => QR.encode('x'.repeat(2954), { ecl: 'L' }), /too long/);
});

test('regression vectors (matrices verified with OpenCV QRCodeDetector)', () => {
  const h = s => { const q = QR.encode(s, { ecl: 'L' }); return q.version + ':' + q.mask + ':' + createHash('sha256').update(q.modules).digest('hex').slice(0, 16); };
  assert.equal(h('https://checkers.kubiklabs.eu/#join=zTEST'), REG[0]);
  assert.equal(h('Checkers P2P'), REG[1]);
});
const REG = ['3:2:c3994b3bab03924c', '1:2:5211a23fd9d9a9d0'];

test('SVG output has a quiet zone and one path', () => {
  const q = QR.encode('hi'), svg = QR.toSVG(q, { label: 'Invite' });
  assert.match(svg, new RegExp('viewBox="0 0 ' + (q.size + 8) + ' ' + (q.size + 8) + '"'));
  assert.equal((svg.match(/<path/g) || []).length, 1);
  assert.match(svg, /aria-label="Invite"/);
});

test('index.html loads the vendored encoder with a relative path (works from file://)', () => {
  assert.match(html, /<script src="vendor\/qr\.js"><\/script>/);
});
