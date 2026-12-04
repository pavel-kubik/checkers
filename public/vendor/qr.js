/*! qr.js - minimal QR code encoder (byte mode, versions 1-40, EC levels L/M/Q/H)
 * Written for the Checkers P2P project. MIT licence, see the repository README.
 * Algorithm follows ISO/IEC 18004 (Reed-Solomon over GF(256) with 0x11D,
 * BCH format/version info, 8 data masks with the standard penalty rules).
 * No dependencies; works from file:// and in Node (tests load it with new Function).
 */
var QR = (function () {
  'use strict';
  var ECL = { L: { o: 0, f: 1 }, M: { o: 1, f: 0 }, Q: { o: 2, f: 3 }, H: { o: 3, f: 2 } };
  // Error-correction codewords per block and number of blocks, index [ecl][version].
  var ECC_PER_BLOCK = [
    [-1, 7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28, 28, 28, 30, 30, 26, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
    [-1, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28],
    [-1, 13, 22, 18, 26, 18, 24, 18, 22, 20, 24, 28, 26, 24, 20, 30, 24, 28, 28, 26, 30, 28, 30, 30, 30, 30, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
    [-1, 17, 28, 22, 16, 22, 28, 26, 26, 24, 28, 24, 28, 22, 24, 24, 30, 28, 28, 26, 28, 30, 24, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30]
  ];
  var NUM_BLOCKS = [
    [-1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8, 8, 9, 9, 10, 12, 12, 12, 13, 14, 15, 16, 17, 18, 19, 19, 20, 21, 22, 24, 25],
    [-1, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23, 25, 26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49],
    [-1, 1, 1, 2, 2, 4, 4, 6, 6, 8, 8, 8, 10, 12, 16, 12, 17, 16, 18, 21, 20, 23, 23, 25, 27, 29, 34, 34, 35, 38, 40, 43, 45, 48, 51, 53, 56, 59, 62, 65, 68],
    [-1, 1, 1, 2, 4, 4, 4, 5, 6, 8, 8, 11, 11, 16, 16, 18, 16, 19, 21, 25, 25, 25, 34, 30, 32, 35, 37, 40, 42, 45, 48, 51, 54, 57, 60, 63, 66, 70, 74, 77, 81]
  ];

  function bit(x, i) { return ((x >>> i) & 1) !== 0; }

  // ---- Reed-Solomon over GF(256), primitive polynomial 0x11D ----
  function gfMul(x, y) {
    var z = 0;
    for (var i = 7; i >= 0; i--) {
      z = (z << 1) ^ ((z >>> 7) * 0x11D);
      z ^= ((y >>> i) & 1) * x;
    }
    return z & 0xFF;
  }
  function rsDivisor(degree) {
    var r = [];
    for (var i = 0; i < degree - 1; i++) r.push(0);
    r.push(1);
    var root = 1;
    for (i = 0; i < degree; i++) {
      for (var j = 0; j < r.length; j++) {
        r[j] = gfMul(r[j], root);
        if (j + 1 < r.length) r[j] ^= r[j + 1];
      }
      root = gfMul(root, 0x02);
    }
    return r;
  }
  function rsRemainder(data, divisor) {
    var r = divisor.map(function () { return 0; });
    data.forEach(function (b) {
      var f = b ^ r.shift();
      r.push(0);
      for (var i = 0; i < divisor.length; i++) r[i] ^= gfMul(divisor[i], f);
    });
    return r;
  }

  // ---- capacity ----
  function rawDataModules(ver) {
    var n = (16 * ver + 128) * ver + 64;
    if (ver >= 2) {
      var a = Math.floor(ver / 7) + 2;
      n -= (25 * a - 10) * a - 55;
      if (ver >= 7) n -= 36;
    }
    return n;
  }
  function dataCodewords(ver, e) {
    return Math.floor(rawDataModules(ver) / 8) - ECC_PER_BLOCK[e.o][ver] * NUM_BLOCKS[e.o][ver];
  }
  function countBits(ver) { return ver <= 9 ? 8 : 16; } // byte mode
  function byteCapacity(ver, ecl) {
    var e = ECL[ecl];
    return Math.floor((dataCodewords(ver, e) * 8 - 4 - countBits(ver)) / 8);
  }
  function alignmentPositions(ver) {
    if (ver === 1) return [];
    var n = Math.floor(ver / 7) + 2, size = ver * 4 + 17;
    var step = ver === 32 ? 26 : Math.ceil((ver * 4 + 4) / (n * 2 - 2)) * 2;
    var r = [6];
    for (var pos = size - 7; r.length < n; pos -= step) r.splice(1, 0, pos);
    return r;
  }
  function formatBits(ecl, mask) {
    var d = (ECL[ecl].f << 3) | mask, rem = d;
    for (var i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
    return ((d << 10) | rem) ^ 0x5412;
  }
  function versionBits(ver) {
    var rem = ver;
    for (var i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1F25);
    return (ver << 12) | rem;
  }

  // ---- data codewords with EC, interleaved ----
  function codewords(bytes, ver, e) {
    var bits = [];
    function put(v, n) { for (var i = n - 1; i >= 0; i--) bits.push((v >>> i) & 1); }
    put(4, 4);
    put(bytes.length, countBits(ver));
    for (var i = 0; i < bytes.length; i++) put(bytes[i], 8);
    var cap = dataCodewords(ver, e) * 8;
    put(0, Math.min(4, cap - bits.length));
    put(0, (8 - bits.length % 8) % 8);
    for (var pad = 0xEC; bits.length < cap; pad ^= 0xEC ^ 0x11) put(pad, 8);
    var data = [];
    for (i = 0; i < bits.length; i += 8) {
      var b = 0;
      for (var j = 0; j < 8; j++) b = (b << 1) | bits[i + j];
      data.push(b);
    }
    var nb = NUM_BLOCKS[e.o][ver], eccLen = ECC_PER_BLOCK[e.o][ver];
    var raw = Math.floor(rawDataModules(ver) / 8);
    var nShort = nb - raw % nb, shortLen = Math.floor(raw / nb);
    var div = rsDivisor(eccLen), blocks = [], k = 0;
    for (i = 0; i < nb; i++) {
      var dat = data.slice(k, k + shortLen - eccLen + (i < nShort ? 0 : 1));
      k += dat.length;
      var ecc = rsRemainder(dat, div);
      if (i < nShort) dat.push(0);
      blocks.push(dat.concat(ecc));
    }
    var out = [];
    for (i = 0; i < blocks[0].length; i++)
      for (j = 0; j < nb; j++)
        if (i !== shortLen - eccLen || j >= nShort) out.push(blocks[j][i]);
    return out;
  }

  // ---- matrix ----
  function build(ver, ecl, cw, forceMask) {
    var size = ver * 4 + 17, m = new Uint8Array(size * size), fn = new Uint8Array(size * size);
    function set(x, y, dark) { m[y * size + x] = dark ? 1 : 0; fn[y * size + x] = 1; }
    for (var i = 0; i < size; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
    [[3, 3], [size - 4, 3], [3, size - 4]].forEach(function (c) {
      for (var dy = -4; dy <= 4; dy++) for (var dx = -4; dx <= 4; dx++) {
        var d = Math.max(Math.abs(dx), Math.abs(dy)), x = c[0] + dx, y = c[1] + dy;
        if (x >= 0 && x < size && y >= 0 && y < size) set(x, y, d !== 2 && d !== 4);
      }
    });
    var al = alignmentPositions(ver), n = al.length, dx, dy;
    for (i = 0; i < n; i++) for (var j = 0; j < n; j++) {
      if ((i === 0 && j === 0) || (i === 0 && j === n - 1) || (i === n - 1 && j === 0)) continue;
      for (dy = -2; dy <= 2; dy++) for (dx = -2; dx <= 2; dx++)
        set(al[i] + dx, al[j] + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
    }
    function drawFormat(mask) {
      var b = formatBits(ecl, mask);
      for (var i = 0; i <= 5; i++) set(8, i, bit(b, i));
      set(8, 7, bit(b, 6)); set(8, 8, bit(b, 7)); set(7, 8, bit(b, 8));
      for (i = 9; i < 15; i++) set(14 - i, 8, bit(b, i));
      for (i = 0; i < 8; i++) set(size - 1 - i, 8, bit(b, i));
      for (i = 8; i < 15; i++) set(8, size - 15 + i, bit(b, i));
      set(8, size - 8, true);
    }
    drawFormat(0);
    if (ver >= 7) {
      var vb = versionBits(ver);
      for (i = 0; i < 18; i++) {
        var a = size - 11 + i % 3, c = Math.floor(i / 3);
        set(a, c, bit(vb, i)); set(c, a, bit(vb, i));
      }
    }
    // data, zig-zag from the bottom-right corner in 2-module columns
    var k = 0;
    for (var right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (var v = 0; v < size; v++) for (j = 0; j < 2; j++) {
        var x = right - j, up = ((right + 1) & 2) === 0, y = up ? size - 1 - v : v;
        if (!fn[y * size + x] && k < cw.length * 8) {
          m[y * size + x] = (cw[k >>> 3] >>> (7 - (k & 7))) & 1;
          k++;
        }
      }
    }
    function applyMask(mask) {
      for (var y = 0; y < size; y++) for (var x = 0; x < size; x++) {
        if (fn[y * size + x]) continue;
        var inv;
        switch (mask) {
          case 0: inv = (x + y) % 2 === 0; break;
          case 1: inv = y % 2 === 0; break;
          case 2: inv = x % 3 === 0; break;
          case 3: inv = (x + y) % 3 === 0; break;
          case 4: inv = (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0; break;
          case 5: inv = x * y % 2 + x * y % 3 === 0; break;
          case 6: inv = (x * y % 2 + x * y % 3) % 2 === 0; break;
          default: inv = ((x + y) % 2 + x * y % 3) % 2 === 0;
        }
        if (inv) m[y * size + x] ^= 1;
      }
    }
    var best = forceMask, bestScore = Infinity;
    if (best === undefined) {
      for (var mk = 0; mk < 8; mk++) {
        applyMask(mk); drawFormat(mk);
        var s = penalty(m, size);
        if (s < bestScore) { bestScore = s; best = mk; }
        applyMask(mk); // XOR again undoes it
      }
    }
    applyMask(best); drawFormat(best);
    return { version: ver, ecl: ecl, mask: best, size: size, modules: m };
  }

  // Penalty score (ISO 18004 section 7.8.3): runs, 2x2 blocks, finder-like patterns, balance.
  function penalty(m, size) {
    var score = 0, dark = 0, x, y;
    function lines(get) {
      for (var a = 0; a < size; a++) {
        var run = 1;
        for (var b = 1; b <= size; b++) {
          if (b < size && get(a, b) === get(a, b - 1)) run++;
          else { if (run >= 5) score += run - 2; run = 1; }
        }
        for (b = 0; b + 7 <= size; b++) {
          if (get(a, b) && !get(a, b + 1) && get(a, b + 2) && get(a, b + 3) && get(a, b + 4) && !get(a, b + 5) && get(a, b + 6)) {
            var before = true, after = true;
            for (var q = 1; q <= 4; q++) {
              if (b - q >= 0 && get(a, b - q)) before = false;
              if (b + 6 + q < size && get(a, b + 6 + q)) after = false;
            }
            if (before) score += 40;
            if (after) score += 40;
          }
        }
      }
    }
    lines(function (r, c) { return m[r * size + c]; });
    lines(function (c, r) { return m[r * size + c]; });
    for (y = 0; y < size; y++) for (x = 0; x < size; x++) {
      var v = m[y * size + x];
      dark += v;
      if (x < size - 1 && y < size - 1 && v === m[y * size + x + 1] && v === m[(y + 1) * size + x] && v === m[(y + 1) * size + x + 1]) score += 3;
    }
    var total = size * size;
    score += Math.floor(Math.abs(dark * 20 - total * 10) / total) * 10;
    return score;
  }

  function utf8(s) {
    if (typeof TextEncoder !== 'undefined') return Array.from(new TextEncoder().encode(s));
    return Array.from(unescape(encodeURIComponent(s)), function (c) { return c.charCodeAt(0); });
  }

  // encode(text, {ecl:'L'|'M'|'Q'|'H', minVersion, mask}) -> {version, ecl, mask, size, modules}
  // ecl is the minimum level; it is raised when the data still fits the same version.
  function encode(text, opt) {
    opt = opt || {};
    var bytes = typeof text === 'string' ? utf8(text) : Array.from(text);
    var ecl = opt.ecl || 'L', ver;
    for (ver = opt.minVersion || 1; ver <= 40; ver++) if (bytes.length <= byteCapacity(ver, ecl)) break;
    if (ver > 40) throw new Error('QR: data too long (' + bytes.length + ' bytes)');
    if (opt.boost !== false) ['M', 'Q', 'H'].forEach(function (l) {
      if (ECL[l].o > ECL[ecl].o && bytes.length <= byteCapacity(ver, l)) ecl = l;
    });
    return build(ver, ecl, codewords(bytes, ver, ECL[ecl]), opt.mask);
  }

  // SVG markup with a quiet zone (default 4 modules); one path, crisp at any size.
  function toSVG(q, opt) {
    opt = opt || {};
    var b = opt.margin === undefined ? 4 : opt.margin, n = q.size + b * 2, d = '';
    for (var y = 0; y < q.size; y++) {
      for (var x = 0; x < q.size; x++) {
        if (!q.modules[y * q.size + x]) continue;
        var x0 = x;
        while (x + 1 < q.size && q.modules[y * q.size + x + 1]) x++;
        d += 'M' + (x0 + b) + ' ' + (y + b) + 'h' + (x - x0 + 1) + 'v1h-' + (x - x0 + 1) + 'z';
      }
    }
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + n + ' ' + n + '" shape-rendering="crispEdges"' +
      (opt.label ? ' role="img" aria-label="' + String(opt.label).replace(/[&<>"]/g, '') + '"' : '') + '>' +
      '<rect width="' + n + '" height="' + n + '" fill="' + (opt.light || '#fff') + '"/>' +
      '<path d="' + d + '" fill="' + (opt.dark || '#000') + '"/></svg>';
  }

  return {
    encode: encode, toSVG: toSVG,
    // internals exported for tests
    _: { gfMul: gfMul, rsDivisor: rsDivisor, rsRemainder: rsRemainder, formatBits: formatBits, versionBits: versionBits,
      alignmentPositions: alignmentPositions, byteCapacity: byteCapacity, dataCodewords: function (v, l) { return dataCodewords(v, ECL[l]); },
      rawDataModules: rawDataModules, ECC_PER_BLOCK: ECC_PER_BLOCK, NUM_BLOCKS: NUM_BLOCKS, ECL: ECL, penalty: penalty }
  };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = QR;
