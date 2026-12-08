import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as M from '../shared/match.js';
import worker from '../src/worker.js';

// Fake socket: records what the server sends and whether it was closed.
function sock(name) {
  return { name, out: [], closed: null, send(s) { this.out.push(JSON.parse(s)); }, close(c, r) { this.closed = [c, r]; }, last() { return this.out[this.out.length - 1]; } };
}
// Deterministic random source.
function seq(...vals) { let i = 0; return () => vals[i++ % vals.length]; }

test('room codes: 5 letters, no ambiguous letters, case-insensitive parse', () => {
  assert.ok(!/[ILO0-9]/.test(M.ROOM_ALPHABET));
  for (let i = 0; i < 200; i++) {
    const c = M.newRoomCode();
    assert.match(c, /^[A-Z]{5}$/);
    assert.ok(![...c].some(ch => 'ILO'.includes(ch)));
    assert.equal(M.roomCode(c.toLowerCase()), c);
  }
  assert.equal(M.newRoomCode(() => 0), 'AAAAA');
  assert.equal(M.newRoomCode(() => 0.9999), 'ZZZZZ');
  for (const bad of ['', 'ABCD', 'ABCDEF', 'ABCDI', 'ABC1E', 'AB DE', null, undefined]) assert.equal(M.roomCode(bad), null, String(bad));
  assert.equal(M.roomCode(' abcde '), 'ABCDE');
});

test('queue pairs the two oldest waiting players and assigns opposite colours', () => {
  const mm = new M.Matchmaker({ rnd: seq(0.2) });
  const a = sock('a'), b = sock('b'), c = sock('c');
  mm.connect(a, 'queue');
  assert.deepEqual(a.out, [{ t: 'queued' }]);
  mm.connect(b, 'queue');
  assert.deepEqual(a.last(), { t: 'paired', role: 'host', side: 1 });
  assert.deepEqual(b.last(), { t: 'paired', role: 'guest', side: -1 });
  mm.connect(c, 'queue');
  assert.deepEqual(c.out, [{ t: 'queued' }]);
  assert.deepEqual(mm.stats(), { queue: 1, rooms: 0, pairs: 1 });
  const mm2 = new M.Matchmaker({ rnd: seq(0.7) });
  const d = sock('d'), e = sock('e');
  mm2.connect(d, 'queue'); mm2.connect(e, 'queue');
  assert.equal(d.last().side, -1); assert.equal(e.last().side, 1);
});

test('signals are relayed only between partners and only as strings within the size limit', () => {
  const mm = new M.Matchmaker();
  const a = sock('a'), b = sock('b'), c = sock('c');
  mm.connect(a, 'queue'); mm.connect(b, 'queue'); mm.connect(c, 'queue');
  mm.message(a, JSON.stringify({ t: 'sig', data: 'offer-1' }));
  assert.deepEqual(b.last(), { t: 'sig', data: 'offer-1' });
  mm.message(b, JSON.stringify({ t: 'sig', data: 'answer-1' }));
  assert.deepEqual(a.last(), { t: 'sig', data: 'answer-1' });
  const before = [a.out.length, b.out.length, c.out.length];
  mm.message(c, JSON.stringify({ t: 'sig', data: 'nobody' }));         // unpaired
  mm.message(a, 'not json');
  mm.message(a, JSON.stringify({ t: 'other', data: 'x' }));
  mm.message(a, JSON.stringify({ t: 'sig', data: 42 }));
  mm.message(a, JSON.stringify({ t: 'sig', data: 'x'.repeat(M.SIG_MAX + 1) }));
  assert.deepEqual([a.out.length, b.out.length, c.out.length], before);
});

test('leaving: queue entry removed, partner told "gone"', () => {
  const mm = new M.Matchmaker();
  const a = sock('a'), b = sock('b'), c = sock('c');
  mm.connect(a, 'queue'); mm.close(a);
  mm.connect(b, 'queue');
  assert.deepEqual(b.out, [{ t: 'queued' }]); // a left, so b waits
  mm.connect(c, 'queue');
  mm.close(c);
  assert.deepEqual(b.last(), { t: 'gone' });
  assert.deepEqual(mm.stats(), { queue: 0, rooms: 0, pairs: 0 });
  mm.close(b); // second close is harmless
});

