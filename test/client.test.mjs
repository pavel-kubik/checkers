// Checks the game engine and the inline crypto copy inside public/index.html.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as C from '../shared/crypto.js';

const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const block = (a, b) => html.slice(html.indexOf(a), html.indexOf(b));
const engine = new Function(block('/*ENGINE*/', '/*END*/') + 'return {initBoard,genMoves,applyMove,aiPick,notation};')();
const inline = new Function(
  'const b64u=' + html.match(/const b64u=(.*?);\n/)[1] + ';const unb64u=' + html.match(/const unb64u=(.*?);\n/)[1] + ';' +
  block('/*CRYPTO*/', '/*END CRYPTO*/') + 'return {canon,signObj,verifyObj,sha};')();

test('opening position has 7 moves for red', () => {
  assert.equal(engine.genMoves(engine.initBoard(), 1).length, 7);
});

test('captures are mandatory and multi-jumps chain', () => {
  const b = new Array(64).fill(0);
  b[42] = 1; b[35] = -1; b[21] = -1; b[47] = 1; // 47 could step, but capture is forced
  const ms = engine.genMoves(b, 1);
  assert.deepEqual(ms, [{ path: [42, 28, 14], caps: [35, 21] }]);
});

test('a man that reaches the back row is crowned and stops', () => {
  const b = new Array(64).fill(0);
  b[17] = 1; b[10] = -1; b[12] = -1;
  const [m] = engine.genMoves(b, 1);
  assert.deepEqual(m.path, [17, 3]);
  assert.equal(engine.applyMove(b, m)[3], 2);
});

test('AI self-play finishes', () => {
  let b = engine.initBoard(), side = 1, n = 0;
  while (n < 400 && engine.genMoves(b, side).length) { b = engine.applyMove(b, engine.aiPick(b, side, 2)); side = -side; n++; }
  assert.ok(n > 10);
});

test('inline client crypto matches shared/crypto.js', async () => {
  const o = { z: 1, a: { y: [1, 'x', null], b: true }, m: undefined };
  assert.equal(inline.canon(o), C.canon(o));
  assert.equal(await inline.sha('22-17 9-13'), await C.sha('22-17 9-13'));
  const pair = await crypto.subtle.generateKey(C.ALG, false, ['sign', 'verify']);
  assert.ok(await C.verify(pair.publicKey, o, await inline.signObj(pair.privateKey, o)));
  assert.ok(await inline.verifyObj(pair.publicKey, o, await C.sign(pair.privateKey, o)));
});

const router = new Function(block('/*ROUTER*/', '/*END ROUTER*/') + 'return {parseRoute,parentOf,gameRunning};')();

test('hash routes map to screens, unknown hashes go home', () => {
  assert.deepEqual(router.parseRoute(''), { screen: 'home', join: null });
  assert.deepEqual(router.parseRoute('#'), { screen: 'home', join: null });
  for (const s of ['home', 'setup-ai', 'setup-online', 'game']) assert.deepEqual(router.parseRoute('#' + s), { screen: s, join: null });
  assert.deepEqual(router.parseRoute('#tabs'), { screen: 'home', join: null });
});

test('#join= links open the online setup with the code', () => {
  assert.deepEqual(router.parseRoute('#join=zAbC-_9'), { screen: 'setup-online', join: 'zAbC-_9' });
  assert.deepEqual(router.parseRoute('#join='), { screen: 'setup-online', join: '' });
});

test('in-page back goes to home from every other screen', () => {
  assert.equal(router.parentOf('home'), null);
  for (const s of ['setup-ai', 'setup-online', 'game']) assert.equal(router.parentOf(s), 'home');
});

test('leaving asks for confirmation only while a game is running', () => {
  const r = (o) => router.gameRunning({ started: true, over: false, plies: 0, mode: 'local', live: false, ...o });
  assert.equal(r({}), false, 'no move made yet');
  assert.equal(r({ plies: 3 }), true);
  assert.equal(r({ plies: 3, mode: 'ai' }), true);
  assert.equal(r({ plies: 3, over: true }), false, 'finished game');
  assert.equal(r({ plies: 3, started: false }), false, 'no game started');
  assert.equal(r({ mode: 'online', live: true }), true, 'live online game even before the first move');
  assert.equal(r({ mode: 'online', live: false, plies: 5 }), false, 'opponent already gone');
  assert.equal(r({ mode: 'online', live: true, over: true }), false);
});
