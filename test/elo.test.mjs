// Elo rating per variant (T5.2): shared/elo.js and the rating carried in signed certs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ALG, sign } from '../shared/crypto.js';
import * as El from '../shared/elo.js';
import * as P from '../shared/replay.js';
import * as S from '../shared/server.js';

function memKV() {
  const mem = new Map();
  return { mem, get: async (k, t) => (mem.has(k) ? (t === 'json' ? JSON.parse(mem.get(k)) : mem.get(k)) : null), put: async (k, v) => mem.set(k, v) };
}
async function makeEnv(withKV = true) {
  const { privateKey } = await crypto.subtle.generateKey(ALG, true, ['sign', 'verify']);
  const env = { PROFILE_SIGNING_JWK: JSON.stringify(await crypto.subtle.exportKey('jwk', privateKey)), PROFILE_KID: 'k1' };
  if (withKV) env.PROFILES = memKV();
  return env;
}
async function device() {
  const pair = await crypto.subtle.generateKey(ALG, false, ['sign', 'verify']);
  const j = await crypto.subtle.exportKey('jwk', pair.publicKey);
  return { priv: pair.privateKey, pub: { x: j.x, y: j.y } };
}
async function reg(env, name) {
  const dev = await device(), ts = Date.now();
  const cert = await S.register(env, { name, pub: dev.pub, ts, proof: await sign(dev.priv, { op: 'register', name, pub: dev.pub, ts }) });
  return { dev, cert };
}
let gn = 0;
// Two-signature path: both players sign the result and each submits it. Returns both new certs.
async function game(env, red, white, winner, variant) {
  const R = { v: 1, gid: 'g' + (++gn), red: { id: red.cert.body.id, seq: red.cert.body.seq }, white: { id: white.cert.body.id, seq: white.cert.body.seq }, winner, plies: 10, moves: 'x' };
  if (variant) R.variant = variant;
  const sigs = { red: await sign(red.dev.priv, R), white: await sign(white.dev.priv, R) };
  const cr = await S.result(env, { cert: red.cert, opp: white.cert, result: R, sigs });
  const cw = await S.result(env, { cert: white.cert, opp: red.cert, result: R, sigs });
  red.cert = cr; white.cert = cw;
  return R;
}

test('expected score and K=32 deltas', () => {
  assert.equal(El.expected(1200, 1200), 0.5);
  assert.equal(El.eloDelta(1200, 1200, 1), 16);
  assert.equal(El.eloDelta(1200, 1200, 0), -16);
  assert.equal(El.eloDelta(1200, 1200, 0.5), 0);
  assert.equal(El.eloDelta(1400, 1200, 1), 8);
  assert.equal(El.eloDelta(1200, 1400, 1), 24);
  assert.equal(El.eloDelta(1200, 1400, 0.5), 8, 'a draw against a stronger player gains');
  assert.equal(El.eloDelta(1200, 1200, 1, 0.5), 8, 'gains are damped');
  assert.equal(El.eloDelta(1200, 1200, 0, 0.5), -16, 'losses are not');
});

test('ratingOf defaults to 1200 per variant; rated changes only the played variant', () => {
  assert.equal(El.ratingOf({}, 'english'), 1200);
  const b = { rating: { russian: 1250 } };
  assert.equal(El.ratingOf(b, 'russian'), 1250);
  assert.deepEqual(El.rated(b, 'english', 16), { russian: 1250, english: 1216 });
  assert.deepEqual(b.rating, { russian: 1250 }, 'input untouched');
});

test('damping: full gains for 3 games per pair in 24 h, then halved per game', () => {
  assert.deepEqual([1, 2, 3, 4, 5, 6].map(El.damping), [1, 1, 1, 0.5, 0.25, 0.125]);
});

test('pairGame counts per pair and variant, remembers each game, forgets after 24 h', async () => {
  const kv = memKV(), t0 = Date.UTC(2026, 11, 9);
  assert.equal(await El.pairGame(null, 'a', 'b', 'english', 'g1'), 1, 'no KV, no history');
  assert.equal(await El.pairGame(kv, 'a', 'b', 'english', 'g1', t0), 1);
  assert.equal(await El.pairGame(kv, 'b', 'a', 'english', 'g1', t0 + 5000), 1, 'same game, other player: same number');
  assert.equal(await El.pairGame(kv, 'b', 'a', 'english', 'g2', t0 + 6000), 2, 'order of ids does not matter');
  assert.equal(await El.pairGame(kv, 'a', 'b', 'russian', 'g3', t0 + 7000), 1, 'each variant counts apart');
  assert.equal(await El.pairGame(kv, 'a', 'c', 'english', 'g4', t0 + 7000), 1, 'each pair counts apart');
  assert.equal(await El.pairGame(kv, 'a', 'b', 'english', 'g5', t0 + 8000), 3);
  assert.equal(await El.pairGame(kv, 'a', 'b', 'english', 'g6', t0 + 9000), 4);
  assert.equal(await El.pairGame(kv, 'a', 'b', 'english', 'g7', t0 + 25 * 3600e3), 1, 'older than 24 h no longer counts');
});

