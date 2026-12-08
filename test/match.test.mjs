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
