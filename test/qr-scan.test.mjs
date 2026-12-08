// QR decoder in public/vendor/qr-scan.js: Reed-Solomon correction, matrix decoding
// (including a code made by an independent encoder) and full image scans of
// rendered, rotated, damaged and noisy codes, as a camera frame would deliver them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const QR = new Function(readFileSync(new URL('../public/vendor/qr.js', import.meta.url), 'utf8') + ';return QR;')();
const QRScan = new Function('QR', readFileSync(new URL('../public/vendor/qr-scan.js', import.meta.url), 'utf8') + ';return QRScan;')(QR);
const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const headers = readFileSync(new URL('../public/_headers', import.meta.url), 'utf8');

// Deterministic pseudo-random numbers so failures reproduce.
function rng(seed) { return () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x80000000; }; }
const B64U = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const code = (n, r) => 'z' + Array.from({ length: n }, () => B64U[Math.floor(r() * 64)]).join('');

// Renders a QR matrix as a grey image: scale px per module, rotated by angle (radians),
// dark/light levels and optional noise, like a phone screen seen by a camera.
// keystone > 0 makes the far (top) edge smaller, as when the phone is tilted.
function render(q, { scale = 4, angle = 0, quiet = 4, size, dark = 20, light = 235, noise = 0, seed = 1, keystone = 0 } = {}) {
  const n = q.size, W = size || Math.ceil((n + 2 * quiet) * scale * 1.5), img = new Uint8Array(W * W), r = rng(seed);
  const c = Math.cos(angle), s = Math.sin(angle), mid = W / 2, half = n / 2;
  for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) {
    const k = 1 + keystone * (y + 0.5 - mid) / W, dx = (x + 0.5 - mid) / k, dy = (y + 0.5 - mid) / k;
    const mx = Math.floor((c * dx + s * dy) / scale + half), my = Math.floor((-s * dx + c * dy) / scale + half);
    let v = 200; // background around the screen
    if (mx >= -quiet && my >= -quiet && mx < n + quiet && my < n + quiet) v = mx >= 0 && my >= 0 && mx < n && my < n && q.modules[my * n + mx] ? dark : light;
    if (noise) v += (r() - 0.5) * 2 * noise;
    img[y * W + x] = Math.max(0, Math.min(255, Math.round(v)));
  }
  return { data: img, width: W, height: W };
}

test('Reed-Solomon corrects up to half the EC codewords and refuses more', () => {
  const data = [32, 91, 11, 120, 209, 114, 220, 77, 67, 64, 236, 17, 236, 17, 236, 17];
  const block = data.concat(QR._.rsRemainder(data, QR._.rsDivisor(10)));
  assert.equal(QRScan._.rsCorrect(block.slice(), 10), 0);
  const five = block.slice(); [0, 3, 9, 17, 25].forEach(i => { five[i] ^= 0x5a; });
  assert.equal(QRScan._.rsCorrect(five, 10), 5);
  assert.deepEqual(five, block);
  const six = block.slice(); [0, 3, 9, 17, 22, 25].forEach(i => { six[i] ^= 0x33; });
  const r = QRScan._.rsCorrect(six, 10);
  assert.ok(r === -1 || six.some((v, i) => v !== block[i]), 'six errors are never silently fixed to the original');
});

test('decodes matrices from qr.js for every version and EC level', () => {
  const r = rng(7);
  for (let v = 1; v <= 40; v += 3) for (const ecl of ['L', 'M', 'Q', 'H']) {
    const cap = QR._.byteCapacity(v, ecl), text = code(cap - 1, r);
    const q = QR.encode(text, { ecl, minVersion: v, boost: false });
    assert.equal(q.version, v);
    assert.equal(QRScan.decodeMatrix(q.modules, q.size), text, `version ${v}-${ecl}`);
  }
});

test('decodes all 8 masks and UTF-8 text', () => {
  for (let mask = 0; mask < 8; mask++) {
    const q = QR.encode('Dáma ♟ checkers', { mask });
    assert.equal(QRScan.decodeMatrix(q.modules, q.size), 'Dáma ♟ checkers');
  }
});

