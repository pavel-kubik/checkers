// Ending an online game (the PEEREND block inside public/index.html): resign, ack, close.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const block = (a, b) => html.slice(html.indexOf(a), html.indexOf(b));
const P = new Function(block('/*I18N*/', '/*END I18N*/') + block('/*PEEREND*/', '/*END PEEREND*/') +
  'return {PEER_CLOSE_MAX,peerCanClose,resignReason,resignNote,sendResign,onEndAck,closeWhenDone};')();

// A fake clock: later() queues callbacks, advance(ms) runs the due ones in time order.
function clock() {
  let t = 0; const q = [];
  return {
    now: () => t,
    later: (fn, ms) => { q.push({ at: t + ms, fn }); },
    advance(ms) {
      const end = t + ms;
      for (;;) {
        q.sort((a, b) => a.at - b.at);
        if (!q.length || q[0].at > end) break;
        const j = q.shift(); t = j.at; j.fn();
      }
      t = end;
    },
  };
}
// A fake peer: the channel records sends and closes; bufferedAmount drains when told to.
function fakePeer(state = 'open') {
  const log = [];
  const dc = { readyState: state, bufferedAmount: 0, send(d) { log.push(['send', JSON.parse(d)]); }, close() { log.push(['dc.close']); this.readyState = 'closed'; } };
  const pc = { close() { log.push(['pc.close']); } };
  return { p: { dc, pc }, log };
}
const envFor = (c, changes = []) => ({ now: c.now, later: c.later, changed: () => changes.push('x') });

test('close rules: ack, send buffer, cap, closed channel', () => {
  const st = (o) => ({ open: true, endSent: false, endAcked: false, buffered: 0, elapsed: 0, ...o });
  assert.equal(P.peerCanClose(st()), true, 'nothing pending');
  assert.equal(P.peerCanClose(st({ buffered: 120 })), false, 'data still queued');
  assert.equal(P.peerCanClose(st({ endSent: true })), false, 'resign not acknowledged yet');
  assert.equal(P.peerCanClose(st({ endSent: true, endAcked: true })), true);
  assert.equal(P.peerCanClose(st({ endSent: true, endAcked: true, buffered: 5 })), false);
  assert.equal(P.peerCanClose(st({ endSent: true, elapsed: P.PEER_CLOSE_MAX })), true, 'gives up after the cap');
  assert.equal(P.peerCanClose(st({ endSent: true, open: false })), true, 'channel already gone');
});

test('resign then leave: the connection stays open until the ack arrives', () => {
  const c = clock(), env = envFor(c), { p, log } = fakePeer();
  assert.equal(P.sendResign(p, { t: 'resign', gid: 'g', left: false }, env), true);
  assert.equal(p.endState, 'sending');
  P.closeWhenDone(p, env); // the player taps Home at once
  c.advance(800);
  assert.deepEqual(log, [['send', { t: 'resign', gid: 'g', left: false }]], 'not closed while waiting for the ack');
  P.onEndAck(p, env);
  assert.equal(p.endState, 'ok');
  c.advance(60);
  assert.deepEqual(log.slice(1), [['dc.close'], ['pc.close']], 'closed right after the ack');
  assert.equal(p.closed, true);
});

test('resign then leave: waits for the send buffer to drain too', () => {
  const c = clock(), env = envFor(c), { p, log } = fakePeer();
  P.sendResign(p, { t: 'resign' }, env);
  p.dc.bufferedAmount = 64; P.onEndAck(p, env);
  P.closeWhenDone(p, env);
  c.advance(500);
  assert.equal(p.closed, undefined, 'bytes still queued');
  p.dc.bufferedAmount = 0; c.advance(60);
  assert.equal(p.closed, true);
  assert.equal(log.filter(x => x[0] === 'pc.close').length, 1);
});

test('no ack: gives up after PEER_CLOSE_MAX and reports it', () => {
  const c = clock(), changes = [], env = envFor(c, changes), { p } = fakePeer();
  P.sendResign(p, { t: 'resign' }, env);
  P.closeWhenDone(p, env);
  c.advance(P.PEER_CLOSE_MAX - 100);
  assert.equal(p.closed, undefined);
  assert.equal(p.endState, 'sending');
  c.advance(200);
  assert.equal(p.closed, true, 'closed at the cap');
  assert.equal(p.endState, 'failed');
  assert.ok(changes.length >= 2, 'the overlay was told about sending and failed');
});

test('a late ack after the cap still shows as notified', () => {
  const c = clock(), env = envFor(c), { p } = fakePeer();
  P.sendResign(p, { t: 'resign' }, env);
  c.advance(P.PEER_CLOSE_MAX + 10);
  assert.equal(p.endState, 'failed');
  P.onEndAck(p, env);
  assert.equal(p.endState, 'ok');
});

test('resign on a dead channel fails at once and closes without waiting', () => {
  const c = clock(), env = envFor(c), { p, log } = fakePeer('closing');
  assert.equal(P.sendResign(p, { t: 'resign' }, env), false);
  assert.equal(p.endState, 'failed');
  P.closeWhenDone(p, env);
  assert.equal(p.closed, true);
  assert.ok(!log.some(x => x[0] === 'send'));
});

test('leaving with nothing pending closes at once', () => {
  const c = clock(), { p, log } = fakePeer();
  P.closeWhenDone(p, envFor(c));
  assert.deepEqual(log, [['dc.close'], ['pc.close']]);
});

test('texts: resign reasons and the game-over status line', () => {
  assert.equal(P.resignReason(1, false), 'Red resigned');
  assert.equal(P.resignReason(-1, false), 'White resigned');
  assert.equal(P.resignReason(-1, true), 'White left the game');
  assert.equal(P.resignNote('sending'), 'Telling your opponent...');
  assert.equal(P.resignNote('ok'), 'Opponent notified ✓');
  assert.equal(P.resignNote('failed'), 'Could not reach your opponent');
  assert.equal(P.resignNote(undefined), '');
});

test('wiring: receiver acks, ack reaches a detached peer, leaving resigns then closes', () => {
  assert.match(html, /m\.t==='resign'\)\{\s*send\(\{t:'ended'/, 'receiver acks a resign');
  assert.match(html, /if\(m&&m\.t==='ended'\)\{onEndAck\(p,PEER_ENV\);return;\}if\(peer!==p\)return;/, 'ack handled before the peer check');
  assert.match(html, /function leaveGame\(\)\{[\s\S]*?resignOnline\(true\);closePeerSoon\(\);/, 'leaving resigns, then closes gracefully');
  assert.match(html, /peer\.endSent=peer\.endAcked=false;peer\.endState=null;[\s\S]*peer\.endSent=peer\.endAcked=false;peer\.endState=null;/, 'rematch and resume reset the resign state');
});