test('rooms: creator gets a code, the joiner is paired with the creator as host', () => {
  const mm = new M.Matchmaker({ rnd: seq(0, 0, 0, 0, 0, 0.9) });
  const owner = sock('o'), guest = sock('g');
  mm.connect(owner, 'room');
  const r = owner.last();
  assert.equal(r.t, 'room'); assert.equal(r.code, 'AAAAA');
  mm.connect(guest, 'join', 'aaaaa');
  assert.deepEqual(owner.last(), { t: 'paired', role: 'host', side: -1 });
  assert.deepEqual(guest.last(), { t: 'paired', role: 'guest', side: 1 });
  // a room is single use
  const late = sock('late');
  mm.connect(late, 'join', 'AAAAA');
  assert.deepEqual(late.last(), { t: 'error', e: 'noroom' });
  assert.ok(late.closed);
});

test('room codes never collide with a live room', () => {
  const mm = new M.Matchmaker({ rnd: seq(0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0.5, 0.5, 0.5, 0.5, 0.5) });
  const a = sock('a'), b = sock('b');
  mm.connect(a, 'room'); mm.connect(b, 'room');
  assert.equal(a.last().code, 'AAAAA');
  assert.notEqual(b.last().code, 'AAAAA');
});

test('rooms expire after 10 minutes and close when the creator leaves', () => {
  let t = 1_000_000;
  const mm = new M.Matchmaker({ now: () => t });
  const a = sock('a'), b = sock('b');
  mm.connect(a, 'room');
  const { code, exp } = a.last();
  assert.equal(exp, t + M.ROOM_TTL);
  t += M.ROOM_TTL - 1;
  mm.sweep();
  assert.equal(mm.stats().rooms, 1);
  t += 1;
  mm.connect(b, 'join', code);
  assert.deepEqual(a.last(), { t: 'error', e: 'expired' });
  assert.ok(a.closed);
  assert.deepEqual(b.last(), { t: 'error', e: 'noroom' });

  const c = sock('c'), d = sock('d');
  mm.connect(c, 'room'); const code2 = c.last().code;
  mm.close(c);
  mm.connect(d, 'join', code2);
  assert.deepEqual(d.last(), { t: 'error', e: 'noroom' });
});

test('bad join code and unknown action are refused', () => {
  const mm = new M.Matchmaker();
  const a = sock('a'), b = sock('b');
  mm.connect(a, 'join', 'xx');
  assert.deepEqual(a.last(), { t: 'error', e: 'bad' });
  mm.connect(b, 'dance');
  assert.deepEqual(b.last(), { t: 'error', e: 'bad' });
  assert.ok(a.closed && b.closed);
});

function kv() {
  const mem = new Map();
  return { mem, get: async k => (mem.has(k) ? mem.get(k) : null), put: async (k, v) => { mem.set(k, v); } };
}

test('rate limit: per IP and window, hashed key, no limit without KV', async () => {
  const store = kv(), t = 1_700_000_000_000;
  for (let i = 0; i < M.MATCH_LIMIT; i++) assert.equal(await M.matchRateLimit(store, '1.2.3.4', t), true);
  assert.equal(await M.matchRateLimit(store, '1.2.3.4', t), false);
  assert.equal(await M.matchRateLimit(store, '5.6.7.8', t), true);
  assert.equal(await M.matchRateLimit(store, '1.2.3.4', t + M.MATCH_WINDOW * 1000), true);
  for (const k of store.mem.keys()) { assert.match(k, /^rl:match:[0-9a-f]{24}:\d+$/); assert.ok(!k.includes('1.2.3.4')); }
  assert.equal(await M.matchRateLimit(null, '1.2.3.4', t), true);
});

// Fake Durable Object namespace: records the request it was handed.
function fakeNs() {
  const ns = { seen: [], idFromName: n => 'id:' + n, get: id => ({ fetch: async req => { ns.seen.push({ id, url: req.url }); return new Response('do'); } }) };
  return ns;
}
const ws = (url, ip = '9.9.9.9') => new Request(url, { headers: { upgrade: 'websocket', 'cf-connecting-ip': ip } });

test('worker /api/match: 404 without binding, validates, rate limits, forwards to the lobby', async () => {
  const base = { ASSETS: { fetch: async () => new Response('asset') } };
  assert.equal((await worker.fetch(ws('http://x/api/match?a=queue'), base)).status, 404);
  const env = { ...base, MATCH: fakeNs(), PROFILES: kv() };
  assert.equal((await worker.fetch(new Request('http://x/api/match?a=queue'), env)).status, 426);
  assert.equal((await worker.fetch(ws('http://x/api/match?a=nope'), env)).status, 400);
  assert.equal((await worker.fetch(ws('http://x/api/match?a=join&code=IIIII'), env)).status, 400);
  const r = await worker.fetch(ws('http://x/api/match?a=queue'), env);
  assert.equal(await r.text(), 'do');
  assert.equal(env.MATCH.seen[0].id, 'id:lobby');
  for (let i = 1; i < M.MATCH_LIMIT; i++) await worker.fetch(ws('http://x/api/match?a=room'), env);
  assert.equal((await worker.fetch(ws('http://x/api/match?a=room'), env)).status, 429);
  // joining a friend's room is not rate limited
  assert.equal((await worker.fetch(ws('http://x/api/match?a=join&code=abcde'), env)).status, 200);
});