test('decodes a code made by an independent encoder (OpenCV, version 3)', () => {
  // cv2.QRCodeEncoder output for the text below, quiet zone removed.
  const rows = [
    '11111110010001101111101111111', '10000010110111011000101000001', '10111010011100011011001011101',
    '10111010110110101101001011101', '10111010001010100011101011101', '10000010101000110010101000001',
    '11111110101010101010101111111', '00000000000110001000000000000', '11111011111011100101010101010',
    '11110101010100001011111110001', '11100010010010111110011100000', '00011000111110110011001011010',
    '01000111110011100100000001100', '01011100101100101001111110001', '00000011011001011110100111100',
    '10100101100010101000100110010', '00010011110011100110100001100', '10101001110100101111101110101',
    '10011111011000110100110010100', '10001101100100000011011000010', '11011011110101000101111110111',
    '00000000111001001010100011111', '11111110101000111001101011100', '10000010011110100001100010000',
    '10111010110001010100111110110', '10111010111110100000100001101', '10111010110010011001101111110',
    '10000010110110101000110101010', '11111110100001000110001010100'];
  const m = Uint8Array.from(rows.join(''), ch => +ch);
  assert.equal(QRScan.decodeMatrix(m, 29), 'https://checkers.kubiklabs.eu/#join=zTest-123_abc');
});

test('decodes a matrix with damaged data modules (error correction)', () => {
  const r = rng(3), text = code(300, r), q = QR.encode(text, { ecl: 'M', boost: false });
  const m = q.modules.slice(), n = q.size;
  // flip a 4x4 patch in the middle of the data area
  for (let y = 30; y < 34; y++) for (let x = 30; x < 34; x++) m[y * n + x] ^= 1;
  assert.equal(QRScan.decodeMatrix(m, n), text);
});

test('rejects a matrix that is not a QR code', () => {
  const r = rng(5), m = Uint8Array.from({ length: 33 * 33 }, () => (r() < 0.5 ? 1 : 0));
  assert.throws(() => QRScan.decodeMatrix(m, 33));
});

test('scans answer-sized codes from rendered images', () => {
  const r = rng(11);
  for (const len of [20, 300, 650]) {
    const text = code(len, r), q = QR.encode(text, { ecl: 'L' });
    assert.equal(QRScan.scan(render(q, { scale: 4 })), text, `${len} chars, version ${q.version}`);
  }
});

test('scans rotated, tilted, low-contrast and noisy images', () => {
  const r = rng(13), text = code(450, r), q = QR.encode(text, { ecl: 'L' });
  for (const [angle, opt] of [[Math.PI / 2, {}], [Math.PI, {}], [-Math.PI / 2, {}], [0.35, {}], [-0.6, { noise: 25 }],
    [0.1, { dark: 90, light: 170 }], [0.2, { scale: 3, noise: 15 }], [0.3, { keystone: 0.25 }], [2.2, { keystone: 0.2, noise: 10 }]]) {
    assert.equal(QRScan.scan(render(q, { scale: 4, angle, ...opt })), text, `angle ${angle} ${JSON.stringify(opt)}`);
  }
});

test('scans RGBA image data and returns null when there is no code', () => {
  const q = QR.encode('zHello'), g = render(q, { scale: 5 }), rgba = new Uint8ClampedArray(g.data.length * 4);
  g.data.forEach((v, i) => { rgba[i * 4] = rgba[i * 4 + 1] = rgba[i * 4 + 2] = v; rgba[i * 4 + 3] = 255; });
  assert.equal(QRScan.scan({ data: rgba, width: g.width, height: g.height }), 'zHello');
  const r = rng(9), blank = Uint8Array.from({ length: 200 * 200 }, () => 128 + Math.floor(r() * 60));
  assert.equal(QRScan.scan({ data: blank, width: 200, height: 200 }), null);
});

test('page loads the scanner, shows the answer QR and allows the camera', () => {
  assert.match(html, /<script src="vendor\/qr-scan\.js"><\/script>/);
  assert.ok(html.indexOf('vendor/qr.js') < html.indexOf('vendor/qr-scan.js'), 'qr.js must load first');
  for (const id of ['answerQr', 'scanBtn', 'scanDlg', 'scanVid', 'scanCancel']) assert.match(html, new RegExp(`id="${id}"`));
  assert.match(html, /getUserMedia/);
  assert.match(html, /getTracks\(\)\.forEach\(t=>t\.stop\(\)\)/, 'camera stops when leaving');
  assert.match(headers, /camera=\(self\)/);
  assert.doesNotMatch(html + readFileSync(new URL('../public/vendor/qr-scan.js', import.meta.url), 'utf8'), /—|–/);
});
