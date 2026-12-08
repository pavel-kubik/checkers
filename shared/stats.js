// Privacy-friendly usage counters (T3.2). The page sends a bare event name; the server
// adds 1 to that event's counter for the current UTC day. Nothing else is recorded:
// no IP, no profile id, no cookie, no user agent. The per-IP abuse limit lives only in
// memory (hashed key, cleared every window) and is never written to storage.
//
// POST /api/count?e=<event>   204 (also for an unknown event: nothing to learn from it)
// GET  /api/stats?days=30     {days:[{date:'YYYY-MM-DD', counts:{event:n}}], totals:{event:n}}
// GET  /api/config            {beacon: <Cloudflare Web Analytics token> | null}
//
// Counters are kept by the MatchLobby Durable Object (instance "stats", SQLite storage),
// because KV allows only 1,000 writes a day on the Free plan.

export const EVENTS = ['game_local', 'game_ai', 'game_online', 'online_ok', 'online_fail'];
export const KEEP_DAYS = 90;
export const MAX_DAYS = 90;
export const IP_LIMIT = 60;            // events per IP per window
export const IP_WINDOW = 10 * 60 * 1000;
const BEACON_TOKEN = /^[0-9a-f]{32}$/i;

export const dayKey = (now) => 'd:' + new Date(now).toISOString().slice(0, 10);

export class Counter {
  // storage: get(key), put(key, value), delete(key), list({prefix}) -> Map (Durable Object API)
  constructor(storage, { now = () => Date.now() } = {}) {
    this.storage = storage; this.now = now;
    this.ips = new Map(); this.win = -1;
  }

  // In-memory fixed window per IP; the map is dropped when the window changes.
  allow(ip) {
    const w = Math.floor(this.now() / IP_WINDOW);
    if (w !== this.win) { this.win = w; this.ips.clear(); }
    const k = String(ip || '?'), n = this.ips.get(k) || 0;
    if (n >= IP_LIMIT) return false;
    this.ips.set(k, n + 1);
    return true;
  }

  async add(event, ip) {
    if (!EVENTS.includes(event) || !this.allow(ip)) return false;
    const key = dayKey(this.now());
    const day = (await this.storage.get(key)) || null;
    const counts = day || {};
    counts[event] = (counts[event] || 0) + 1;
    await this.storage.put(key, counts);
    if (!day) await this.prune();
    return true;
  }

  // Runs once per new day: drops days older than KEEP_DAYS.
  async prune() {
    const oldest = dayKey(this.now() - (KEEP_DAYS - 1) * 86400000);
    const all = await this.storage.list({ prefix: 'd:' });
    for (const k of all.keys()) if (k < oldest) await this.storage.delete(k);
  }

  async report(days = 30) {
    const n = Math.min(MAX_DAYS, Math.max(1, Math.floor(Number(days)) || 30));
    const from = dayKey(this.now() - (n - 1) * 86400000);
    const all = await this.storage.list({ prefix: 'd:' });
    const out = [], totals = Object.fromEntries(EVENTS.map(e => [e, 0]));
    for (const [k, counts] of [...all.entries()].sort((a, b) => a[0] < b[0] ? 1 : -1)) {
      if (k < from) continue;
      out.push({ date: k.slice(2), counts });
      for (const e of EVENTS) totals[e] += counts[e] || 0;
    }
    return { days: out, totals };
  }

  // Requests forwarded by statsRoute (already validated).
  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === '/api/count') {
      await this.add(url.searchParams.get('e'), request.headers.get('cf-connecting-ip'));
      return new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } });
    }
    return jsonRes(await this.report(url.searchParams.get('days')), 200);
  }
}

const jsonRes = (o, status) => new Response(JSON.stringify(o), {
  status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
});

export const isStatsPath = (p) => p === '/api/count' || p === '/api/stats' || p === '/api/config';

// Worker side: validate, then hand counting to the "stats" Durable Object instance
// (or to `counter` when given, as in the local dev server).
export async function statsRoute(request, env = {}, counter = null) {
  const url = new URL(request.url), p = url.pathname;
  if (p === '/api/config') {
    if (request.method !== 'GET') return jsonRes({ error: 'method not allowed' }, 405);
    const t = String(env.CF_BEACON_TOKEN || '').trim();
    return jsonRes({ beacon: BEACON_TOKEN.test(t) ? t : null }, 200);
  }
  const want = p === '/api/count' ? 'POST' : 'GET';
  if (request.method !== want) return jsonRes({ error: 'method not allowed' }, 405);
  if (p === '/api/count' && !EVENTS.includes(url.searchParams.get('e'))) {
    return new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } });
  }
  if (counter) return counter.fetch(request);
  if (!env.MATCH) return jsonRes({ error: 'stats not configured' }, 404);
  return env.MATCH.get(env.MATCH.idFromName('stats')).fetch(request);
}
