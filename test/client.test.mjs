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

const router = new Function(block('/*ROUTER*/', '/*END ROUTER*/') + 'return {parseRoute,parentOf,gameRunning,roomCode};')();

test('hash routes map to screens, unknown hashes go home', () => {
  assert.deepEqual(router.parseRoute(''), { screen: 'home', join: null, room: null });
  assert.deepEqual(router.parseRoute('#'), { screen: 'home', join: null, room: null });
  for (const s of ['home', 'setup-ai', 'setup-online', 'game']) assert.deepEqual(router.parseRoute('#' + s), { screen: s, join: null, room: null });
  assert.deepEqual(router.parseRoute('#tabs'), { screen: 'home', join: null, room: null });
});

test('#join= links open the online setup with the code', () => {
  assert.deepEqual(router.parseRoute('#join=zAbC-_9'), { screen: 'setup-online', join: 'zAbC-_9', room: null });
  assert.deepEqual(router.parseRoute('#join='), { screen: 'setup-online', join: '', room: null });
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

const ui = new Function(block('/*I18N*/', '/*END I18N*/') + block('/*GAMEUI*/', '/*END GAMEUI*/') + 'return {barSides,resultText,menuState,rematchState,slideFrames,slideMs};')();

test('your own side sits in the bottom bar', () => {
  assert.deepEqual(ui.barSides(1), { top: -1, bottom: 1 });
  assert.deepEqual(ui.barSides(-1), { top: 1, bottom: -1 });
});

test('game-over text is written from your point of view', () => {
  const names = { 1: 'Red', [-1]: 'White' };
  assert.deepEqual(ui.resultText({ winner: 1, reason: 'no moves left' }, 1, names), { title: 'You win!', sub: 'No moves left' });
  assert.deepEqual(ui.resultText({ winner: 1, reason: 'White resigned' }, -1, names), { title: 'You lose', sub: 'White resigned' });
  assert.deepEqual(ui.resultText({ winner: 0, reason: '40 moves without progress' }, 1, names), { title: 'Draw', sub: '40 moves without progress' });
  assert.equal(ui.resultText({ winner: -1, reason: 'no moves left' }, null, names).title, 'White wins');
  assert.equal(ui.resultText({ winner: 1, reason: 'x' }, null, { 1: 'Ann', [-1]: 'Bob' }).title, 'Ann wins');
});

test('game menu: undo offline only, resign only while playing', () => {
  const local = ui.menuState({ mode: 'local', over: false, live: false, undo: 2, aiBusy: false });
  assert.deepEqual([local.undo.show, local.undo.on, local.resign.on, local.newGame.show], [true, true, true, true]);
  assert.equal(ui.menuState({ mode: 'ai', over: false, undo: 2, aiBusy: true }).undo.on, false);
  assert.equal(ui.menuState({ mode: 'ai', over: false, undo: 0 }).undo.on, false);
  assert.equal(ui.menuState({ mode: 'ai', over: true, undo: 3 }).resign.on, false);
  const online = ui.menuState({ mode: 'online', over: false, live: true, undo: 0 });
  assert.deepEqual([online.undo.show, online.newGame.show, online.resign.on, online.home.on], [false, false, true, true]);
  assert.equal(ui.menuState({ mode: 'online', over: false, live: false }).resign.on, false);
});

test('rematch needs a live opponent and a finished signature online', () => {
  assert.deepEqual(ui.rematchState({ mode: 'ai' }), { label: 'Rematch', on: true });
  assert.deepEqual(ui.rematchState({ mode: 'online', live: false }), { label: 'Opponent left', on: false });
  assert.equal(ui.rematchState({ mode: 'online', live: true, signing: true }).on, false);
  assert.deepEqual(ui.rematchState({ mode: 'online', live: true, signing: false }), { label: 'Rematch - swap colours', on: true });
});

test('slide keyframes run from the start square through each jump to the destination', () => {
  const f = ui.slideFrames([{ x: 0, y: 0 }, { x: 50, y: 50 }, { x: 100, y: 0 }]);
  assert.deepEqual(f, [
    { transform: 'translate(-100px,0px)', offset: 0 },
    { transform: 'translate(-50px,50px)', offset: 0.5 },
    { transform: 'translate(0px,0px)', offset: 1 },
  ]);
  assert.equal(ui.slideMs(1), 140);
  assert.ok(ui.slideMs(2) > ui.slideMs(1));
  assert.ok(ui.slideMs(20) <= 480);
});

test('room links: #r=CODE in any case, bad codes give an empty room', () => {
  assert.deepEqual(router.parseRoute('#r=ABCDE'), { screen: 'setup-online', join: null, room: 'ABCDE' });
  assert.deepEqual(router.parseRoute('#r=abcde'), { screen: 'setup-online', join: null, room: 'ABCDE' });
  assert.deepEqual(router.parseRoute('#R=xyzab'), { screen: 'setup-online', join: null, room: 'XYZAB' });
  assert.deepEqual(router.parseRoute('#r=ABCDI'), { screen: 'setup-online', join: null, room: '' });
  assert.deepEqual(router.parseRoute('#r='), { screen: 'setup-online', join: null, room: '' });
  assert.equal(router.roomCode('ab1de'), null);
});

test('client and server agree on room codes', async () => {
  const M = await import('../shared/match.js');
  assert.ok(html.includes(`const ROOM_ALPHABET='${M.ROOM_ALPHABET}'`));
  for (let i = 0; i < 100; i++) { const c = M.newRoomCode(); assert.equal(router.roomCode(c.toLowerCase()), M.roomCode(c)); }
});
