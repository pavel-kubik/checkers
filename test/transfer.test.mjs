// Profile transfer to a new device (T5.3): server side and the client QR payload helpers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ALG, sign, sha, verify, importPub, b64uEnc, b64uDec } from '../shared/crypto.js';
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
async function reg(env, dev, name, country) {
  const ts = Date.now();
  return S.register(env, { name, country, pub: dev.pub, ts, proof: await sign(dev.priv, { op: 'register', name, country, pub: dev.pub, ts }) });
}
async function request(dev, cert, exp = Math.floor(Date.now() / 1000) + S.TRANSFER_TTL) {
  const req = { op: 'transfer', id: cert.body.id, seq: cert.body.seq, exp };
  return { req, sig: await sign(dev.priv, req) };
}
async function claim(dev, r, ts = Date.now()) {
  const { req, sig } = r;
  return { req, sig, pub: dev.pub, ts, proof: await sign(dev.priv, { op: 'claim', id: req.id, seq: req.seq, pub: dev.pub, ts }) };
}
async function result(env, a, ca, b, cb, winner = 'red') {
  const R = { v: 1, gid: 'g' + Math.random().toString(36).slice(2), red: { id: ca.body.id, seq: ca.body.seq }, white: { id: cb.body.id, seq: cb.body.seq }, winner, plies: 30, moves: await sha('x') };
  const sigs = { red: await sign(a.priv, R), white: await sign(b.priv, R) };
  return { R, sigs };
}

test('transfer issues a cert for the new key with the same id, name, country, stats and ratings', async () => {
  const env = await makeEnv(); const a = await device(), b = await device(), n = await device();
  let ca = await reg(env, a, 'Alice', 'CZ'); const cb = await reg(env, b, 'Bob');
  const g = await result(env, a, ca, b, cb);
  ca = await S.result(env, { cert: ca, opp: cb, result: g.R, sigs: g.sigs });
  const c = await S.transfer(env, await claim(n, await request(a, ca)));
  const k = await S.getKey(env);
  assert.ok(await verify(await importPub(k.pub), c.body, c.sig));
  assert.equal(c.body.id, ca.body.id);
  assert.deepEqual(c.body.pub, n.pub);
  assert.equal(c.body.name, 'Alice'); assert.equal(c.body.country, 'CZ');
  assert.deepEqual(c.body.stats, ca.body.stats);
  assert.deepEqual(c.body.rating, ca.body.rating);
  assert.equal(c.body.seq, ca.body.seq + 1);
  assert.ok(Number.isInteger(c.body.moved));
  assert.deepEqual(await S.getProfile(env, ca.body.id), c); // the stored cert is the new one
});

test('the old key is retired: register, rename and results with it are refused', async () => {
  const env = await makeEnv(); const a = await device(), b = await device(), n = await device();
  const ca = await reg(env, a, 'Alice'), cb = await reg(env, b, 'Bob');
  const cn = await S.transfer(env, await claim(n, await request(a, ca)));
  await assert.rejects(reg(env, a, 'Alice'), /moved to another device/);
  const ts = Date.now();
  await assert.rejects(S.rename(env, { cert: ca, name: 'Al', proof: await sign(a.priv, { op: 'rename', id: ca.body.id, seq: ca.body.seq, name: 'Al' }) }), /stale cert/);
  // The opponent cannot count a game against the old key either.
  const g = await result(env, b, cb, a, ca);
  await assert.rejects(S.result(env, { cert: cb, opp: ca, result: g.R, sigs: g.sigs }), /opponent profile moved/);
  // The new key plays and renames normally.
  const g2 = await result(env, n, cn, b, cb);
  const after = await S.result(env, { cert: cn, opp: cb, result: g2.R, sigs: g2.sigs });
  assert.equal(after.body.stats.w, 1);
  const rn = await S.rename(env, { cert: after, name: 'Alice2', proof: await sign(n.priv, { op: 'rename', id: after.body.id, seq: after.body.seq, name: 'Alice2' }) });
  assert.equal(rn.body.name, 'Alice2'); assert.ok(ts);
});

test('a transfer code works once and not after the profile changed', async () => {
  const env = await makeEnv(); const a = await device(), b = await device(), n = await device(), m = await device();
  let ca = await reg(env, a, 'Alice'); const cb = await reg(env, b, 'Bob');
  const r = await request(a, ca);
  // A game after the code was shown makes it stale.
  const g = await result(env, a, ca, b, cb);
  ca = await S.result(env, { cert: ca, opp: cb, result: g.R, sigs: g.sigs });
  await assert.rejects(S.transfer(env, await claim(n, r)), /already used or the profile changed/);
  const r2 = await request(a, ca);
  await S.transfer(env, await claim(n, r2));
  await assert.rejects(S.transfer(env, await claim(m, r2)), /already used/);
});

