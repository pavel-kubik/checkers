/*! qr-scan.js - minimal QR code decoder for camera frames (all versions, byte/alphanumeric/numeric)
 * Written for the Checkers P2P project. MIT licence, see the repository README.
 * Needs qr.js (the QR global) for its version tables. Pipeline: grey scale ->
 * block binarizer (as in ZXing's HybridBinarizer) -> 1:1:3:1:1 finder search ->
 * perspective grid sampling (alignment pattern when present) -> format/version
 * info -> unmask -> Reed-Solomon error correction -> segments.
 * No dependencies; works from file:// and in Node (tests load it with new Function).
 */
var QRScan = (function (QR) {
  'use strict';
  var T = QR._, ECLS = ['L', 'M', 'Q', 'H'];

  // ---- GF(256) with 0x11D ----
  var EXP = new Uint8Array(512), LOG = new Uint8Array(256);
  (function () {
    var x = 1;
    for (var i = 0; i < 255; i++) { EXP[i] = x; LOG[x] = i; x <<= 1; if (x & 0x100) x ^= 0x11D; }
    for (i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
  })();
  function mul(a, b) { return a && b ? EXP[LOG[a] + LOG[b]] : 0; }
  function div(a, b) { return a ? EXP[(LOG[a] + 255 - LOG[b]) % 255] : 0; }
  function pow(a, n) { return n === 0 ? 1 : a ? EXP[(LOG[a] * n) % 255] : 0; }
  function syndromes(cw, nsym) {
    var S = [], any = false;
    for (var j = 0; j < nsym; j++) {
      var s = 0, a = EXP[j];
      for (var i = 0; i < cw.length; i++) s = mul(s, a) ^ cw[i];
      S.push(s); if (s) any = true;
    }
    return any ? S : null;
  }
  // Corrects cw (data then ecc, generator roots a^0..a^(nsym-1)) in place.
  // Returns the number of corrected codewords, or -1 when it cannot be corrected.
  function rsCorrect(cw, nsym) {
    var S = syndromes(cw, nsym), n = cw.length, i, j;
    if (!S) return 0;
    var C = [1], B = [1], L = 0, m = 1, b = 1;
    for (var r = 0; r < nsym; r++) {
      var d = S[r];
      for (i = 1; i <= L; i++) d ^= mul(C[i] || 0, S[r - i]);
      if (d === 0) { m++; continue; }
      var coef = div(d, b), prev = C.slice();
      for (i = 0; i < B.length; i++) { while (C.length <= i + m) C.push(0); C[i + m] ^= mul(coef, B[i]); }
      if (2 * L <= r) { L = r + 1 - L; B = prev; b = d; m = 1; } else m++;
    }
    if (2 * L > nsym) return -1;
    var pos = [];
    for (var k = 0; k < n; k++) {
      var xi = EXP[(255 - (n - 1 - k) % 255) % 255], v = 0;
      for (i = C.length - 1; i >= 0; i--) v = mul(v, xi) ^ C[i];
      if (v === 0) pos.push(k);
    }
    if (pos.length !== L) return -1;
    var Om = [];
    for (i = 0; i < nsym; i++) Om.push(0);
    for (i = 0; i < C.length; i++) for (j = 0; i + j < nsym; j++) Om[i + j] ^= mul(C[i], S[j]);
    for (var p = 0; p < pos.length; p++) {
      var e = (n - 1 - pos[p]) % 255, X = EXP[e], xinv = EXP[(255 - e) % 255], num = 0, den = 0;
      for (i = nsym - 1; i >= 0; i--) num = mul(num, xinv) ^ Om[i];
      for (i = 1; i < C.length; i += 2) den ^= mul(C[i], pow(xinv, i - 1));
      if (!den) return -1;
      cw[pos[p]] ^= mul(X, div(num, den));
    }
    return syndromes(cw, nsym) ? -1 : L;
  }

  // ---- bit matrix -> text ----
  function functionMask(ver) {
    var size = ver * 4 + 17, fn = new Uint8Array(size * size), i, j, dx, dy;
    function set(x, y) { if (x >= 0 && y >= 0 && x < size && y < size) fn[y * size + x] = 1; }
    for (i = 0; i < size; i++) { set(6, i); set(i, 6); }
    [[3, 3], [size - 4, 3], [3, size - 4]].forEach(function (c) {
      for (dy = -4; dy <= 4; dy++) for (dx = -4; dx <= 4; dx++) set(c[0] + dx, c[1] + dy);
    });
    var al = T.alignmentPositions(ver), n = al.length;
    for (i = 0; i < n; i++) for (j = 0; j < n; j++) {
      if ((i === 0 && j === 0) || (i === 0 && j === n - 1) || (i === n - 1 && j === 0)) continue;
      for (dy = -2; dy <= 2; dy++) for (dx = -2; dx <= 2; dx++) set(al[i] + dx, al[j] + dy);
    }
    for (i = 0; i < 9; i++) { set(8, i); set(i, 8); }
    for (i = 0; i < 8; i++) { set(size - 1 - i, 8); set(8, size - 1 - i); }
    if (ver >= 7) for (i = 0; i < 18; i++) { set(size - 11 + i % 3, Math.floor(i / 3)); set(Math.floor(i / 3), size - 11 + i % 3); }
    return fn;
  }
  function hamming(a, b) { var x = a ^ b, c = 0; while (x) { c += x & 1; x >>>= 1; } return c; }
  function maskBit(mask, x, y) {
    switch (mask) {
      case 0: return (x + y) % 2 === 0;
      case 1: return y % 2 === 0;
      case 2: return x % 3 === 0;
      case 3: return (x + y) % 3 === 0;
      case 4: return (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0;
      case 5: return x * y % 2 + x * y % 3 === 0;
      case 6: return (x * y % 2 + x * y % 3) % 2 === 0;
      default: return ((x + y) % 2 + x * y % 3) % 2 === 0;
    }
  }
  function readFormat(get, size) {
    var a = 0, b = 0, i;
    for (i = 0; i <= 5; i++) a |= get(8, i) << i;
    a |= get(8, 7) << 6; a |= get(8, 8) << 7; a |= get(7, 8) << 8;
    for (i = 9; i < 15; i++) a |= get(14 - i, 8) << i;
    for (i = 0; i < 8; i++) b |= get(size - 1 - i, 8) << i;
    for (i = 8; i < 15; i++) b |= get(8, size - 15 + i) << i;
    var best = null, bd = 4;
    for (var e = 0; e < 4; e++) for (var mk = 0; mk < 8; mk++) {
      var f = T.formatBits(ECLS[e], mk), d = Math.min(hamming(f, a), hamming(f, b));
      if (d < bd) { bd = d; best = { ecl: ECLS[e], mask: mk }; }
    }
    return best;
  }
  function readVersion(get, size) {
    var est = (size - 17) / 4;
    if (est < 7) return est;
    var a = 0, b = 0;
    for (var i = 0; i < 18; i++) {
      a |= get(size - 11 + i % 3, Math.floor(i / 3)) << i;
      b |= get(Math.floor(i / 3), size - 11 + i % 3) << i;
    }
    var best = est, bd = 4; // unreadable version info: trust the grid size, RS decides
    for (var v = 7; v <= 40; v++) {
      var d = Math.min(hamming(T.versionBits(v), a), hamming(T.versionBits(v), b));
      if (d < bd) { bd = d; best = v; }
    }
    return best;
  }
  function utf8Decode(bytes) {
    if (typeof TextDecoder !== 'undefined') return new TextDecoder().decode(new Uint8Array(bytes));
    var s = ''; for (var i = 0; i < bytes.length; i++) s += '%' + ('0' + bytes[i].toString(16)).slice(-2);
    return decodeURIComponent(s);
  }
  var ALNUM = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:';
  function parseSegments(data, ver) {
    var pos = 0, out = [];
    function take(n) {
      var v = 0;
      for (var i = 0; i < n; i++, pos++) {
        if (pos >= data.length * 8) throw new Error('QR: truncated');
        v = (v << 1) | ((data[pos >>> 3] >>> (7 - (pos & 7))) & 1);
      }
      return v;
    }
    var g = ver < 10 ? 0 : ver < 27 ? 1 : 2;
    while (pos + 4 <= data.length * 8) {
      var mode = take(4), n, i;
      if (mode === 0) break;
      if (mode === 4) { n = take([8, 16, 16][g]); for (i = 0; i < n; i++) out.push(take(8)); }
      else if (mode === 2) {
        n = take([9, 11, 13][g]);
        for (i = 0; i + 1 < n; i += 2) { var p = take(11); out.push(ALNUM.charCodeAt(Math.floor(p / 45)), ALNUM.charCodeAt(p % 45)); }
        if (n % 2) out.push(ALNUM.charCodeAt(take(6)));
      } else if (mode === 1) {
        n = take([10, 12, 14][g]);
        for (; n >= 3; n -= 3) { var t = ('00' + take(10)).slice(-3); for (i = 0; i < 3; i++) out.push(t.charCodeAt(i)); }
        if (n === 2) { t = ('0' + take(7)).slice(-2); out.push(t.charCodeAt(0), t.charCodeAt(1)); }
        else if (n === 1) out.push(48 + take(4));
      } else if (mode === 7) take(8);
      else throw new Error('QR: unsupported mode ' + mode);
    }
    return utf8Decode(out);
  }
  // modules: Uint8Array size*size (1 = dark), row-major. Returns the text or throws.
  function decodeMatrix(modules, size) {
    function get(x, y) { return modules[y * size + x] ? 1 : 0; }
    var fmt = readFormat(get, size);
    if (!fmt) throw new Error('QR: no format info');
    var ver = readVersion(get, size);
    if (!ver || ver * 4 + 17 !== size) throw new Error('QR: bad version');
    var fn = functionMask(ver), raw = Math.floor(T.rawDataModules(ver) / 8), cw = [], cur = 0, nb = 0;
    for (var right = size - 1; right >= 1 && cw.length < raw; right -= 2) {
      if (right === 6) right = 5;
      for (var v = 0; v < size; v++) for (var j = 0; j < 2; j++) {
        var x = right - j, up = ((right + 1) & 2) === 0, y = up ? size - 1 - v : v;
        if (fn[y * size + x]) continue;
        cur = (cur << 1) | (get(x, y) ^ (maskBit(fmt.mask, x, y) ? 1 : 0));
        if (++nb === 8) { if (cw.length < raw) cw.push(cur); cur = 0; nb = 0; }
      }
    }
    var e = T.ECL[fmt.ecl], blocksN = T.NUM_BLOCKS[e.o][ver], eccLen = T.ECC_PER_BLOCK[e.o][ver];
    var nShort = blocksN - raw % blocksN, shortLen = Math.floor(raw / blocksN), blocks = [], k = 0, i;
    for (i = 0; i < blocksN; i++) blocks.push([]);
    for (i = 0; i <= shortLen; i++) for (j = 0; j < blocksN; j++) {
      if (i === shortLen - eccLen && j < nShort) continue;
      if (k < cw.length) blocks[j].push(cw[k++]);
    }
    var data = [];
    for (j = 0; j < blocksN; j++) {
      var bl = blocks[j];
      if (rsCorrect(bl, eccLen) < 0) throw new Error('QR: too many errors');
      for (i = 0; i < bl.length - eccLen; i++) data.push(bl[i]);
    }
    return parseSegments(data, ver);
  }

  // ---- image -> bit matrix ----
  function toGray(img) {
    var w = img.width, h = img.height, d = img.data, g = new Uint8Array(w * h);
    if (d.length === w * h) { g.set(d); return g; }
    for (var i = 0, p = 0; i < w * h; i++, p += 4) g[i] = (d[p] * 77 + d[p + 1] * 150 + d[p + 2] * 29) >> 8;
    return g;
  }
  // Block binarizer after ZXing's HybridBinarizer: 8x8 block thresholds, smoothed over 5x5 blocks.
  function binarize(g, w, h) {
    var B = 8, sw = Math.ceil(w / B), sh = Math.ceil(h / B), th = new Float32Array(sw * sh), bin = new Uint8Array(w * h), bx, by, x, y;
    for (by = 0; by < sh; by++) for (bx = 0; bx < sw; bx++) {
      var sum = 0, cnt = 0, mn = 255, mx = 0;
      for (y = by * B; y < Math.min(h, by * B + B); y++) for (x = bx * B; x < Math.min(w, bx * B + B); x++) {
        var v = g[y * w + x]; sum += v; cnt++; if (v < mn) mn = v; if (v > mx) mx = v;
      }
      var avg = sum / cnt;
      if (mx - mn <= 24) {
        avg = mn / 2;
        if (by > 0 && bx > 0) {
          var nbv = (th[(by - 1) * sw + bx] + 2 * th[by * sw + bx - 1] + th[(by - 1) * sw + bx - 1]) / 4;
          if (mn < nbv) avg = nbv;
        }
      }
      th[by * sw + bx] = avg;
    }
    for (by = 0; by < sh; by++) for (bx = 0; bx < sw; bx++) {
      var cx = Math.min(Math.max(bx, 2), Math.max(sw - 3, 0)), cy = Math.min(Math.max(by, 2), Math.max(sh - 3, 0)), s = 0, c = 0;
      for (var yy = cy - 2; yy <= cy + 2; yy++) for (var xx = cx - 2; xx <= cx + 2; xx++)
        if (xx >= 0 && yy >= 0 && xx < sw && yy < sh) { s += th[yy * sw + xx]; c++; }
      var t = s / c;
      for (y = by * B; y < Math.min(h, by * B + B); y++) for (x = bx * B; x < Math.min(w, bx * B + B); x++)
        bin[y * w + x] = g[y * w + x] <= t ? 1 : 0;
    }
    return bin;
  }
  function ratioOk(c) {
    var tot = c[0] + c[1] + c[2] + c[3] + c[4];
    if (tot < 7) return 0;
    var m = tot / 7, v = m / 1.5;
    return Math.abs(m - c[0]) < v && Math.abs(m - c[1]) < v && Math.abs(3 * m - c[2]) < 3 * v &&
      Math.abs(m - c[3]) < v && Math.abs(m - c[4]) < v ? m : 0;
  }
  // Counts the 1:1:3:1:1 runs through (x, y) along the unit direction (dx, dy).
  // Returns {m: module size along that direction, t: offset of the centre} or null.
  function crossCheck(bin, w, h, x, y, dx, dy, maxRun) {
    x = Math.floor(x) + 0.5; y = Math.floor(y) + 0.5;
    function at(k) {
      var xx = Math.floor(x + dx * k), yy = Math.floor(y + dy * k);
      return xx >= 0 && yy >= 0 && xx < w && yy < h ? bin[yy * w + xx] : -1;
    }
    var c = [0, 0, 0, 0, 0], k = 0;
    if (at(0) !== 1) return null;
    while (at(-k) === 1 && c[2] <= 3 * maxRun) { c[2]++; k++; }
    while (at(-k) === 0 && c[1] <= maxRun) { c[1]++; k++; }
    while (at(-k) === 1 && c[0] <= maxRun) { c[0]++; k++; }
    var back = c[2]; k = 1;
    while (at(k) === 1 && c[2] <= 3 * maxRun) { c[2]++; k++; }
    while (at(k) === 0 && c[3] <= maxRun) { c[3]++; k++; }
    while (at(k) === 1 && c[4] <= maxRun) { c[4]++; k++; }
    var m = ratioOk(c);
    return m ? { m: m, t: (c[2] - 2 * back + 1) / 2 } : null;
  }
  function findFinders(bin, w, h) {
    var found = [], step = Math.max(1, Math.floor(h / 400));
    for (var y = 0; y < h; y += step) {
      var runs = [], x = 0;
      while (x < w) {
        var v = bin[y * w + x], st = x;
        while (x < w && bin[y * w + x] === v) x++;
        runs.push([v, st, x - st]);
      }
      for (var i = 0; i + 4 < runs.length; i++) {
        if (runs[i][0] !== 1) continue;
        var c = [runs[i][2], runs[i + 1][2], runs[i + 2][2], runs[i + 3][2], runs[i + 4][2]], m = ratioOk(c);
        if (m) check(runs[i + 2][1] + runs[i + 2][2] / 2, y + 0.5, m);
      }
    }
    function check(cx, cy, m) {
      var vert = crossCheck(bin, w, h, cx, cy, 0, 1, 4 * m);
      if (!vert) return;
      var ny = Math.floor(cy) + 0.5 + vert.t, hor = crossCheck(bin, w, h, cx, ny, 1, 0, 4 * m);
      if (!hor) return;
      var nx = Math.floor(cx) + 0.5 + hor.t, ms = (vert.m + hor.m + m) / 3;
      if (Math.abs(vert.m - hor.m) > ms * 0.6) return;
      for (var i = 0; i < found.length; i++) {
        var f = found[i];
        if (Math.abs(f.x - nx) <= ms * 2 && Math.abs(f.y - ny) <= ms * 2 && Math.abs(f.m - ms) < ms) {
          f.x = (f.x * f.n + nx) / (f.n + 1); f.y = (f.y * f.n + ny) / (f.n + 1); f.m = (f.m * f.n + ms) / (f.n + 1); f.n++;
          return;
        }
      }
      found.push({ x: nx, y: ny, m: ms, n: 1 });
    }
    return found;
  }
  function dist(a, b) { return Math.hypot(a.x - b.x, a.y - b.y); }
  // Ranks triples of finder candidates by how close they are to a right isosceles triangle.
  function triples(found) {
    var f = found.slice().sort(function (a, b) { return b.n - a.n; }), out = [];
    // a real finder is hit on several rows; single-row hits are mostly noise
    var strong = f.filter(function (x) { return x.n >= 3; });
    f = (strong.length >= 3 ? strong : f).slice(0, 12);
    for (var i = 0; i < f.length; i++) for (var j = i + 1; j < f.length; j++) for (var k = j + 1; k < f.length; k++) {
      var p = [f[i], f[j], f[k]], d = [dist(p[1], p[2]), dist(p[0], p[2]), dist(p[0], p[1])];
      var tl = d.indexOf(Math.max(d[0], d[1], d[2])), a = p[(tl + 1) % 3], b = p[(tl + 2) % 3], c = p[tl];
      var ab = [dist(c, a), dist(c, b)], hyp = d[tl];
      var ms = (a.m + b.m + c.m) / 3;
      if (Math.min(ab[0], ab[1]) < ms * 12) continue;
      var score = Math.abs(ab[0] - ab[1]) / hyp + Math.abs(hyp - Math.hypot(ab[0], ab[1])) / hyp +
        (Math.max(a.m, b.m, c.m) - Math.min(a.m, b.m, c.m)) / ms;
      if (score > 0.8) continue;
      var cross = (a.x - c.x) * (b.y - c.y) - (a.y - c.y) * (b.x - c.x);
      out.push({ tl: c, tr: cross > 0 ? a : b, bl: cross > 0 ? b : a, m: ms, score: score });
    }
    return out.sort(function (x, y) { return x.score - y.score; }).slice(0, 5);
  }
  // Homography mapping 4 source points to 4 destination points (8x8 solve).
  function homography(src, dst) {
    var A = [], i, j, k;
    for (i = 0; i < 4; i++) {
      var x = src[i][0], y = src[i][1], u = dst[i][0], v = dst[i][1];
      A.push([x, y, 1, 0, 0, 0, -u * x, -u * y, u]);
      A.push([0, 0, 0, x, y, 1, -v * x, -v * y, v]);
    }
    for (i = 0; i < 8; i++) {
      var piv = i;
      for (j = i + 1; j < 8; j++) if (Math.abs(A[j][i]) > Math.abs(A[piv][i])) piv = j;
      var tmp = A[i]; A[i] = A[piv]; A[piv] = tmp;
      if (Math.abs(A[i][i]) < 1e-12) return null;
      for (j = 0; j < 8; j++) if (j !== i) {
        var f = A[j][i] / A[i][i];
        for (k = i; k < 9; k++) A[j][k] -= f * A[i][k];
      }
    }
    var hm = [];
    for (i = 0; i < 8; i++) hm.push(A[i][8] / A[i][i]);
    return function (x, y) {
      var z = hm[6] * x + hm[7] * y + 1;
      return [(hm[0] * x + hm[1] * y + hm[2]) / z, (hm[3] * x + hm[4] * y + hm[5]) / z];
    };
  }
  function sampleGrid(bin, w, h, map, dim) {
    var mods = new Uint8Array(dim * dim);
    for (var y = 0; y < dim; y++) for (var x = 0; x < dim; x++) {
      var p = map(x + 0.5, y + 0.5), px = Math.floor(p[0]), py = Math.floor(p[1]);
      if (px < 0 || py < 0 || px >= w || py >= h) return null;
      mods[y * dim + x] = bin[py * w + px];
    }
    return mods;
  }
  // Searches around the affine guess for the alignment pattern (dark centre, light ring, dark ring).
  function findAlignment(bin, w, h, guess, ux, uy, m) {
    var best = null, bs = -1, r = Math.ceil(m * 9); // perspective moves it several modules from the affine guess
    for (var oy = -r; oy <= r; oy++) for (var ox = -r; ox <= r; ox++) {
      var s = 0;
      for (var dy = -2; dy <= 2; dy++) for (var dx = -2; dx <= 2; dx++) {
        var px = Math.round(guess[0] + ox + ux[0] * dx + uy[0] * dy), py = Math.round(guess[1] + oy + ux[1] * dx + uy[1] * dy);
        if (px < 0 || py < 0 || px >= w || py >= h) continue;
        var want = Math.max(Math.abs(dx), Math.abs(dy)) === 1 ? 0 : 1;
        if (bin[py * w + px] === want) s++;
      }
      var d2 = ox * ox + oy * oy;
      if (s > bs || (s === bs && d2 < best.d2)) { bs = s; best = { x: guess[0] + ox, y: guess[1] + oy, d2: d2 }; }
    }
    return bs >= 20 ? best : null;
  }
  function tryDecode(mods, dim) {
    try { return decodeMatrix(mods, dim); } catch (e) { /* try the mirror image */ }
    var t = new Uint8Array(dim * dim);
    for (var y = 0; y < dim; y++) for (var x = 0; x < dim; x++) t[x * dim + y] = mods[y * dim + x];
    try { return decodeMatrix(t, dim); } catch (e) { return null; }
  }
  function decodeAt(bin, w, h, f) {
    var tl = f.tl, tr = f.tr, bl = f.bl, m = f.m;
    // module size measured along the code's own axes (the row scan overestimates it when rotated)
    function at(p, a, b) {
      var d = dist(a, b), r = crossCheck(bin, w, h, p.x, p.y, (b.x - a.x) / d, (b.y - a.y) / d, 6 * m);
      return r ? r.m : 0;
    }
    var mx0 = at(tl, tl, tr), mx1 = at(tr, tl, tr), my0 = at(tl, tl, bl), my1 = at(bl, tl, bl);
    function avg(a, b) { return a && b ? (a + b) / 2 : a || b || m; }
    var est = Math.round((dist(tl, tr) / avg(mx0, mx1) + dist(tl, bl) / avg(my0, my1)) / 2) + 7, dims = [];
    // perspective: modules shrink or grow towards the far side; carry that ratio to the 4th corner
    var rx = mx0 && mx1 ? Math.min(1.6, Math.max(0.6, mx1 / mx0)) : 1, ry = my0 && my1 ? Math.min(1.6, Math.max(0.6, my1 / my0)) : 1;
    [0, -1, 1, -2, 2, -3, 3, -4, 4].forEach(function (o) { var d = est + o; if (d >= 21 && d <= 177 && d % 4 === 1 && dims.indexOf(d) < 0) dims.push(d); });
    for (var i = 0; i < dims.length; i++) {
      var dim = dims[i], s = dim - 7;
      var ux = [(tr.x - tl.x) / s, (tr.y - tl.y) / s], uy = [(bl.x - tl.x) / s, (bl.y - tl.y) / s];
      var corners = [];
      if (dim > 21) {
        var k = (s - 3) / s, g = [
          ((tr.x + (bl.x - tl.x) * k * rx) + (bl.x + (tr.x - tl.x) * k * ry)) / 2,
          ((tr.y + (bl.y - tl.y) * k * rx) + (bl.y + (tr.y - tl.y) * k * ry)) / 2];
        var al = findAlignment(bin, w, h, g, ux, uy, Math.hypot(ux[0], ux[1]));
        if (al) corners.push([[dim - 6.5, dim - 6.5], [al.x, al.y]]);
        corners.push([[dim - 6.5, dim - 6.5], g]);
      } else corners.push([[dim - 3.5, dim - 3.5], [tl.x + s * (ux[0] + uy[0]), tl.y + s * (ux[1] + uy[1])]]);
      for (var c = 0; c < corners.length; c++) {
        var map = homography([[3.5, 3.5], [dim - 3.5, 3.5], [3.5, dim - 3.5], corners[c][0]],
          [[tl.x, tl.y], [tr.x, tr.y], [bl.x, bl.y], corners[c][1]]);
        if (!map) continue;
        var mods = sampleGrid(bin, w, h, map, dim);
        var text = mods && tryDecode(mods, dim);
        if (text !== null && text !== false) return text;
      }
    }
    return null;
  }
  // scan({data, width, height}) with RGBA (ImageData) or one grey byte per pixel. Returns text or null.
  function scan(img) {
    var w = img.width, h = img.height, bin = binarize(toGray(img), w, h);
    var cands = triples(findFinders(bin, w, h));
    for (var i = 0; i < cands.length; i++) {
      var t = decodeAt(bin, w, h, cands[i]);
      if (t !== null) return t;
    }
    return null;
  }

  return { scan: scan, decodeMatrix: decodeMatrix, _: { rsCorrect: rsCorrect, binarize: binarize, findFinders: findFinders } };
})(QR);
if (typeof module !== 'undefined' && module.exports) module.exports = QRScan;
