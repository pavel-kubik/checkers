// Privacy-friendly analytics (T3.2): daily counters, the routes and the ANALYTICS block in index.html.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as S from '../shared/stats.js';
import worker from '../src/worker.js';

const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const block = (a, b) => html.slice(html.indexOf(a), html.indexOf(b));
const A = new Function(block('/*ANALYTICS*/', '/*END ANALYTICS*/') + 'return {TRACK_EVENTS,trackUrl,failEvent,beaconAttrs};')();

// Durable Object storage stand-in (get / put / delete / list -> Map).
function store() {
  const m = new Map();
  return {
    m, writes: 0,
    async get(k) { return m.has(k) ? structuredClone(m.get(k)) : undefined; },
    async put(k, v) { this.writes++; m.set(k, structuredClone(v)); },
    async delete(k) { m.delete(k); },
    async list({ prefix }) { return new Map([...m].filter(([k]) => k.startsWith(prefix)).sort()); },
  };
}
const DAY = 86400000, T0 = Date.UTC(2026, 11, 8, 12);
const req = (path, method = 'GET', ip = '1.2.3.4') => new Request('https://checkers.test' + path, { method, headers: { 'cf-connecting-ip': ip } });

test('client and server agree on the event names', () => {
  assert.deepEqual(A.TRACK_EVENTS, S.EVENTS);
});

test('counter adds one per event per UTC day and stores nothing but counts', async () => {
  const st = store(); let now = T0;
  const c = new S.Counter(st, { now: () => now });
  assert.equal(await c.add('game_ai', '1.1.1.1'), true);
  assert.equal(await c.add('game_ai', '2.2.2.2'), true);
  assert.equal(await c.add('online_ok', '1.1.1.1'), true);
  assert.equal(await c.add('nope', '1.1.1.1'), false);
  assert.equal(await c.add('__proto__', '1.1.1.1'), false);
  assert.deepEqual([...st.m.keys()], ['d:2026-12-08']);
  assert.deepEqual(st.m.get('d:2026-12-08'), { game_ai: 2, online_ok: 1 });
  assert.doesNotMatch(JSON.stringify([...st.m]), /1\.1\.1\.1|2\.2\.2\.2/, 'no IP in storage');
  now = T0 + DAY;
  await c.add('game_local', '1.1.1.1');
  assert.deepEqual(st.m.get('d:2026-12-09'), { game_local: 1 });
});

test('per-IP limit lives in memory and resets with the window', async () => {
  const st = store(); let now = T0;
  const c = new S.Counter(st, { now: () => now });
  for (let i = 0; i < S.IP_LIMIT; i++) assert.equal(await c.add('game_ai', '9.9.9.9'), true);
  assert.equal(await c.add('game_ai', '9.9.9.9'), false);
  assert.equal(await c.add('game_ai', '8.8.8.8'), true, 'other IPs unaffected');
  assert.equal(st.m.get('d:2026-12-08').game_ai, S.IP_LIMIT + 1);
  now += S.IP_WINDOW;
  assert.equal(await c.add('game_ai', '9.9.9.9'), true);
});

test('days older than KEEP_DAYS are pruned when a new day starts', async () => {
  const st = store();
  st.m.set('d:2026-01-01', { game_ai: 5 });
  st.m.set('d:2026-12-01', { game_ai: 1 });
  st.m.set('other', 1);
  const c = new S.Counter(st, { now: () => T0 });
  await c.add('game_local', 'x');
  assert.deepEqual([...st.m.keys()].sort(), ['d:2026-12-01', 'd:2026-12-08', 'other']);
});