test('transfer rejects expired, forged and malformed requests', async () => {
  const env = await makeEnv(); const a = await device(), x = await device(), n = await device();
  const ca = await reg(env, a, 'Alice');
  const now = Math.floor(Date.now() / 1000);
  await assert.rejects(S.transfer(env, await claim(n, await request(a, ca, now - 1))), /expired/);
  await assert.rejects(S.transfer(env, await claim(n, await request(a, ca, now + 3600))), /bad transfer request/);
  await assert.rejects(S.transfer(env, await claim(n, await request(x, ca))), /signature invalid/); // not signed by the old key
  const ok = await request(a, ca);
  const c = await claim(n, ok);
  await assert.rejects(S.transfer(env, { ...c, proof: await sign(x.priv, { op: 'claim', id: ok.req.id, seq: ok.req.seq, pub: n.pub, ts: c.ts }) }), /bad proof/);
  await assert.rejects(S.transfer(env, { ...c, req: { ...ok.req, extra: 1 } }), /bad transfer request/);
  await assert.rejects(S.transfer(env, await claim(a, ok)), /already on this device/);
  await assert.rejects(S.transfer(env, { ...c, ts: Date.now() - 10 * 60 * 1000 }), /timestamp/);
  await assert.rejects(S.transfer(env, await claim(n, await request(a, { body: { id: 'AAAAAAAAAAAAAAAA', seq: 0 } }))), /unknown player/);
});

test('transfer needs KV', async () => {
  const env = await makeEnv(false); const a = await device(), n = await device();
  const ca = await reg(env, a, 'Alice');
  await assert.rejects(S.transfer(env, await claim(n, await request(a, ca))), /not enabled/);
});

test('POST /api/transfer is routed', async () => {
  const env = await makeEnv(); const a = await device(), n = await device();
  const ca = await reg(env, a, 'Alice');
  const body = JSON.stringify(await claim(n, await request(a, ca)));
  const r = await S.handle(new Request('http://x/api/transfer', { method: 'POST', body }), env);
  assert.equal(r.status, 200);
  assert.equal((await r.json()).body.name, 'Alice');
  const again = await S.handle(new Request('http://x/api/transfer', { method: 'POST', body }), env);
  assert.equal(again.status, 409);
});

// Client helpers: the transfer QR link carries {req, sig} as base64url JSON.
const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const block = (a, b) => html.slice(html.indexOf(a), html.indexOf(b));
const X = new Function('b64u', 'unb64u', block('/*XFER*/', '/*END XFER*/') + 'return {xferPack,xferUnpack,xferLink,xferLeft};')(b64uEnc, b64uDec);

test('client transfer payload round-trips and rejects junk', () => {
  const p = { req: { op: 'transfer', id: 'abcDEF_-12345678', seq: 4, exp: 1900000000 }, sig: 'x'.repeat(86) };
  const s = X.xferPack(p);
  assert.match(s, /^[A-Za-z0-9_-]+$/);
  assert.deepEqual(X.xferUnpack(s), p);
  assert.deepEqual(X.xferUnpack('https://checkers.kubiklabs.eu/#xfer=' + s), p);
  for (const bad of ['', 'zz', X.xferPack({ req: { op: 'rename' }, sig: 'a' }), X.xferPack({ req: p.req }), '%%%']) assert.equal(X.xferUnpack(bad), null);
  assert.equal(X.xferLink('https://h/', s), 'https://h/#xfer=' + s);
  assert.equal(X.xferLeft(p.req, 1900000000 - 61), 61);
  assert.equal(X.xferLeft(p.req, 1900000001), 0);
});

test('the transfer QR link fits a QR code comfortably', () => {
  const p = { req: { op: 'transfer', id: 'abcDEF_-12345678', seq: 123456, exp: 1900000000 }, sig: 'x'.repeat(86) };
  assert.ok(X.xferLink('https://checkers.kubiklabs.eu/', X.xferPack(p)).length < 300);
});

test('route parses #xfer= links', () => {
  const R = new Function(block('/*ROUTER*/', '/*END ROUTER*/') + 'return {parseRoute};')();
  assert.deepEqual(R.parseRoute('#xfer=abc'), { screen: 'home', join: null, room: null, xfer: 'abc' });
  assert.equal(R.parseRoute('#home').xfer, undefined);
});
