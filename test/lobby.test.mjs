// Online lobby state logic (the LOBBY block inside public/index.html).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const block = (a, b) => html.slice(html.indexOf(a), html.indexOf(b));
const lob = new Function(block('/*I18N*/', '/*END I18N*/') + block('/*LOBBY*/', '/*END LOBBY*/') +
  'return {LOBBY_STEPS,LOBBY_LIMIT,TIMEOUT_REASON,lobbyLimit,lobbySteps,lobbyView,hasRelay,iceFailed,stepIndex,QUEUE_NOTICE,t};')();

const labels = (k) => lob.LOBBY_STEPS[k].map((s) => lob.t('st.' + s));
const L = (o) => ({ role: 'host', phase: 'idle', reason: '', failedAt: 0, relay: false, opp: false, ...o });
const states = (l) => lob.lobbySteps(l).map((s) => s.state);

test('steps are Invite -> Waiting for answer -> Connecting -> Connected for the host', () => {
  assert.deepEqual(labels('host'), ['Invite', 'Waiting for answer', 'Connecting', 'Connected']);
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
  assert.deepEqual(lob.TIMEOUT_REASON, { wait: 'expired', search: 'nobody', connecting: 'nat', connected: 'noreply' });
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

test('quick match: Find opponent -> Connecting -> Connected, with a 20 s notice', () => {
  assert.deepEqual(labels('match'), ['Find opponent', 'Connecting', 'Connected']);
  const M = (o) => L({ role: null, via: 'match', ...o });
  assert.deepEqual(states(M({ phase: 'search' })), ['now', 'todo', 'todo']);
  assert.deepEqual(states(M({ role: 'guest', phase: 'connecting' })), ['done', 'now', 'todo']);
  assert.deepEqual(states(M({ role: 'host', phase: 'connected', opp: true })), ['done', 'done', 'done']);
  assert.equal(lob.stepIndex(M({ phase: 'connecting' })), 1);
  assert.equal(lob.QUEUE_NOTICE, 20000);
  assert.equal(lob.lobbyLimit(M({ phase: 'search' })), 10 * 60 * 1000);
  const v = lob.lobbyView(M({ phase: 'search' }));
  assert.equal(v.slow, false); assert.match(v.msg, /Looking/);
  const s = lob.lobbyView(M({ phase: 'search', slow: true }));
  assert.equal(s.slow, true); assert.match(s.msg, /No one is online right now/);
  assert.equal(lob.lobbyView(M({ role: 'host', phase: 'connected', opp: true })).start, false, 'starts by itself');
  const f = lob.lobbyView(M({ phase: 'failed', reason: 'nomatch' }));
  assert.ok(f.bad && !f.retry, 'no server: fall back to swapping codes');
  assert.ok(lob.lobbyView(M({ phase: 'failed', reason: 'gone' })).retry);
});

test('rooms: owner shares a link, the friend joins with no answer to send back', () => {
  const R = (o) => L({ role: null, via: 'room', ...o });
  assert.deepEqual(labels('roomOwner'), ['Share link', 'Waiting for friend', 'Connecting', 'Connected']);
  assert.deepEqual(labels('roomGuest'), ['Join room', 'Connecting', 'Connected']);
  assert.deepEqual(states(R({ owner: true, phase: 'wait' })), ['done', 'now', 'todo', 'todo']);
  assert.deepEqual(states(R({ owner: false, phase: 'invite' })), ['now', 'todo', 'todo']);
  assert.deepEqual(states(R({ owner: false, role: 'guest', phase: 'connecting' })), ['done', 'now', 'todo']);
  assert.match(lob.lobbyView(R({ owner: true, phase: 'wait' })).msg, /10 minutes/);
  const gone = lob.lobbyView(R({ owner: false, phase: 'failed', reason: 'noroom' }));
  assert.ok(gone.bad && !gone.retry, 'a dead link cannot be retried by the friend');
  assert.ok(lob.lobbyView(R({ owner: true, phase: 'failed', reason: 'roomexp' })).retry);
});

const dbg = new Function(block('/*I18N*/', '/*END I18N*/') + block('/*LOBBY*/', '/*END LOBBY*/') + 'return {debugFlag,matchDetail,DEBUG_KEY};')();

test('debug mode: ?debug=1 turns it on and is remembered, ?debug=0 turns it off', () => {
  assert.deepEqual(dbg.debugFlag('?debug=1', null), { on: true, store: '1' });
  assert.deepEqual(dbg.debugFlag('?x=2&debug=0', '1'), { on: false, store: '' });
  assert.deepEqual(dbg.debugFlag('', '1'), { on: true, store: null });
  assert.deepEqual(dbg.debugFlag('', null), { on: false, store: null });
  assert.deepEqual(dbg.debugFlag('?debug=yes', null), { on: false, store: null });
  assert.deepEqual(dbg.debugFlag('?debug=10', null), { on: false, store: null });
});

test('matchDetail explains why the matchmaking socket failed', () => {
  const d = dbg.matchDetail({ what: 'Matchmaking socket closed in phase "search"', closeCode: 1006, closeReason: '', got: 0, sockError: true,
    http: { url: '/api/match?a=queue', status: 404, body: '{"error":"matchmaking not configured"}' } });
  assert.match(d, /phase "search"/);
  assert.match(d, /code 1006, before any message/);
  assert.match(d, /Socket error event fired/);
  assert.match(d, /HTTP 404 \{"error":"matchmaking not configured"\} - the Worker has no MATCH binding here/);
  assert.match(dbg.matchDetail({ closeCode: 1000, closeReason: 'expired', got: 2 }), /code 1000 \(expired\), after 2 message/);
  assert.match(dbg.matchDetail({ http: { url: '/api/match?a=queue', status: 426, body: '' } }), /endpoint is up/);
  assert.match(dbg.matchDetail({ http: { url: '/api/match?a=queue', status: 429, body: '' } }), /rate limited/);
  assert.match(dbg.matchDetail({ http: { url: 'u', error: 'TypeError: Failed to fetch' } }), /request failed: TypeError/);
  assert.equal(dbg.matchDetail({ server: 'full' }), 'Server error: full');
});

test('wrangler.toml binds MATCH for Worker Previews too', () => {
  const toml = readFileSync(new URL('../wrangler.toml', import.meta.url), 'utf8');
  assert.match(toml, /\[\[previews\.durable_objects\.bindings\]\]\s*\nname = "MATCH"\s*\nclass_name = "MatchLobby"/);
});

test('reconnecting a server-paired game waits for the opponent through the server', () => {
  const R = (o) => ({ role: null, via: 'rejoin', resume: true, phase: 'search', reason: '', failedAt: 0, relay: false, opp: false, ...o });
  assert.deepEqual(lob.lobbySteps(R({})).map((s) => s.label), ['Wait for opponent', 'Connecting', 'Connected']);
  assert.match(lob.lobbyView(R({})).msg, /tap Reconnect too/);
  assert.equal(lob.lobbyView(R({})).slow, false, 'no "nobody online" notice while reconnecting');
  assert.match(lob.lobbyView(R({ phase: 'connecting', role: 'host' })).msg, /back/);
  const f = lob.lobbyView(R({ phase: 'failed', reason: 'norejoin' }));
  assert.ok(f.bad && f.retry);
  assert.match(f.msg, /did not reconnect within 10 minutes/);
  assert.equal(lob.lobbyLimit(R({})), lob.LOBBY_LIMIT.wait);
});
