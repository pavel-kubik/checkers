// Isomorphic crypto helpers (browser, Cloudflare Workers, Node 20+).
// public/index.html carries an inline copy of the same functions so the game
// still runs from file:// - keep both in sync (test/crypto-parity.test.mjs checks it).

const enc = new TextEncoder();
export const ALG = { name: 'ECDSA', namedCurve: 'P-256' };
export const SIG = { name: 'ECDSA', hash: 'SHA-256' };

export function b64uEnc(u8) {
  let s = '';
  for (const x of u8) s += String.fromCharCode(x);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export function b64uDec(s) {
  s = String(s).replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4) s += '=';
  return Uint8Array.from(atob(s), c => c.charCodeAt(0));
}

// Canonical JSON: sorted keys, no whitespace. Both sides sign exactly these bytes.
export function canon(v) {
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return '[' + v.map(canon).join(',') + ']';
  return '{' + Object.keys(v).sort().filter(k => v[k] !== undefined)
    .map(k => JSON.stringify(k) + ':' + canon(v[k])).join(',') + '}';
}

export const importPub = p =>
  crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', x: p.x, y: p.y, ext: true }, ALG, false, ['verify']);
export const importPriv = jwk => crypto.subtle.importKey('jwk', jwk, ALG, false, ['sign']);

export async function sign(key, obj) {
  return b64uEnc(new Uint8Array(await crypto.subtle.sign(SIG, key, enc.encode(canon(obj)))));
}
export async function verify(key, obj, sig) {
  try { return await crypto.subtle.verify(SIG, key, b64uDec(sig), enc.encode(canon(obj))); }
  catch { return false; }
}
export async function sha(str) {
  return b64uEnc(new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(str))));
}
// Player id = first 12 bytes of SHA-256 over the device public key.
export async function playerId(pub) {
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(pub.x + '.' + pub.y)));
  return b64uEnc(h.slice(0, 12));
}