test('new profiles carry no rating; a win moves both players by 16 in that variant only', async () => {
  const env = await makeEnv();
  const a = await reg(env, 'Alice'), b = await reg(env, 'Bob');
  assert.equal(a.cert.body.rating, undefined);
  await game(env, a, b, 'red');
  assert.deepEqual(a.cert.body.rating, { english: 1216 });
  assert.deepEqual(b.cert.body.rating, { english: 1184 });
  await game(env, b, a, 'draw', 'russian');
  assert.deepEqual(a.cert.body.rating, { english: 1216, russian: 1200 });
  assert.deepEqual(b.cert.body.rating, { english: 1184, russian: 1200 });
  await game(env, a, b, 'white', 'russian');
  assert.deepEqual(a.cert.body.rating, { english: 1216, russian: 1184 });
  assert.deepEqual(b.cert.body.rating, { english: 1184, russian: 1216 });
  // rename keeps the rating
  const name = 'Alice B', proof = await sign(a.dev.priv, { op: 'rename', id: a.cert.body.id, seq: a.cert.body.seq, name, country: undefined });
  const rn = await S.rename(env, { cert: a.cert, name, proof });
  assert.deepEqual(rn.body.rating, a.cert.body.rating);
});

test('both players compute from pre-game ratings, whoever submits first', async () => {
  const env = await makeEnv();
  const a = await reg(env, 'Alice'), b = await reg(env, 'Bob'), c = await reg(env, 'Cleo');
  await game(env, a, c, 'red'); // Alice 1216
  await game(env, a, b, 'white'); // Bob (1200) beats Alice (1216)
  assert.equal(b.cert.body.rating.english, 1217, 'upset win gains 17');
  assert.equal(a.cert.body.rating.english, 1216 - 17, 'zero-sum when undamped');
});

test('a farming pair: the 4th and later wins in 24 h gain less, losses stay full', async () => {
  const env = await makeEnv();
  const a = await reg(env, 'Alice'), b = await reg(env, 'Bob');
  const gains = [];
  for (let i = 0; i < 6; i++) {
    const before = a.cert.body.rating?.english ?? 1200, lb = b.cert.body.rating?.english ?? 1200;
    await game(env, a, b, 'red');
    gains.push([a.cert.body.rating.english - before, b.cert.body.rating.english - lb]);
  }
  for (let i = 0; i < 3; i++) assert.ok(gains[i][0] >= 13, `game ${i + 1} full gain ${gains[i][0]}`);
  assert.ok(gains[3][0] <= 6 && gains[3][0] >= 1, `game 4 halved: ${gains[3][0]}`);
  assert.ok(gains[5][0] <= 2, `game 6 small: ${gains[5][0]}`);
  for (const [, loss] of gains) assert.ok(loss <= -1, 'loser always pays in full');
  assert.ok(Math.abs(gains[3][1]) > 2 * gains[3][0] - 1, 'loss larger than damped gain');
  // a different variant is a fresh pair count
  await game(env, a, b, 'red', 'russian');
  assert.equal(a.cert.body.rating.russian, 1216);
});

test('without KV every game counts fully (no damping)', async () => {
  const env = await makeEnv(false);
  const a = await reg(env, 'Alice'), b = await reg(env, 'Bob');
  for (let i = 0; i < 5; i++) await game(env, a, b, 'draw');
  assert.equal(a.cert.body.rating.english, 1200);
  await game(env, a, b, 'red');
  assert.equal(a.cert.body.rating.english, 1216);
});

test('result with an opponent cert at another version than the result is rejected', async () => {
  const env = await makeEnv();
  const a = await reg(env, 'Alice'), b = await reg(env, 'Bob'), c = await reg(env, 'Cleo');
  const oldB = b.cert;
  await game(env, b, c, 'red'); // Bob moves to seq 1 (rating 1216)
  const R = { v: 1, gid: 'gx', red: { id: a.cert.body.id, seq: 0 }, white: { id: b.cert.body.id, seq: 1 }, winner: 'red', plies: 1, moves: 'x' };
  const sigs = { red: await sign(a.dev.priv, R), white: await sign(b.dev.priv, R) };
  await assert.rejects(S.result(env, { cert: a.cert, opp: oldB, result: R, sigs }), /another version/);
  const ok = await S.result(env, { cert: a.cert, opp: b.cert, result: R, sigs });
  assert.equal(ok.body.rating.english, 1200 + 17, 'beat a 1216 player');
});

test('replay updates both ratings once, in the game variant', async () => {
  const env = await makeEnv();
  const a = await reg(env, 'Alice'), b = await reg(env, 'Bob');
  const H = P.gameHeader('gr1', a.cert.body, b.cert.body, 'turkish');
  const hid = await P.headerId(H);
  const resign = { n: 0, side: 'white', sig: await sign(b.dev.priv, P.resignObj(hid, 0, 'white')) };
  const c = await S.replayResult(env, { cert: a.cert, opp: b.cert, game: H, moves: [], resign });
  assert.deepEqual(c.body.rating, { turkish: 1216 });
  const bb = await S.getProfile(env, b.cert.body.id);
  assert.deepEqual(bb.body.rating, { turkish: 1184 });
  assert.equal(bb.body.seq, 1);
  // the loser's own late submission of the same game is refused (already counted)
  await assert.rejects(S.replayResult(env, { cert: b.cert, opp: a.cert, game: H, moves: [], resign }), /stale|another version/);
});