test('rejoinParams validates game id, side and host flag', () => {
  assert.deepEqual(M.rejoinParams('abcDEF12_-', '1', '1'), { gid: 'abcDEF12_-', side: 1, host: true });
  assert.deepEqual(M.rejoinParams('abcDEF12', -1, 0), { gid: 'abcDEF12', side: -1, host: false });
  for (const [g, s, h] of [['short', 1, 1], ['abcdefgh', 2, 1], ['abcdefgh', 1, 'x'], ['abc def gh', 1, 1], [null, 1, 1], ['a'.repeat(65), 1, 1]]) {
    assert.equal(M.rejoinParams(g, s, h), null, String(g));
  }
});

test('rejoin pairs the two players of a dropped game with their old colours and roles', () => {
  const mm = new M.Matchmaker({ rnd: seq(0.9) });
  const guest = sock('guest'), host = sock('host'), other = sock('other');
  mm.connect(guest, 'rejoin', M.rejoinParams('game12345', -1, 0));
  assert.deepEqual(guest.last(), { t: 'queued' });
  mm.connect(other, 'rejoin', M.rejoinParams('otherGame1', -1, 1));
  assert.deepEqual(other.last(), { t: 'queued' }, 'another game waits separately');
  mm.connect(host, 'rejoin', M.rejoinParams('game12345', 1, 1));
  assert.deepEqual(host.last(), { t: 'paired', role: 'host', side: 1 });
  assert.deepEqual(guest.last(), { t: 'paired', role: 'guest', side: -1 });
  mm.message(host, JSON.stringify({ t: 'sig', data: 'offer' }));
  assert.deepEqual(guest.last(), { t: 'sig', data: 'offer' });
  assert.equal(mm.rejoins.size, 1);
});

test('rejoin: the host may come back first, a reload replaces the waiting socket, wrong seats are refused', () => {
  const mm = new M.Matchmaker();
  const h1 = sock('h1'), h2 = sock('h2'), g = sock('g'), bad = sock('bad');
  mm.connect(h1, 'rejoin', M.rejoinParams('game12345', -1, 1));
  mm.connect(h2, 'rejoin', M.rejoinParams('game12345', -1, 1));
  assert.ok(h1.closed, 'older socket of the same seat is closed');
  mm.connect(bad, 'rejoin', M.rejoinParams('game12345', 1, 1));
  assert.deepEqual(bad.last(), { t: 'error', e: 'bad' }, 'both claim to be host');
  mm.connect(g, 'rejoin', M.rejoinParams('game12345', 1, 0));
  assert.deepEqual(h2.last(), { t: 'paired', role: 'host', side: -1 });
  assert.deepEqual(g.last(), { t: 'paired', role: 'guest', side: 1 });
  const x = sock('x');
  mm.connect(x, 'rejoin', null);
  assert.deepEqual(x.last(), { t: 'error', e: 'bad' });
});

test('rejoin waits expire after ROOM_TTL and are dropped when the socket closes', () => {
  let now = 0;
  const mm = new M.Matchmaker({ now: () => now });
  const a = sock('a'), b = sock('b');
  mm.connect(a, 'rejoin', M.rejoinParams('game12345', 1, 1));
  now = M.ROOM_TTL + 1;
  mm.connect(b, 'rejoin', M.rejoinParams('game12345', -1, 0));
  assert.deepEqual(a.last(), { t: 'error', e: 'expired' });
  assert.deepEqual(b.last(), { t: 'queued' }, 'the late player now waits alone');
  mm.close(b);
  assert.equal(mm.rejoins.size, 0);
});

test('matchRoute rejects malformed rejoin requests before the Durable Object', async () => {
  const env = { MATCH: { idFromName: () => 'x', get: () => ({ fetch: () => new Response(null, { status: 200 }) }) } };
  const ws = { upgrade: 'websocket' };
  assert.equal((await M.matchRoute(new Request('https://x/api/match?a=rejoin&gid=bad&side=1&host=1', { headers: ws }), env)).status, 400);
  assert.equal((await M.matchRoute(new Request('https://x/api/match?a=rejoin&gid=game12345&side=1&host=1', { headers: ws }), env)).status, 200);
});
