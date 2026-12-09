// Quick match and room codes. One Durable Object (src/worker.js -> MatchLobby) holds a
// Matchmaker: a queue of players looking for a random opponent and short-lived rooms
// for "Play a friend". It only pairs two sockets, assigns colours and relays the
// WebRTC offer / answer; the game itself runs peer-to-peer and the clients close the
// socket once connected. Nothing is stored: state lives in memory while sockets are open.
//
// GET /api/match?a=queue[&v=russian] join the random-opponent queue for that rule variant
//                                   (missing = english); only players of the same variant are paired
// GET /api/match?a=room             create a room, server replies {t:'room', code, exp}
// GET /api/match?a=join&code=ABCDE  join that room
// GET /api/match?a=rejoin&gid=G&side=1|-1&host=1|0
//                                   reconnect a dropped game: waits for the other player
//                                   of game G (opposite side); the original host offers again
// (all three are WebSocket upgrades)
//
// Server -> client messages:
//   {t:'queued'}                         waiting in the queue (or for the rejoining partner)
//   {t:'room', code, exp}                room created (exp = ms timestamp)
//   {t:'paired', role:'host'|'guest', side:1|-1}   host makes the WebRTC offer; side 1 = red
//   {t:'sig', data}                      offer / answer from the partner
//   {t:'gone'}                           partner left before you connected
//   {t:'error', e:'noroom'|'expired'|'full'|'bad'}  then the socket is closed
//                                        (expired = room or rejoin wait older than ROOM_TTL)
// Client -> server: {t:'sig', data} only (data = string, max SIG_MAX chars).

export const ROOM_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ'; // no I, L, O (look like 1 and 0)
export const ROOM_LEN = 5;
export const ROOM_TTL = 10 * 60 * 1000;
export const SIG_MAX = 8192;
const ROOM_RE = new RegExp(`^[${ROOM_ALPHABET}]{${ROOM_LEN}}$`);
const GID_RE = /^[A-Za-z0-9_-]{8,64}$/;

// Parameters of a rejoin request, or null when malformed.
export function rejoinParams(gid, side, host) {
  const s = Number(side);
  if (!GID_RE.test(String(gid || '')) || (s !== 1 && s !== -1) || !['0', '1'].includes(String(host))) return null;
  return { gid: String(gid), side: s, host: String(host) === '1' };
}

// Room codes from links are upper-cased; anything else is rejected.
export function roomCode(s) {
  const c = String(s || '').trim().toUpperCase();
  return ROOM_RE.test(c) ? c : null;
}

// Queue key of a rule variant id: a short lower-case id, anything else means English.
// Ids are not checked against the engine so a newer page's variant only meets newer pages.
export const queueVariant = (v) => (/^[a-z]{1,16}$/.test(String(v || '')) ? String(v) : 'english');

export function newRoomCode(rnd = Math.random) {
  let s = '';
  for (let i = 0; i < ROOM_LEN; i++) s += ROOM_ALPHABET[Math.floor(rnd() * ROOM_ALPHABET.length)];
  return s;
}

const send = (s, o) => { try { s.send(JSON.stringify(o)); } catch {} };
const shut = (s, code = 1000, why = '') => { try { s.close(code, why); } catch {} };

export class Matchmaker {
  constructor({ now = () => Date.now(), rnd = Math.random } = {}) {
    this.now = now; this.rnd = rnd;
    this.queue = [];            // sockets waiting for a random opponent (oldest first)
    this.queueVar = new Map();  // queued socket -> rule variant it wants
    this.rooms = new Map();     // code -> {owner, exp}
    this.partner = new Map();   // socket -> paired socket
    this.roomOf = new Map();    // owner socket -> code
    this.rejoins = new Map();   // game id -> {sock, side, host, exp}: first player back after a drop
    this.rejoinOf = new Map();  // waiting socket -> game id
  }

  // Drop expired rooms and tell their owners.
  sweep() {
    const t = this.now();
    for (const [code, r] of this.rooms) {
      if (r.exp > t) continue;
      this.rooms.delete(code); this.roomOf.delete(r.owner);
      send(r.owner, { t: 'error', e: 'expired' }); shut(r.owner, 1000, 'expired');
    }
    for (const [gid, w] of this.rejoins) {
      if (w.exp > t) continue;
      this.rejoins.delete(gid); this.rejoinOf.delete(w.sock);
      send(w.sock, { t: 'error', e: 'expired' }); shut(w.sock, 1000, 'expired');
    }
  }

  // Both players of a dropped game are back: keep their colours and roles.
  repair(host, guest, hostSide) {
    this.partner.set(host, guest); this.partner.set(guest, host);
    send(host, { t: 'paired', role: 'host', side: hostSide });
    send(guest, { t: 'paired', role: 'guest', side: -hostSide });
  }

  rejoin(sock, p) {
    if (!p) { send(sock, { t: 'error', e: 'bad' }); shut(sock, 1008, 'bad rejoin'); return; }
    const w = this.rejoins.get(p.gid);
    if (w && w.side === -p.side && w.host !== p.host) {
      this.rejoins.delete(p.gid); this.rejoinOf.delete(w.sock);
      if (p.host) this.repair(sock, w.sock, p.side); else this.repair(w.sock, sock, w.side);
      return;
    }
    // Nobody waiting, or the same seat again (e.g. a reload): this socket waits.
    if (w && w.side === p.side) { this.rejoinOf.delete(w.sock); shut(w.sock, 1000, 'replaced'); }
    else if (w) { send(sock, { t: 'error', e: 'bad' }); shut(sock, 1008, 'seat mismatch'); return; }
    this.rejoins.set(p.gid, { sock, side: p.side, host: p.host, exp: this.now() + ROOM_TTL });
    this.rejoinOf.set(sock, p.gid);
    send(sock, { t: 'queued' });
  }

