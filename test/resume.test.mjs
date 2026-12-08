// Reconnect and resume logic (the RESUME block inside public/index.html).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const block = (a, b) => html.slice(html.indexOf(a), html.indexOf(b));
const eng = new Function(block('/*ENGINE*/', '/*END*/') + 'return {initBoard,genMoves,applyMove,notation,aiPick};')();
const R = new Function(block('/*RESUME*/', '/*END RESUME*/') +
  'return {RESUME_TTL,commonPrefix,agreeMoves,replayMoves,resumable,resumeAnswer,resumeAccept,resumeLabel,PEER_CLOSE_MAX,peerCanClose,resignReason};')();
const lob = new Function(block('/*LOBBY*/', '/*END LOBBY*/') + 'return {lobbyView,lobbyLimit};')();
const router = new Function(block('/*ROUTER*/', '/*END ROUTER*/') + 'return {gameRunning};')();

// A deterministic game: the computer plays both sides.
function play(n) {
  let b = eng.initBoard(), side = 1; const paths = [];
  for (let i = 0; i < n && eng.genMoves(b, side).length; i++) {
    const m = eng.aiPick(b, side, 1); paths.push(m.path); b = eng.applyMove(b, m); side = -side;
  }
  return paths;
}
const NOW = 1_000_000_000;
const rec = (o) => ({ v: 1, gid: 'g1', side: 1, host: true, opp: 'Ana', moves: play(6), t: NOW, ...o });

test('agreed list: the longer list wins when one extends the other', () => {
  const a = play(8);
  assert.deepEqual(R.agreeMoves(a.slice(0, 7), a), a, 'a move sent but never received still counts');
  assert.deepEqual(R.agreeMoves(a, a.slice(0, 7)), a, 'symmetric');
  assert.deepEqual(R.agreeMoves(a, a), a);
  assert.deepEqual(R.agreeMoves([], a), a);
});

test('agreed list: diverging lists keep only the shared start', () => {
  const a = play(4);
  const b = [...a.slice(0, 2), [99, 98]];
  assert.deepEqual(R.agreeMoves(a, b), a.slice(0, 2));
  assert.equal(R.commonPrefix(a, b), 2);
});

test('replay rebuilds the position, the log and whose turn it is', () => {
  const paths = play(10);
  const g = R.replayMoves(paths, eng);
  let b = eng.initBoard(), side = 1;
  for (const p of paths) { const m = eng.genMoves(b, side).find((x) => x.path.join() === p.join()); b = eng.applyMove(b, m); side = -side; }
  assert.deepEqual(g.board, b);
  assert.equal(g.turn, side);
  assert.equal(g.log.length, 10);
  assert.deepEqual(g.last, paths[9]);
  assert.equal(g.over, null);
  assert.deepEqual(R.replayMoves([], eng).board, eng.initBoard());
});

test('replay rejects illegal moves and moves after the game ended', () => {
  assert.equal(R.replayMoves([[0, 9]], eng), null);
  const paths = play(400);
  const end = R.replayMoves(paths, eng);
  assert.ok(end.over, 'self-play reaches an end');
  assert.equal(R.replayMoves([...paths, paths[0]], eng), null);
});

test('resumable needs a recent, well-formed, unfinished game', () => {
  assert.equal(R.resumable(rec(), NOW + 1000), true);
  assert.equal(R.resumable(rec({ over: true }), NOW), false);
  assert.equal(R.resumable(rec(), NOW + R.RESUME_TTL), false);
  assert.equal(R.resumable(rec({ side: 0 }), NOW), false);
  assert.equal(R.resumable(rec({ gid: '' }), NOW), false);
  assert.equal(R.resumable(null, NOW), false);
});

test('guest answers a matching resume request with the agreed list', () => {
  const all = play(7);
  const guest = rec({ side: -1, host: false, moves: all.slice(0, 6) });
  assert.deepEqual(R.resumeAnswer(guest, { gid: 'g1', side: 1, moves: all }, eng, NOW), all);
  assert.deepEqual(R.resumeAnswer(rec({ side: -1, moves: all }), { gid: 'g1', side: 1, moves: all.slice(0, 6) }, eng, NOW), all,
    'the guest made the last move and the host never got it');
});

test('guest refuses other games, same colour, stale records and bad lists', () => {
  const g = rec({ side: -1 });
  assert.equal(R.resumeAnswer(g, { gid: 'other', side: 1, moves: g.moves }, eng, NOW), null);
  assert.equal(R.resumeAnswer(g, { gid: 'g1', side: -1, moves: g.moves }, eng, NOW), null);
  assert.equal(R.resumeAnswer(g, { gid: 'g1', side: 1, moves: g.moves }, eng, NOW + R.RESUME_TTL), null);
  assert.equal(R.resumeAnswer(g, { gid: 'g1', side: 1, moves: 'x' }, eng, NOW), null);
  assert.equal(R.resumeAnswer(rec({ side: -1, moves: [] }), { gid: 'g1', side: 1, moves: [[0, 9]] }, eng, NOW), null);
  assert.equal(R.resumeAnswer(null, { gid: 'g1', side: 1, moves: [] }, eng, NOW), null);
});

