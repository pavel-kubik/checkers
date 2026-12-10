// Cloudflare Worker entry: /api/* goes to the profile signing service,
// /api/match to the matchmaking Durable Object, /api/count, /api/stats and
// /api/config to the usage counters, /.well-known/assetlinks.json to the Android app
// Digital Asset Links (no such file in public/, so it reaches the Worker), everything else is served from static assets (public/).
import { handle } from '../shared/server.js';
import { Matchmaker, matchRoute, rejoinParams } from '../shared/match.js';
import { Counter, isStatsPath, statsRoute } from '../shared/stats.js';
import { ASSETLINKS_PATH, assetLinksRoute } from '../shared/assetlinks.js';

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (pathname === ASSETLINKS_PATH) return assetLinksRoute(request, env);
    if (pathname === '/api/match') return matchRoute(request, env);
    if (isStatsPath(pathname)) return statsRoute(request, env);
    if (pathname === '/api' || pathname.startsWith('/api/')) return handle(request, env);
    return env.ASSETS.fetch(request);
  },
};

// One instance (named "lobby") pairs players and relays the WebRTC offer / answer.
// State lives in memory while sockets are open; nothing is written to storage.
// A second instance (named "stats") keeps the daily usage counters (shared/stats.js)
// in its SQLite storage.
export class MatchLobby {
  constructor(state, env) { this.state = state; this.env = env; this.mm = new Matchmaker(); this.counter = null; }

  async fetch(request) {
    const url = new URL(request.url);
    if (isStatsPath(url.pathname)) return (this.counter ||= new Counter(this.state.storage)).fetch(request);
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    server.accept();
    server.addEventListener('message', e => this.mm.message(server, typeof e.data === 'string' ? e.data : ''));
    server.addEventListener('close', () => { this.mm.close(server); try { server.close(1000, 'bye'); } catch {} });
    server.addEventListener('error', () => this.mm.close(server));
    const a = url.searchParams.get('a'), q = url.searchParams;
    this.mm.connect(server, a, a === 'rejoin' ? rejoinParams(q.get('gid'), q.get('side'), q.get('host')) : q.get('code'), q.get('v'));
    return new Response(null, { status: 101, webSocket: client });
  }
}
