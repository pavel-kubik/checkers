// Cloudflare Worker entry: /api/* goes to the profile signing service,
// /api/match to the matchmaking Durable Object, everything else is served
// from static assets (public/).
import { handle } from '../shared/server.js';
import { Matchmaker, matchRoute, rejoinParams } from '../shared/match.js';

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (pathname === '/api/match') return matchRoute(request, env);
    if (pathname === '/api' || pathname.startsWith('/api/')) return handle(request, env);
    return env.ASSETS.fetch(request);
  },
};

// One instance (named "lobby") pairs players and relays the WebRTC offer / answer.
// State lives in memory while sockets are open; nothing is written to storage.
export class MatchLobby {
  constructor(state, env) { this.state = state; this.env = env; this.mm = new Matchmaker(); }

  async fetch(request) {
    const url = new URL(request.url);
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    server.accept();
    server.addEventListener('message', e => this.mm.message(server, typeof e.data === 'string' ? e.data : ''));
    server.addEventListener('close', () => { this.mm.close(server); try { server.close(1000, 'bye'); } catch {} });
    server.addEventListener('error', () => this.mm.close(server));
    const a = url.searchParams.get('a'), q = url.searchParams;
    this.mm.connect(server, a, a === 'rejoin' ? rejoinParams(q.get('gid'), q.get('side'), q.get('host')) : q.get('code'));
    return new Response(null, { status: 101, webSocket: client });
  }
}