test('host accepts only a list consistent with its own', () => {
  const all = play(7);
  const host = rec({ moves: all.slice(0, 6) });
  assert.equal(R.resumeAccept(host, { gid: 'g1', moves: all }, eng), true);
  assert.equal(R.resumeAccept(host, { gid: 'g1', moves: all.slice(0, 6) }, eng), true);
  assert.equal(R.resumeAccept(rec({ moves: all }), { gid: 'g1', moves: all.slice(0, 5) }, eng), false, 'guest may not drop moves');
  assert.equal(R.resumeAccept(host, { gid: 'g2', moves: all }, eng), false);
  assert.equal(R.resumeAccept(host, { gid: 'g1', moves: [...all, [0, 9]] }, eng), false);
});

test('resume label names the opponent, moves and colour', () => {
  assert.equal(R.resumeLabel(rec({ side: -1 })), 'Game vs Ana was interrupted after 6 moves. You play White.');
  assert.equal(R.resumeLabel(rec({ opp: '', moves: [[1, 2]] })), 'Game vs Opponent was interrupted after 1 move. You play Red.');
});

test('lobby texts and the profile timeout change while reconnecting', () => {
  const L = (o) => ({ role: 'host', phase: 'invite', reason: '', failedAt: 0, relay: false, opp: false, resume: true, ...o });
  assert.match(lob.lobbyView(L({})).msg, /^Reconnecting/);
  assert.match(lob.lobbyView(L({ role: 'guest' })).msg, /new invite/);
  assert.match(lob.lobbyView(L({ phase: 'wait' })).msg, /^Reconnecting your game\. Send the invite/);
  const c = lob.lobbyView(L({ phase: 'connected', opp: true }));
  assert.equal(c.msg, 'Connected - restoring your game...');
  assert.equal(c.start, false, 'no Start button while the game is being restored');
  assert.ok(lob.lobbyLimit(L({ phase: 'connected', opp: true })) > 0, 'a host that never answers times out');
  assert.equal(lob.lobbyLimit(L({ phase: 'connected', opp: true, resume: false })), 0);
  assert.equal(lob.lobbyView(L({ resume: false })).msg, 'Preparing your invite...');
});

test('a dropped online game that can be resumed still asks before leaving', () => {
  const s = { started: true, over: false, mode: 'online', live: false, plies: 3 };
  assert.equal(router.gameRunning({ ...s, resumable: true }), true);
  assert.equal(router.gameRunning({ ...s, resumable: false }), false);
  assert.equal(router.gameRunning({ ...s, live: true }), true);
});

test('leaving a peer waits for the resign ack and an empty send buffer', () => {
  const st = (o) => ({ open: true, endSent: false, endAcked: false, buffered: 0, elapsed: 0, ...o });
  assert.equal(R.peerCanClose(st()), true, 'nothing pending');
  assert.equal(R.peerCanClose(st({ buffered: 120 })), false, 'data still queued');
  assert.equal(R.peerCanClose(st({ endSent: true })), false, 'resign not acknowledged yet');
  assert.equal(R.peerCanClose(st({ endSent: true, endAcked: true })), true);
  assert.equal(R.peerCanClose(st({ endSent: true, endAcked: true, buffered: 5 })), false);
  assert.equal(R.peerCanClose(st({ endSent: true, elapsed: R.PEER_CLOSE_MAX })), true, 'gives up after the cap');
  assert.equal(R.peerCanClose(st({ endSent: true, open: false })), true, 'channel already gone');
});

test('resign reasons name the side and whether they left', () => {
  assert.equal(R.resignReason(1, false), 'Red resigned');
  assert.equal(R.resignReason(-1, false), 'White resigned');
  assert.equal(R.resignReason(-1, true), 'White left the game');
});

test('online resign is acknowledged and the ack reaches a detached peer', () => {
  assert.match(html, /m\.t==='resign'\)\{\s*send\(\{t:'ended'/, 'receiver acks a resign');
  assert.match(html, /if\(m&&m\.t==='ended'\)\{p\.endAcked=true;return;\}if\(peer!==p\)return;/, 'ack handled before the peer check');
  assert.match(html, /function leaveGame\(\)\{[\s\S]*?resignOnline\(true\);closePeerSoon\(\);/, 'leaving resigns, then closes gracefully');
});