  pair(a, b) {
    this.partner.set(a, b); this.partner.set(b, a);
    const side = this.rnd() < 0.5 ? 1 : -1;
    send(a, { t: 'paired', role: 'host', side });
    send(b, { t: 'paired', role: 'guest', side: -side });
  }

  // action: 'queue' | 'room' | 'join' | 'rejoin' (code = rejoinParams(...) for rejoin)
  // variant: rule variant id for the queue (see queueVariant)
  connect(sock, action, code, variant) {
    this.sweep();
    if (action === 'rejoin') { this.rejoin(sock, code); return; }
    if (action === 'queue') {
      const v = queueVariant(variant), i = this.queue.findIndex((s) => this.queueVar.get(s) === v);
      if (i >= 0) { const [other] = this.queue.splice(i, 1); this.queueVar.delete(other); this.pair(other, sock); }
      else { this.queue.push(sock); this.queueVar.set(sock, v); send(sock, { t: 'queued' }); }
      return;
    }
    if (action === 'room') {
      let c; do c = newRoomCode(this.rnd); while (this.rooms.has(c));
      const exp = this.now() + ROOM_TTL;
      this.rooms.set(c, { owner: sock, exp }); this.roomOf.set(sock, c);
      send(sock, { t: 'room', code: c, exp });
      return;
    }
    if (action === 'join') {
      const c = roomCode(code), r = c && this.rooms.get(c);
      if (!r) { send(sock, { t: 'error', e: c ? 'noroom' : 'bad' }); shut(sock, 1000, 'noroom'); return; }
      this.rooms.delete(c); this.roomOf.delete(r.owner);
      this.pair(r.owner, sock); // room creator makes the offer
      return;
    }
    send(sock, { t: 'error', e: 'bad' }); shut(sock, 1008, 'bad action');
  }

  message(sock, text) {
    const to = this.partner.get(sock);
    if (!to || typeof text !== 'string' || text.length > SIG_MAX + 64) return;
    let m; try { m = JSON.parse(text); } catch { return; }
    if (!m || m.t !== 'sig' || typeof m.data !== 'string' || m.data.length > SIG_MAX) return;
    send(to, { t: 'sig', data: m.data });
  }

  close(sock) {
    const i = this.queue.indexOf(sock);
    if (i >= 0) this.queue.splice(i, 1);
    this.queueVar.delete(sock);
    const c = this.roomOf.get(sock);
    if (c) { this.rooms.delete(c); this.roomOf.delete(sock); }
    const g = this.rejoinOf.get(sock);
    if (g) { this.rejoinOf.delete(sock); if (this.rejoins.get(g)?.sock === sock) this.rejoins.delete(g); }
    const p = this.partner.get(sock);
    if (p) {
      this.partner.delete(sock); this.partner.delete(p);
      send(p, { t: 'gone' });
    }
  }

  stats() { return { queue: this.queue.length, rooms: this.rooms.size, pairs: this.partner.size / 2 }; }
}

// ---------- Worker side ----------
export const MATCH_LIMIT = 30;    // queue joins + room creations per IP per window
export const MATCH_WINDOW = 600;  // seconds

// Fixed-window counter in KV under a hashed, expiring key (same scheme as /api/turn).
export async function matchRateLimit(kv, ip, now = Date.now()) {
  if (!kv) return true;
  const win = Math.floor(now / 1000 / MATCH_WINDOW);
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode('match|' + (ip || '?'))));
  const key = 'rl:match:' + [...h.slice(0, 12)].map(b => b.toString(16).padStart(2, '0')).join('') + ':' + win;
  const n = Number(await kv.get(key)) || 0;
  if (n >= MATCH_LIMIT) return false;
  await kv.put(key, String(n + 1), { expirationTtl: MATCH_WINDOW * 2 });
  return true;
}

const jsonRes = (o, status) => new Response(JSON.stringify(o), {
  status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
});

// GET /api/match - validate, rate limit, then hand the upgrade to the single lobby object.
export async function matchRoute(request, env) {
  if (!env.MATCH) return jsonRes({ error: 'matchmaking not configured' }, 404);
  if ((request.headers.get('upgrade') || '').toLowerCase() !== 'websocket') return jsonRes({ error: 'expected websocket' }, 426);
  const url = new URL(request.url), a = url.searchParams.get('a');
  if (!['queue', 'room', 'join', 'rejoin'].includes(a)) return jsonRes({ error: 'bad action' }, 400);
  if (a === 'join' && !roomCode(url.searchParams.get('code'))) return jsonRes({ error: 'bad room code' }, 400);
  if (a === 'rejoin' && !rejoinParams(url.searchParams.get('gid'), url.searchParams.get('side'), url.searchParams.get('host'))) return jsonRes({ error: 'bad rejoin' }, 400);
  if (a !== 'join' && !(await matchRateLimit(env.PROFILES, request.headers.get('cf-connecting-ip')))) {
    return jsonRes({ error: 'too many requests - try again in a few minutes' }, 429);
  }
  const stub = env.MATCH.get(env.MATCH.idFromName('lobby'));
  return stub.fetch(request);
}
