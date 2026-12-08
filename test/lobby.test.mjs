// Online lobby state logic (the LOBBY block inside public/index.html).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const block = (a, b) => html.slice(html.indexOf(a), html.indexOf(b));
const lob = new Function(block('/*LOBBY*/', '/*END LOBBY*/') +
  'return {LOBBY_STEPS,LOBBY_LIMIT,TIMEOUT_REASON,lobbyLimit,lobbySteps,lobbyView,hasRelay,iceFailed};')();

const L = (o) => ({ role: 'host', phase: 'idle', reason: '', failedAt: 0, relay: false, opp: false, ...o });
const states = (l) => lob.lobbySteps(l).map((s) => s.state);

test('steps are Invite -> Waiting for answer -> Connecting -> Connected for the host', () => {
  assert.deepEqual(lob.LOBBY_STEPS.host, ['Invite', 'Waiting for answer', 'Connecting', 'Connected']);
  assert.equal(lob.LOBBY_STEPS.guest.length, 4);
  assert.equal(lob.lobbySteps(L({})), null, 'no stepper before host or join is chosen');
});

test('step states follow the phase', () => {
  assert.deepEqual(states(L({ phase: 'invite' })), ['now', 'todo', 'todo', 'todo']);
  assert.deepEqual(states(L({ phase: 'wait' })), ['done', 'now', 'todo', 'todo']);
  assert.deepEqual(states(L({ phase: 'connecting' })), ['done', 'done', 'now', 'todo']);
  assert.deepEqual(states(L({ phase: 'connected' })), ['done', 'done', 'done', 'now'], 'still exchanging profiles');
  assert.deepEqual(states(L({ phase: 'connected', opp: true })), ['done', 'done', 'done', 'done']);
  assert.deepEqual(states(L({ phase: 'failed', failedAt: 2, reason: 'nat' })), ['done', 'done', 'fail', 'todo']);
  assert.deepEqual(states(L({ role: 'guest', phase: 'connected', opp: true })), ['done', 'done', 'done', 'done']);
});

test('only waiting phases have timeouts, each mapped to a failure reason', () => {
  assert.equal(lob.lobbyLimit(L({ phase: 'idle' })), 0);
  assert.equal(lob.lobbyLimit(L({ phase: 'invite' })), 0, 'pasting the invite has no limit');
  assert.equal(lob.lobbyLimit(L({ phase: 'wait' })), 10 * 60 * 1000);
  assert.ok(lob.lobbyLimit(L({ phase: 'connecting' })) >= 15000);
  assert.ok(lob.lobbyLimit(L({ phase: 'connected' })) > 0, 'waiting for the opponent profile');
  assert.equal(lob.lobbyLimit(L({ phase: 'connected', opp: true })), 0, 'ready: no limit');
  assert.equal(lob.lobbyLimit(L({ phase: 'failed' })), 0);
  assert.deepEqual(lob.TIMEOUT_REASON, { wait: 'expired', connecting: 'nat', connected: 'noreply' });
});

test('cancel is offered at every step, retry and start only where they make sense', () => {
  for (const phase of ['invite', 'wait', 'connecting', 'connected', 'failed']) {
    for (const role of ['host', 'guest']) assert.equal(lob.lobbyView(L({ role, phase, reason: 'nat' })).cancel, true, role + ' ' + phase);
  }
  assert.equal(lob.lobbyView(L({ phase: 'idle' })).cancel, false);
  assert.equal(lob.lobbyView(L({ phase: 'connected' })).start, false, 'opponent not known yet');
  assert.equal(lob.lobbyView(L({ phase: 'connected', opp: true })).start, true);
  assert.equal(lob.lobbyView(L({ role: 'guest', phase: 'connected', opp: true })).start, false, 'only the host starts');
  assert.equal(lob.lobbyView(L({ phase: 'failed', reason: 'expired' })).retry, true);
  assert.equal(lob.lobbyView(L({ phase: 'failed', reason: 'nortc' })).retry, false, 'retry cannot fix a missing WebRTC');
  assert.equal(lob.lobbyView(L({ phase: 'wait' })).retry, false);
});

test('failure messages are plain language', () => {
  const nat = lob.lobbyView(L({ phase: 'failed', reason: 'nat' }));
  assert.equal(nat.bad, true);
  assert.match(nat.msg, /could not reach each other/);
  assert.match(nat.msg, /same Wi-Fi/);
  assert.doesNotMatch(nat.msg, /NAT|ICE|STUN|TURN/, 'no jargon');
  assert.match(lob.lobbyView(L({ phase: 'failed', reason: 'nat', relay: true })).msg, /relay server/);
  assert.doesNotMatch(nat.msg, /relay/);
  assert.match(lob.lobbyView(L({ phase: 'failed', reason: 'expired' })).msg, /invite expired/);
  assert.match(lob.lobbyView(L({ role: 'guest', phase: 'failed', reason: 'expired' })).msg, /host did not connect/);
  for (const reason of ['noreply', 'closed', 'nortc', 'unknown']) assert.ok(lob.lobbyView(L({ phase: 'failed', reason })).msg.length > 10);
  for (const phase of ['idle', 'invite', 'wait', 'connecting', 'connected'])
    for (const role of ['host', 'guest']) assert.doesNotMatch(lob.lobbyView(L({ role, phase })).msg, /–|—/, 'short hyphens only');
});

test('relay detection and ICE failure', () => {
  assert.equal(lob.hasRelay([{ urls: 'stun:stun.l.google.com:19302' }]), false);
  assert.equal(lob.hasRelay([{ urls: ['stun:x', 'turn:turn.cloudflare.com:3478?transport=udp'] }]), true);
  assert.equal(lob.hasRelay([{ urls: 'turns:turn.cloudflare.com:5349' }]), true);
  assert.equal(lob.hasRelay(undefined), false);
  assert.equal(lob.iceFailed('failed', 'checking'), true);
  assert.equal(lob.iceFailed('connecting', 'failed'), true);
  assert.equal(lob.iceFailed('connecting', 'checking'), false);
  assert.equal(lob.iceFailed('connected', 'disconnected'), false, 'a brief disconnect is not a failure');
});
