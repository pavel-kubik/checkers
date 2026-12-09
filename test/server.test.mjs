import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ALG, sign, sha, verify, importPub } from '../shared/crypto.js';
import * as S from '../shared/server.js';

async function makeEnv(withKV = true) {
  const { privateKey } = await crypto.subtle.generateKey(ALG, true, ['sign', 'verify']);
  const mem = new Map();
  const env = { PROFILE_SIGNING_JWK: JSON.stringify(await crypto.subtle.exportKey('jwk', privateKey)), PROFILE_KID: 'k1' };
  if (withKV) env.PROFILES = { get: async (k, t) => (mem.has(k) ? (t === 'json' ? JSON.parse(mem.get(k)) : mem.get(k)) : null), put: async (k, v) => mem.set(k, v) };
  return env;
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
async function game(red, white, winner, gid = 'g' + Math.random().toString(36).slice(2)) {
  return { v: 1, gid, red: { id: red.body.id, seq: red.body.seq }, white: { id: white.body.id, seq: white.body.seq }, winner, plies: 30, moves: await sha('22-17 9-13') };
}

test('register issues a verifiable zero-stat cert', async () => {
  const env = await makeEnv(); const a = await device();
  const c = await reg(env, a, 'Pavel');
  const k = await S.getKey(env);
  assert.ok(await verify(await importPub(k.pub), c.body, c.sig));
  assert.deepEqual(c.body.stats, { w: 0, l: 0, d: 0 });
  assert.equal(c.body.seq, 0);
});

test('register rejects a forged proof', async () => {
  const env = await makeEnv(); const a = await device(), b = await device();
  const ts = Date.now();
  await assert.rejects(S.register(env, { name: 'X', pub: a.pub, ts, proof: await sign(b.priv, { op: 'register', name: 'X', pub: a.pub, ts }) }), /bad proof/);
});

test('a mutually signed result updates both profiles once', async () => {
  const env = await makeEnv(); const a = await device(), b = await device();
  const ca = await reg(env, a, 'Alice'), cb = await reg(env, b, 'Bob');
  const R = await game(ca, cb, 'red');
  const sigs = { red: await sign(a.priv, R), white: await sign(b.priv, R) };
  const na = await S.result(env, { cert: ca, opp: cb, result: R, sigs });
  const nb = await S.result(env, { cert: cb, opp: ca, result: R, sigs });
  assert.deepEqual(na.body.stats, { w: 1, l: 0, d: 0 });
  assert.deepEqual(nb.body.stats, { w: 0, l: 1, d: 0 });
  assert.equal(na.body.seq, 1);
  // replay with the new cert: seq no longer matches
  await assert.rejects(S.result(env, { cert: na, opp: cb, result: R, sigs }), /another version/);
  // replay with the old cert: KV knows a newer version exists
  await assert.rejects(S.result(env, { cert: ca, opp: cb, result: R, sigs }), /stale/);
});

test('without KV an old cert can only re-derive the same step', async () => {
  const env = await makeEnv(false); const a = await device(), b = await device();
  const ca = await reg(env, a, 'Alice'), cb = await reg(env, b, 'Bob');
  const R = await game(ca, cb, 'red');
  const sigs = { red: await sign(a.priv, R), white: await sign(b.priv, R) };
  const n1 = await S.result(env, { cert: ca, opp: cb, result: R, sigs });
  const n2 = await S.result(env, { cert: ca, opp: cb, result: R, sigs });
  assert.deepEqual(n1.body.stats, n2.body.stats);
  assert.equal(n2.body.seq, 1);
});

test('result needs the opponent signature', async () => {
  const env = await makeEnv(); const a = await device(), b = await device();
  const ca = await reg(env, a, 'Alice'), cb = await reg(env, b, 'Bob');
  const R = await game(ca, cb, 'red');
  await assert.rejects(S.result(env, { cert: ca, opp: cb, result: R, sigs: { red: await sign(a.priv, R), white: await sign(a.priv, R) } }), /opponent signature/);
});

test('tampered cert and self-play are rejected', async () => {
  const env = await makeEnv(); const a = await device(), b = await device();
  const ca = await reg(env, a, 'Alice'), cb = await reg(env, b, 'Bob');
  const forged = { body: { ...ca.body, stats: { w: 99, l: 0, d: 0 } }, sig: ca.sig };
  const R = await game(ca, cb, 'red');
  await assert.rejects(S.result(env, { cert: forged, opp: cb, result: R, sigs: {} }), /signature invalid/);
  const R2 = await game(ca, ca, 'red');
  await assert.rejects(S.result(env, { cert: ca, opp: ca, result: R2, sigs: { red: await sign(a.priv, R2), white: await sign(a.priv, R2) } }), /yourself/);
});

test('rename keeps stats and bumps seq', async () => {
  const env = await makeEnv(); const a = await device();
  const ca = await reg(env, a, 'Alice');
  const c2 = await S.rename(env, { cert: ca, name: 'Alicia', proof: await sign(a.priv, { op: 'rename', id: ca.body.id, seq: 0, name: 'Alicia' }) });
  assert.equal(c2.body.name, 'Alicia'); assert.equal(c2.body.seq, 1);
});

test('HTTP router returns JSON errors', async () => {
  const env = await makeEnv();
  const r = await S.handle(new Request('http://x/api/result', { method: 'POST', body: '{' }), env);
  assert.equal(r.status, 400);
  assert.equal((await r.json()).error, 'bad json');
  const k = await S.handle(new Request('http://x/api/key'), env);
  assert.equal((await k.json()).kid, 'k1');
});

test('result variant: English leaves it out, other ids must be known variants', async () => {
  const env = await makeEnv(); const a = await device(), b = await device();
  const ca = await reg(env, a, 'Alice'), cb = await reg(env, b, 'Bob');
  for (const variant of ['english', 'nope', '', 7, '__proto__']) {
    const R = { ...(await game(ca, cb, 'red')), variant };
    const sigs = { red: await sign(a.priv, R), white: await sign(b.priv, R) };
    await assert.rejects(S.result(env, { cert: ca, opp: cb, result: R, sigs }), /bad variant/, String(variant));
  }
});

test('result variant: a pool checkers result is accepted', async () => {
  const env = await makeEnv(); const a = await device(), b = await device();
  const ca = await reg(env, a, 'Alice'), cb = await reg(env, b, 'Bob');
  const R = { ...(await game(ca, cb, 'red')), variant: 'pool' };
  const sigs = { red: await sign(a.priv, R), white: await sign(b.priv, R) };
  const n = await S.result(env, { cert: ca, opp: cb, result: R, sigs });
  assert.deepEqual(n.body.stats, { w: 1, l: 0, d: 0 });
});

test('result variant: an Italian draughts result is accepted', async () => {
  const env = await makeEnv(); const a = await device(), b = await device();
  const ca = await reg(env, a, 'Alice'), cb = await reg(env, b, 'Bob');
  const R = { ...(await game(ca, cb, 'red')), variant: 'italian' };
  const sigs = { red: await sign(a.priv, R), white: await sign(b.priv, R) };
  const n = await S.result(env, { cert: ca, opp: cb, result: R, sigs });
  assert.deepEqual(n.body.stats, { w: 1, l: 0, d: 0 });
});

test('result variant: a Spanish draughts result is accepted', async () => {
  const env = await makeEnv(); const a = await device(), b = await device();
  const ca = await reg(env, a, 'Alice'), cb = await reg(env, b, 'Bob');
  const R = { ...(await game(ca, cb, 'red')), variant: 'spanish' };
  const sigs = { red: await sign(a.priv, R), white: await sign(b.priv, R) };
  const n = await S.result(env, { cert: ca, opp: cb, result: R, sigs });
  assert.deepEqual(n.body.stats, { w: 1, l: 0, d: 0 });
});

test('result variant: a Czech draughts result is accepted', async () => {
  const env = await makeEnv(); const a = await device(), b = await device();
  const ca = await reg(env, a, 'Alice'), cb = await reg(env, b, 'Bob');
  const R = { ...(await game(ca, cb, 'red')), variant: 'czech' };
  const sigs = { red: await sign(a.priv, R), white: await sign(b.priv, R) };
  const n = await S.result(env, { cert: ca, opp: cb, result: R, sigs });
  assert.deepEqual(n.body.stats, { w: 1, l: 0, d: 0 });
});

test('result variant: a Turkish draughts result is accepted', async () => {
  const env = await makeEnv(); const a = await device(), b = await device();
  const ca = await reg(env, a, 'Alice'), cb = await reg(env, b, 'Bob');
  const R = { ...(await game(ca, cb, 'red')), variant: 'turkish' };
  const sigs = { red: await sign(a.priv, R), white: await sign(b.priv, R) };
  const n = await S.result(env, { cert: ca, opp: cb, result: R, sigs });
  assert.deepEqual(n.body.stats, { w: 1, l: 0, d: 0 });
});

test('result variant: a Filipino dama result is accepted', async () => {
  const env = await makeEnv(); const a = await device(), b = await device();
  const ca = await reg(env, a, 'Alice'), cb = await reg(env, b, 'Bob');
  const R = { ...(await game(ca, cb, 'red')), variant: 'filipino' };
  const sigs = { red: await sign(a.priv, R), white: await sign(b.priv, R) };
  const n = await S.result(env, { cert: ca, opp: cb, result: R, sigs });
  assert.deepEqual(n.body.stats, { w: 1, l: 0, d: 0 });
});
