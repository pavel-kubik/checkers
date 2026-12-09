// Signed moves and server replay (T5.1): shared/replay.js, POST /api/replay and the inline copy in index.html.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ALG, sign } from '../shared/crypto.js';
import * as E from '../shared/engine.js';
import * as P from '../shared/replay.js';
import * as S from '../shared/server.js';

const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const src = readFileSync(new URL('../shared/replay.js', import.meta.url), 'utf8');
const between = (s, a, b) => s.slice(s.indexOf(a), s.indexOf(b));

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
// Plays a game with the computer on both sides (first `plies` moves, or to the end) and signs every move.
async function play({ env, variant = 'english', plies = Infinity, gid = 'g' + Math.random().toString(36).slice(2) }) {
  const a = await device(), b = await device();
  const ca = await reg(env, a, 'Alice'), cb = await reg(env, b, 'Bob');
  const v = E.variantOf(variant);
  const H = P.gameHeader(gid, ca.body, cb.body, variant);
  const hid = await P.headerId(H);
  let board = E.initBoard(v), turn = v.first;
  const moves = [];
  for (let n = 0; n < plies && moves.length < 600; n++) {
    if (!E.genMoves(board, turn, v).length) break;
    const r = P.replay(moves.map((m) => m.path), v);
    if (r.over) break;
    const m = E.aiPick(board, turn, 1, v);
    moves.push({ path: m.path, sig: await sign((turn === 1 ? a : b).priv, P.moveObj(hid, n, m.path)) });
    board = E.applyMove(board, m, v); turn = -turn;
  }
  return { a, b, ca, cb, H, hid, moves, v, turn };
}

test('inline SIGNED block in index.html is byte-identical to shared/replay.js', () => {
  const a = between(html, '/*SIGNED*/', '/*END SIGNED*/'), b = between(src, '/*SIGNED*/', '/*END SIGNED*/');
  assert.ok(b.length > 300);
  assert.equal(a, b);
});

test('game header: red/white seats, English leaves the variant out', () => {
  const r = { id: 'r', seq: 3, name: 'x' }, w = { id: 'w', seq: 0 };
  assert.deepEqual(P.gameHeader('g1', r, w, 'english'), { v: 1, op: 'game', gid: 'g1', red: { id: 'r', seq: 3 }, white: { id: 'w', seq: 0 } });
  assert.equal(P.gameHeader('g1', r, w, 'russian').variant, 'russian');
  assert.deepEqual(P.moveObj('h', 4, [1, 2]), { op: 'move', game: 'h', n: 4, path: [1, 2] });
  assert.deepEqual(P.resignObj('h', 4, 'red'), { op: 'resign', game: 'h', n: 4, side: 'red' });
});

test('replay follows the engine: illegal moves and moves after the end are rejected', () => {
  const v = E.ENGLISH, b = E.initBoard(v);
  const m = E.genMoves(b, 1, v)[0];
  assert.deepEqual(P.replay([m.path], v), { ok: true, turn: -1, over: null });
  assert.deepEqual(P.replay([m.path, m.path], v), { ok: false, at: 1 });
  assert.deepEqual(P.replay([[0, 1]], v), { ok: false, at: 0 });
});

test('a finished game counts for both players from one submission (the loser never signs a result)', async () => {
  const env = await makeEnv();
  let g;
  for (let i = 0; i < 6; i++) { g = await play({ env }); if (P.replay(g.moves.map((m) => m.path), g.v).over?.winner) break; }
  const over = P.replay(g.moves.map((m) => m.path), g.v).over;
  assert.ok(over, 'game finished');
  const winnerIsRed = over.winner === 1;
  // the winner submits
  const [mine, theirs] = winnerIsRed || over.winner === 0 ? [g.ca, g.cb] : [g.cb, g.ca];
  const c = await S.replayResult(env, { cert: mine, opp: theirs, game: g.H, moves: g.moves });
  const want = over.winner === 0 ? { w: 0, l: 0, d: 1 } : { w: 1, l: 0, d: 0 };
  assert.deepEqual(c.body.stats, want);
  assert.equal(c.body.seq, 1);
  assert.equal(c.body.last, g.H.gid);
  const opp = await S.getProfile(env, theirs.body.id);
  assert.deepEqual(opp.body.stats, over.winner === 0 ? { w: 0, l: 0, d: 1 } : { w: 0, l: 1, d: 0 });
  assert.equal(opp.body.seq, 1);
  // neither side can count it again
  await assert.rejects(S.replayResult(env, { cert: c, opp: theirs, game: g.H, moves: g.moves }), /another version/);
  await assert.rejects(S.replayResult(env, { cert: theirs, opp: mine, game: g.H, moves: g.moves }), /stale/);
});

