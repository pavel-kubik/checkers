// Server signing key rotation (T5.4). Prints the four Worker secrets for `wrangler secret bulk`:
// a new private key with the next key id, and the current key's public part as the previous key,
// so certs signed with it stay valid during the grace period and get re-signed on next use.
//   node scripts/rotate-key.mjs https://checkers.kubiklabs.eu > rotate.json
//   npx wrangler secret bulk rotate.json && rm rotate.json
// The argument is the site (its GET /api/key is read) or a file holding that JSON response.
// See README -> "Rotating the server key".
import { readFile } from 'node:fs/promises';

function nextKid(kid) {
  const m = /^(.*?)(\d+)$/.exec(kid || '');
  return m ? m[1] + (Number(m[2]) + 1) : (kid || 'k') + '2';
}

const src = process.argv[2];
if (!src) {
  process.stderr.write('usage: node scripts/rotate-key.mjs <site url | api-key.json> > rotate.json\n');
  process.exit(2);
}
let cur;
try {
  cur = /^https?:/.test(src)
    ? await (await fetch(new URL('/api/key', src), { cache: 'no-store' })).json()
    : JSON.parse(await readFile(src, 'utf8'));
} catch (e) {
  process.stderr.write(`cannot read the current key from ${src}: ${e.message}\n`);
  process.exit(1);
}
if (!cur || typeof cur.kid !== 'string' || !cur.pub || !cur.pub.x || !cur.pub.y) {
  process.stderr.write('unexpected /api/key response - is the signing key configured?\n');
  process.exit(1);
}
if (cur.prev) {
  process.stderr.write(`a rotation is still in its grace period (previous key ${cur.prev.kid}). ` +
    'Finish it first: npx wrangler secret delete PROFILE_PREV_JWK and PROFILE_PREV_KID\n');
  process.exit(1);
}
const { privateKey } = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
process.stdout.write(JSON.stringify({
  PROFILE_SIGNING_JWK: JSON.stringify(await crypto.subtle.exportKey('jwk', privateKey)),
  PROFILE_KID: nextKid(cur.kid),
  PROFILE_PREV_JWK: JSON.stringify({ kty: 'EC', crv: 'P-256', x: cur.pub.x, y: cur.pub.y }),
  PROFILE_PREV_KID: cur.kid,
}, null, 2) + '\n');
