// Server signing key rotation with a grace period (T5.4).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { ALG, sign, sha, verify, importPub } from '../shared/crypto.js';
const _v = (k, o, s) => verify(k, o, s);
import * as S from '../shared/server.js';

const newJwk = async () => {
  const { privateKey } = await crypto.subtle.generateKey(ALG, true, ['sign', 'verify']);
  return crypto.subtle.exportKey('jwk', privateKey);
};
function kvStore() {
  const mem = new Map();
  return { mem, get: async (k, t) => (mem.has(k) ? (t === 'json' ? JSON.parse(mem.get(k)) : mem.get(k)) : null), put: async (k, v) => mem.set(k, v) };
}
async function device() {
  const pair = await crypto.subtle.generateKey(ALG, false, ['sign', 'verify']);
  const j = await crypto.subtle.exportKey('jwk', pair.publicKey);
  return { priv: pair.privateKey, pub: { x: j.x, y: j.y } };
}
async function reg(env, dev, name) {
  const ts = Date.now();
  return S.register(env, { name, pub: dev.pub, ts, proof: await sign(dev.priv, { op: 'register', name, pub: dev.pub, ts }) });
}
const pubOnly = (j) => JSON.stringify({ kty: 'EC', crv: 'P-256', x: j.x, y: j.y });
// Old setup (k1), then the rotated one: new key k2, old key as previous (public part only).
async function envs(withKV = true) {
  const old = await newJwk(), neu = await newJwk();
  const PROFILES = withKV ? kvStore() : undefined;
  const before = { PROFILE_SIGNING_JWK: JSON.stringify(old), PROFILE_KID: 'k1', PROFILES };
  const during = { PROFILE_SIGNING_JWK: JSON.stringify(neu), PROFILE_KID: 'k2', PROFILE_PREV_JWK: pubOnly(old), PROFILE_PREV_KID: 'k1', PROFILES };
  const after = { PROFILE_SIGNING_JWK: JSON.stringify(neu), PROFILE_KID: 'k2', PROFILES };
  if (!withKV) for (const e of [before, during, after]) delete e.PROFILES;
  return { before, during, after, neu };
}

test('GET /api/key names the previous key during the grace period', async () => {
  const { before, during, after, neu } = await envs();
  assert.equal((await S.getKey(before)).prev, undefined);
  const k = await S.getKey(during);
  assert.equal(k.kid, 'k2');
  assert.deepEqual(k.pub, { x: neu.x, y: neu.y });
  assert.equal(k.prev.kid, 'k1');
  assert.equal((await S.getKey(after)).prev, undefined);
});

test('a previous key id equal to the current one is ignored, a broken previous key is a config error', async () => {
  const j = await newJwk();
  const env = { PROFILE_SIGNING_JWK: JSON.stringify(j), PROFILE_KID: 'k1', PROFILE_PREV_JWK: pubOnly(j), PROFILE_PREV_KID: 'k1' };
  assert.equal((await S.getKey(env)).prev, undefined);
  await assert.rejects(S.getKey({ ...env, PROFILE_PREV_KID: 'k0', PROFILE_PREV_JWK: '{nope' }), /not valid JSON/);
  await assert.rejects(S.getKey({ ...env, PROFILE_PREV_KID: 'k0', PROFILE_PREV_JWK: '{"kty":"EC"}' }), /no public part/);
  // only one of the two set: no previous key
  assert.equal((await S.getKey({ ...env, PROFILE_PREV_KID: 'k0', PROFILE_PREV_JWK: undefined })).prev, undefined);
  // a full private JWK also works as the previous key
  const full = { ...env, PROFILE_SIGNING_JWK: JSON.stringify(await newJwk()), PROFILE_KID: 'k2', PROFILE_PREV_JWK: JSON.stringify(j) };
  assert.equal((await S.getKey(full)).prev.kid, 'k1');
});

for (const withKV of [true, false]) {
  test(`old-key certs still count games and come back signed with the new key (${withKV ? 'KV' : 'no KV'})`, async () => {
    const { before, during } = await envs(withKV);
    const a = await device(), b = await device();
    const ca = await reg(before, a, 'Alice'), cb = await reg(before, b, 'Bob');
    assert.equal(ca.body.kid, 'k1');
    const R = { v: 1, gid: 'g1', red: { id: ca.body.id, seq: 0 }, white: { id: cb.body.id, seq: 0 }, winner: 'red', plies: 30, moves: await sha('x') };
    const sigs = { red: await sign(a.priv, R), white: await sign(b.priv, R) };
    const na = await S.result(during, { cert: ca, opp: cb, result: R, sigs });
    assert.equal(na.body.kid, 'k2');
    assert.deepEqual(na.body.stats, { w: 1, l: 0, d: 0 });
    const k = await S.getKey(during);
    assert.ok(await verify(await importPub(k.pub), na.body, na.sig));
    // the opponent's old-key cert is accepted as well
    const nb = await S.result(during, { cert: cb, opp: ca, result: R, sigs });
    assert.equal(nb.body.kid, 'k2');
  });

  test(`refresh re-signs an old-key cert without changing it (${withKV ? 'KV' : 'no KV'})`, async () => {
    const { before, during } = await envs(withKV);
    const a = await device();
    const c = await reg(before, a, 'Alice');
    const n = await S.refresh(during, { cert: c });
    assert.equal(n.body.kid, 'k2');
    const { kid, iat, ...rest } = n.body, { kid: k0, iat: i0, ...orig } = c.body;
    assert.deepEqual(rest, orig);
    assert.ok(await verify(await importPub((await S.getKey(during)).pub), n.body, n.sig));
    // a current cert comes back as it is
    assert.deepEqual(await S.refresh(during, { cert: n }), n);
    await assert.rejects(S.refresh(during, { cert: null }), /bad cert/);
  });
}