test('a signed resignation ends the game; later moves are ignored', async () => {
  const env = await makeEnv();
  const g = await play({ env, plies: 7, variant: 'russian' });
  assert.equal(g.moves.length, 7);
  // white resigns after 5 moves (a move was still in flight)
  const resign = { n: 5, side: 'white', sig: await sign(g.b.priv, P.resignObj(g.hid, 5, 'white')) };
  const c = await S.replayResult(env, { cert: g.ca, opp: g.cb, game: g.H, moves: g.moves, resign });
  assert.deepEqual(c.body.stats, { w: 1, l: 0, d: 0 });
  assert.deepEqual((await S.getProfile(env, g.cb.body.id)).body.stats, { w: 0, l: 1, d: 0 });
});

test('the resigner can report their own loss', async () => {
  const env = await makeEnv(false);
  const g = await play({ env, plies: 4 });
  const resign = { n: 4, side: 'white', sig: await sign(g.b.priv, P.resignObj(g.hid, 4, 'white')) };
  const c = await S.replayResult(env, { cert: g.cb, opp: g.ca, game: g.H, moves: g.moves, resign });
  assert.deepEqual(c.body.stats, { w: 0, l: 1, d: 0 });
});

test('rejects unfinished games, forged moves and forged resignations', async () => {
  const env = await makeEnv();
  const g = await play({ env, plies: 6 });
  const req = (o) => ({ cert: g.ca, opp: g.cb, game: g.H, moves: g.moves, ...o });
  await assert.rejects(S.replayResult(env, req()), /not finished/);
  // a move signed by the wrong player
  const forged = g.moves.slice(); forged[1] = { path: g.moves[1].path, sig: await sign(g.a.priv, P.moveObj(g.hid, 1, g.moves[1].path)) };
  await assert.rejects(S.replayResult(env, req({ moves: forged })), /move 2 signature invalid/);
  // the winner signs the loser's resignation
  const fake = { n: 6, side: 'white', sig: await sign(g.a.priv, P.resignObj(g.hid, 6, 'white')) };
  await assert.rejects(S.replayResult(env, req({ resign: fake })), /resignation signature invalid/);
  // signatures from another game (other header) do not verify
  const H2 = { ...g.H, gid: 'other' };
  await assert.rejects(S.replayResult(env, req({ game: H2 })), /move 1 signature invalid/);
  // a legal-looking but illegal move, correctly signed
  const bad = g.moves.slice(0, 2).concat({ path: [0, 9], sig: await sign(g.a.priv, P.moveObj(g.hid, 2, [0, 9])) });
  await assert.rejects(S.replayResult(env, req({ moves: bad })), /illegal move 3/);
  await assert.rejects(S.replayResult(env, req({ game: { ...g.H, extra: 1 } })), /bad game/);
  await assert.rejects(S.replayResult(env, req({ game: { ...g.H, variant: 'chess' } })), /bad variant/);
  await assert.rejects(S.replayResult(env, req({ opp: g.ca })), /yourself|does not match/);
  // nothing was counted
  assert.equal((await S.getProfile(env, g.ca.body.id)).body.seq, 0);
});

test('a game already counted through /api/result is not counted again for the opponent', async () => {
  const env = await makeEnv();
  const g = await play({ env, plies: 3 });
  const resign = { n: 3, side: 'red', sig: await sign(g.a.priv, P.resignObj(g.hid, 3, 'red')) };
  // Bob (white, winner) already counted this game through the two-signature path
  const R = { v: 1, gid: g.H.gid, red: { id: g.ca.body.id, seq: 0 }, white: { id: g.cb.body.id, seq: 0 }, winner: 'white', plies: 3, moves: 'x' };
  const sigs = { red: await sign(g.a.priv, R), white: await sign(g.b.priv, R) };
  const nb = await S.result(env, { cert: g.cb, opp: g.ca, result: R, sigs });
  assert.equal(nb.body.seq, 1);
  // Alice reports her loss by replay: she is counted, Bob's stored profile stays as it was
  const c = await S.replayResult(env, { cert: g.ca, opp: g.cb, game: g.H, moves: g.moves, resign });
  assert.deepEqual(c.body.stats, { w: 0, l: 1, d: 0 });
  const bob = await S.getProfile(env, g.cb.body.id);
  assert.equal(bob.body.seq, 1);
  assert.deepEqual(bob.body.stats, { w: 1, l: 0, d: 0 });
});

test('POST /api/replay through the router, with a larger body limit', async () => {
  const env = await makeEnv();
  const g = await play({ env, plies: 2 });
  const resign = { n: 2, side: 'red', sig: await sign(g.a.priv, P.resignObj(g.hid, 2, 'red')) };
  const body = JSON.stringify({ cert: g.cb, opp: g.ca, game: g.H, moves: g.moves, resign });
  const r = await S.handle(new Request('http://x/api/replay', { method: 'POST', body }), env);
  assert.equal(r.status, 200);
  assert.deepEqual((await r.json()).body.stats, { w: 1, l: 0, d: 0 });
  const big = await S.handle(new Request('http://x/api/replay', { method: 'POST', body: 'x'.repeat(200000) }), env);
  assert.equal(big.status, 413);
  const res = await S.handle(new Request('http://x/api/result', { method: 'POST', body: 'x'.repeat(20000) }), env);
  assert.equal(res.status, 413);
});