test('report returns the newest days first with totals', async () => {
  const st = store();
  st.m.set('d:2026-12-06', { game_ai: 2, online_fail: 1 });
  st.m.set('d:2026-12-08', { game_ai: 1, online_ok: 3 });
  st.m.set('d:2026-11-01', { game_ai: 50 });
  const c = new S.Counter(st, { now: () => T0 });
  const r = await c.report(7);
  assert.deepEqual(r.days.map(d => d.date), ['2026-12-08', '2026-12-06']);
  assert.deepEqual(r.totals, { game_local: 0, game_ai: 3, game_online: 0, online_ok: 3, online_fail: 1 });
  assert.equal((await c.report(60)).totals.game_ai, 53);
  assert.equal((await c.report('junk')).days.length, 2, 'bad days -> 30');
  assert.equal((await c.report(1)).days.length, 1);
});

test('statsRoute: methods, unknown events, config token and missing binding', async () => {
  const st = store(), c = new S.Counter(st, { now: () => T0 });
  assert.equal((await S.statsRoute(req('/api/count?e=game_ai', 'POST'), {}, c)).status, 204);
  assert.equal((await S.statsRoute(req('/api/count?e=bogus', 'POST'), {}, c)).status, 204);
  assert.equal(st.writes, 1, 'unknown event never reaches storage');
  assert.equal((await S.statsRoute(req('/api/count?e=game_ai'), {}, c)).status, 405);
  assert.equal((await S.statsRoute(req('/api/stats', 'POST'), {}, c)).status, 405);
  const stats = await (await S.statsRoute(req('/api/stats?days=7'), {}, c)).json();
  assert.equal(stats.totals.game_ai, 1);
  assert.equal((await S.statsRoute(req('/api/stats'), {})).status, 404, 'no MATCH binding');
  const tok = 'a'.repeat(32);
  assert.deepEqual(await (await S.statsRoute(req('/api/config'), { CF_BEACON_TOKEN: tok })).json(), { beacon: tok });
  assert.deepEqual(await (await S.statsRoute(req('/api/config'), { CF_BEACON_TOKEN: 'x"><script>' })).json(), { beacon: null });
  assert.deepEqual(await (await S.statsRoute(req('/api/config'), {})).json(), { beacon: null });
});

test('worker forwards counters to the "stats" Durable Object instance', async () => {
  const names = [], st = store();
  const { MatchLobby } = await import('../src/worker.js');
  const obj = new MatchLobby({ storage: st }, {});
  const env = { MATCH: { idFromName: n => (names.push(n), n), get: () => obj }, ASSETS: { fetch: () => new Response('asset') } };
  assert.equal((await worker.fetch(req('/api/count?e=online_ok', 'POST'), env)).status, 204);
  assert.deepEqual(names, ['stats']);
  const r = await (await worker.fetch(req('/api/stats'), env)).json();
  assert.equal(r.totals.online_ok, 1);
  assert.equal(r.days.length, 1);
});

test('ANALYTICS block: only on the hosted page, only known events', () => {
  assert.equal(A.trackUrl('https:', 'game_ai'), '/api/count?e=game_ai');
  assert.equal(A.trackUrl('http:', 'online_ok'), '/api/count?e=online_ok');
  assert.equal(A.trackUrl('file:', 'game_ai'), null);
  assert.equal(A.trackUrl('https:', 'game_online&x=1'), null);
  assert.equal(A.failEvent('nat'), 'online_fail');
  assert.equal(A.failEvent('noreply'), 'online_fail');
  for (const r of ['expired', 'nobody', 'closed', 'gone', 'noroom', 'roomexp']) assert.equal(A.failEvent(r), null, r);
  const tok = '0123456789abcdef0123456789abcdef';
  assert.deepEqual(A.beaconAttrs('https:', tok), { src: 'https://static.cloudflareinsights.com/beacon.min.js', data: JSON.stringify({ token: tok }) });
  assert.equal(A.beaconAttrs('file:', tok), null);
  assert.equal(A.beaconAttrs('https:', null), null);
  assert.equal(A.beaconAttrs('https:', 'short'), null);
});

test('index.html has no static beacon tag and no cookies', () => {
  assert.doesNotMatch(html, /<script[^>]+cloudflareinsights/);
  assert.doesNotMatch(html, /document\.cookie/);
  assert.match(html, /initServer\(\);\nloadBeacon\(\);/, 'beacon loaded after boot');
});