test('without KV a cert of an unknown or forged key is not re-signed', async () => {
  const { before, during, after } = await envs(false);
  const a = await device();
  const c = await reg(before, a, 'Alice');
  await assert.rejects(S.refresh(after, { cert: c }), /unknown key/);
  const forged = { ...c, body: { ...c.body, stats: { w: 99, l: 0, d: 0 } } };
  await assert.rejects(S.refresh(during, { cert: forged }), /signature invalid/);
});

test('with KV a profile keeps its record after the grace period (stored cert is re-signed)', async () => {
  const { before, during, after } = await envs(true);
  const a = await device();
  const c = await reg(before, a, 'Alice');
  // nobody used it during the grace period; previous key now removed
  const n = await S.refresh(after, { cert: c });
  assert.equal(n.body.kid, 'k2');
  assert.equal(n.body.id, c.body.id);
  assert.equal(n.body.seq, c.body.seq);
  // register with the same device key also returns the re-signed record
  const fresh = await device();
  const c2 = await reg(before, fresh, 'Bob');
  const r = await reg(after, fresh, 'Bob');
  assert.equal(r.body.kid, 'k2');
  assert.equal(r.body.id, c2.body.id);
  // a client-side forgery is ignored: the stored cert wins
  const forged = { ...c, body: { ...c.body, stats: { w: 99, l: 0, d: 0 } } };
  assert.deepEqual((await S.refresh(during, { cert: forged })).body.stats, { w: 0, l: 0, d: 0 });
});

test('POST /api/refresh is routed', async () => {
  const { before, during } = await envs(true);
  const c = await reg(before, await device(), 'Alice');
  const r = await S.handle(new Request('https://x/api/refresh', { method: 'POST', body: JSON.stringify({ cert: c }) }), during);
  assert.equal(r.status, 200);
  assert.equal((await r.json()).body.kid, 'k2');
});

test('client verifyCert accepts the previous key and rejects unknown ones', async () => {
  const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  const fn = (name) => html.match(new RegExp(`(?:async )?function ${name}\\(c\\)\\{.*\\}\\n`))[0];
  const { before, during } = await envs(false);
  const c = await reg(before, await device(), 'Alice');
  const k = await S.getKey(during);
  const SV = { on: true, kid: k.kid, pubKey: await importPub(k.pub), prev: { kid: k.prev.kid, pubKey: await importPub(k.prev.pub) } };
  const v = new Function('SV', 'verifyObj', fn('certKey') + fn('verifyCert') + 'return verifyCert;')(SV, _v);
  assert.equal(await v(c), true);
  assert.equal(await v({ ...c, body: { ...c.body, name: 'Eve' } }), false);
  SV.prev = null;
  assert.equal(await v(c), false);
  assert.equal(await v(null), false);
});

test('rotate-key script prints the four secrets with the next key id', () => {
  const dir = mkdtempSync(join(tmpdir(), 'rot-'));
  const f = join(dir, 'key.json');
  writeFileSync(f, JSON.stringify({ kid: 'k1', pub: { x: 'AAA', y: 'BBB' }, kv: true }));
  const out = JSON.parse(execFileSync(process.execPath, ['scripts/rotate-key.mjs', f], { encoding: 'utf8' }));
  assert.equal(out.PROFILE_KID, 'k2');
  assert.equal(out.PROFILE_PREV_KID, 'k1');
  assert.deepEqual(JSON.parse(out.PROFILE_PREV_JWK), { kty: 'EC', crv: 'P-256', x: 'AAA', y: 'BBB' });
  assert.ok(JSON.parse(out.PROFILE_SIGNING_JWK).d, 'new private key');
  writeFileSync(f, JSON.stringify({ kid: 'k2', pub: { x: 'A', y: 'B' }, prev: { kid: 'k1', pub: { x: 'C', y: 'D' } } }));
  const r = spawnSync(process.execPath, ['scripts/rotate-key.mjs', f], { encoding: 'utf8' });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /grace period/);
});
