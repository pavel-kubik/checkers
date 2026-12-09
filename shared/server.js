// Profile signing service. Pure functions of (env, request body) so they run
// under the Cloudflare Worker (src/worker.js) and under the local Node dev server/tests.
//
// env.PROFILE_SIGNING_JWK  - ECDSA P-256 private key (JWK JSON string), secret
// env.PROFILE_KID          - key id, bump when rotating (default "k1")
// env.PROFILE_PREV_JWK     - optional previous signing key during a rotation (T5.4): its JWK,
//                            the public part {kty,crv,x,y} is enough. Certs signed with it are
//                            accepted and re-signed with the current key on next use.
// env.PROFILE_PREV_KID     - key id of that previous key (ignored when equal to PROFILE_KID)
// env.PROFILES             - optional KV namespace: latest cert per player id
//                            (enables rollback protection + GET /api/profile)
// env.TURN_KEY_ID          - optional Cloudflare Realtime TURN key id
// env.TURN_KEY_API_TOKEN   - optional API token of that key, secret
//                            (both set -> GET /api/turn mints relay credentials)

import { importPriv, importPub, sign, verify, playerId } from './crypto.js';
import { variantOf } from './engine.js';
import { moveObj, resignObj, headerId, replay, MAX_PLIES } from './replay.js';
import { ratingOf, eloDelta, damping, rated, pairGame } from './elo.js';

export class ApiError extends Error {
  constructor(status, msg) { super(msg); this.status = status; }
}
const bad = (s, m) => { throw new ApiError(s, m); };

const NAME = /^[\p{L}\p{N} _.'-]{1,20}$/u;
const B64U = /^[A-Za-z0-9_-]{1,200}$/;
const MAX_SKEW_MS = 5 * 60 * 1000;
// Optional country on the profile: ISO 3166-1 alpha-2 (plus XK), shown as a flag.
const COUNTRY = /^[A-Z]{2}$/;
const country = c => {
  if (c === undefined || c === null || c === '') return undefined;
  if (typeof c !== 'string' || !COUNTRY.test(c)) bad(400, 'bad country');
  return c;
};

let cache = null;
async function keys(env) {
  if (!env.PROFILE_SIGNING_JWK) bad(503, 'server signing key not configured');
  const kid = env.PROFILE_KID || 'k1';
  const sig = [env.PROFILE_SIGNING_JWK, kid, env.PROFILE_PREV_JWK || '', env.PROFILE_PREV_KID || ''].join('\n');
  if (cache && cache.sig === sig) return cache;
  const jwk = JSON.parse(env.PROFILE_SIGNING_JWK);
  const pub = { x: jwk.x, y: jwk.y };
  cache = {
    sig,
    kid,
    pub,
    priv: await importPriv(jwk),
    pubKey: await importPub(pub),
    prev: await prevKey(env, kid),
  };
  return cache;
}

// Key rotation (T5.4): during the grace period the old key verifies only, never signs.
// Both PROFILE_PREV_JWK and PROFILE_PREV_KID must be set; a previous key id equal to the
// current one is ignored, so the secrets can be added in any order.
async function prevKey(env, kid) {
  if (!env.PROFILE_PREV_JWK || !env.PROFILE_PREV_KID || env.PROFILE_PREV_KID === kid) return null;
  let jwk;
  try { jwk = JSON.parse(env.PROFILE_PREV_JWK); } catch { bad(503, 'previous signing key is not valid JSON'); }
  const pub = { x: jwk && jwk.x, y: jwk && jwk.y };
  if (!B64U.test(pub.x || '') || !B64U.test(pub.y || '')) bad(503, 'previous signing key has no public part');
  return { kid: env.PROFILE_PREV_KID, pub, pubKey: await importPub(pub) };
}

async function issue(env, k, fields) {
  const body = { ...fields, v: 1, kid: k.kid, iat: Math.floor(Date.now() / 1000) };
  if (body.country === undefined) delete body.country;
  if (body.rating === undefined) delete body.rating;
  const cert = { body, sig: await sign(k.priv, body) };
  if (env.PROFILES) await env.PROFILES.put('p:' + body.id, JSON.stringify(cert));
  return cert;
}

async function checkCert(k, cert, what = 'cert') {
  if (!cert || typeof cert !== 'object' || !cert.body || typeof cert.sig !== 'string') bad(400, `bad ${what}`);
  const key = cert.body.kid === k.kid ? k.pubKey : k.prev && cert.body.kid === k.prev.kid ? k.prev.pubKey : null;
  if (!key) bad(401, `${what} signed with an unknown key`);
  if (!(await verify(key, cert.body, cert.sig))) bad(401, `${what} signature invalid`);
  return cert.body;
}

async function checkLatest(env, body) {
  if (!env.PROFILES) return;
  const cur = await env.PROFILES.get('p:' + body.id, 'json');
  if (cur && cur.body.seq > body.seq) bad(409, 'stale cert - a newer version exists');
}

// A profile moved to a new device (T5.3) keeps its id, but its stored cert names the new key.
// Any cert still carrying an older key of that id is retired: it cannot count games any more.
const sameKey = (a, b) => a.x === b.x && a.y === b.y;
async function checkKey(env, body, what) {
  if (!env.PROFILES) return;
  const cur = await env.PROFILES.get('p:' + body.id, 'json');
  if (cur && cur.body && !sameKey(cur.body.pub, body.pub)) bad(409, `${what} moved to another device`);
}

const pick = b => ({ id: b.id, pub: { x: b.pub.x, y: b.pub.y }, name: b.name, country: b.country, stats: { ...b.stats },
  rating: b.rating ? { ...b.rating } : undefined, seq: b.seq });
// Note: pick() leaves out "moved" and "last", so they only appear on the cert that set them.

// Elo (T5.2): both ratings are taken from the certs at the versions named in the game, so each
// side's change is computed from the same pre-game numbers whichever path counts it.
const SCORE = { w: 1, d: 0.5, l: 0 };
async function eloAfter(env, mine, theirs, vid, gid, outcome) {
  const n = await pairGame(env.PROFILES, mine.id, theirs.id, vid, gid);
  return eloDelta(ratingOf(mine, vid), ratingOf(theirs, vid), SCORE[outcome], damping(n));
}

export async function getKey(env) {
  const k = await keys(env);
  const out = { kid: k.kid, pub: k.pub, kv: !!env.PROFILES };
  if (k.prev) out.prev = { kid: k.prev.kid, pub: k.prev.pub };
  return out;
}

// Re-sign a cert with the current key, unchanged otherwise (same seq; kid and iat are new).
const resignCert = (env, k, b) => {
  const { v, kid, iat, ...fields } = b;
  return issue(env, k, fields);
};

// POST {cert} (T5.4) - brings a cert signed with an older server key onto the current key.
// With KV the stored cert is the truth: it is re-signed if needed and returned, so a profile
// whose cert outlived the grace period keeps its record. Without KV the cert itself must still
// verify (current or previous key). Nothing new is claimed, so no device proof is needed.
export async function refresh(env, req) {
  const k = await keys(env);
  const c = req && req.cert;
  if (!c || typeof c !== 'object' || !c.body || typeof c.body.id !== 'string' || !B64U.test(c.body.id)) bad(400, 'bad cert');
  if (env.PROFILES) {
    const cur = await env.PROFILES.get('p:' + c.body.id, 'json');
    if (cur && cur.body) return cur.body.kid === k.kid ? cur : resignCert(env, k, cur.body);
  }
  const me = await checkCert(k, c);
  return me.kid === k.kid ? c : resignCert(env, k, me);
}

export async function getProfile(env, id) {
  if (!env.PROFILES) bad(404, 'profile lookup not enabled');
  if (!B64U.test(id || '')) bad(400, 'bad id');
  const cur = await env.PROFILES.get('p:' + id, 'json');
  if (!cur) bad(404, 'unknown player');
  return cur;
}

// GET /api/whoami - the caller's country from Cloudflare's IP lookup, nothing else
// (no IP, nothing stored). Used to preselect the flag of a new profile.
// Cloudflare uses XX for unknown and T1 for Tor; both mean "no country".
// env.DEV_COUNTRY stands in for request.cf in the local dev server.
export function whoami(request, env = {}) {
  const c = (request && request.cf && request.cf.country) || env.DEV_COUNTRY;
  return { country: typeof c === 'string' && COUNTRY.test(c) && c !== 'XX' && c !== 'T1' ? c : null };
}

// POST {name, country?, pub:{x,y}, ts, proof} - proof = device signature over {op,name,country,pub,ts}
// (country left out of the signed object when absent, so older clients still work)
export async function register(env, req) {
  const k = await keys(env);
  const { name, pub, ts, proof } = req || {};
  if (typeof name !== 'string' || !NAME.test(name)) bad(400, 'bad name');
  const cc = country(req && req.country);
  if (!pub || !B64U.test(pub.x) || !B64U.test(pub.y)) bad(400, 'bad public key');
  if (typeof ts !== 'number' || Math.abs(Date.now() - ts) > MAX_SKEW_MS) bad(400, 'timestamp out of range');
  const dk = await importPub(pub).catch(() => bad(400, 'bad public key'));
  if (!(await verify(dk, { op: 'register', name, country: cc, pub: { x: pub.x, y: pub.y }, ts }, proof))) bad(401, 'bad proof');
  const id = await playerId(pub);
  if (env.PROFILES) {
    const cur = await env.PROFILES.get('p:' + id, 'json');
    if (cur && !sameKey(cur.body.pub, pub)) bad(409, 'this profile moved to another device');
    if (cur) return cur.body.kid === k.kid ? cur : resignCert(env, k, cur.body); // same device key - keep its history
  }
  return issue(env, k, { id, pub: { x: pub.x, y: pub.y }, name, country: cc, stats: { w: 0, l: 0, d: 0 }, seq: 0 });
}

// POST {cert, name, country?, proof} - proof = device signature over {op,id,seq,name,country}.
// Sets name and country together; no country removes the flag.
export async function rename(env, req) {
  const k = await keys(env);
  const me = await checkCert(k, req && req.cert);
  await checkLatest(env, me);
  await checkKey(env, me, 'this profile');
  const { name, proof } = req;
  if (typeof name !== 'string' || !NAME.test(name)) bad(400, 'bad name');
  const cc = country(req.country);
  const dk = await importPub(me.pub);
  if (!(await verify(dk, { op: 'rename', id: me.id, seq: me.seq, name, country: cc }, proof))) bad(401, 'bad proof');
  return issue(env, k, { ...pick(me), name, country: cc, seq: me.seq + 1 });
}

// ---------- profile transfer (T5.3) ----------
// The old device signs a short-lived transfer request {op:'transfer', id, seq, exp} with its key
// and shows it as a QR link. The new device posts it with its own public key and a proof
// {op:'claim', id, seq, pub, ts} signed by that key. The server issues a cert with the same id,
// name, country, stats and ratings for the new key (seq + 1), which retires the old key:
// - the request is bound to the stored seq, so it works once (seq moves on) and not after a game;
// - register / rename / result / replay refuse certs and keys of that id other than the new one.
// The request is a bearer token until it expires: whoever opens the QR link first gets the profile.
export const TRANSFER_TTL = 10 * 60;        // seconds a transfer QR stays valid
export async function transfer(env, req) {
  const k = await keys(env);
  if (!env.PROFILES) bad(404, 'profile transfer not enabled');
  const { req: T, sig, pub, ts, proof } = req || {};
  if (!T || T.op !== 'transfer' || typeof T.id !== 'string' || !B64U.test(T.id) || !Number.isInteger(T.seq) ||
    !Number.isInteger(T.exp) || Object.keys(T).length !== 4 || typeof sig !== 'string') bad(400, 'bad transfer request');
  const now = Math.floor(Date.now() / 1000);
  if (T.exp < now) bad(410, 'transfer code expired - show a new one on the old device');
  if (T.exp > now + TRANSFER_TTL + 60) bad(400, 'bad transfer request');
  const cur = await env.PROFILES.get('p:' + T.id, 'json');
  if (!cur) bad(404, 'unknown player');
  const old = await checkCert(k, cur, 'stored cert');
  if (old.seq !== T.seq) bad(409, 'transfer code already used or the profile changed - show a new one');
  if (!(await verify(await importPub(old.pub), T, sig))) bad(401, 'transfer request signature invalid');
  if (!pub || !B64U.test(pub.x) || !B64U.test(pub.y)) bad(400, 'bad public key');
  if (sameKey(pub, old.pub)) bad(409, 'already on this device');
  if (typeof ts !== 'number' || Math.abs(Date.now() - ts) > MAX_SKEW_MS) bad(400, 'timestamp out of range');
  const dk = await importPub(pub).catch(() => bad(400, 'bad public key'));
  const np = { x: pub.x, y: pub.y };
  if (!(await verify(dk, { op: 'claim', id: T.id, seq: T.seq, pub: np, ts }, proof))) bad(401, 'bad proof');
  const body = pick(old);
  return issue(env, k, { ...body, pub: np, seq: old.seq + 1, moved: now });
}

// POST {cert, opp, result, sigs:{red,white}}
// result = {v:1, gid, red:{id,seq}, white:{id,seq}, winner:'red'|'white'|'draw', plies, moves, variant?}
// variant is a rule variant id from shared/engine.js; English checkers results leave it out.
// Both players sign the identical result with their device keys. The submitter's
// cert must be at exactly the seq named in the result, so one result can move a
// profile forward by one step only (no replay, no double counting).
export async function result(env, req) {
  const k = await keys(env);
  const { cert, opp, result: R, sigs } = req || {};
  const me = await checkCert(k, cert);
  const op = await checkCert(k, opp, 'opponent cert');
  await checkLatest(env, me);
  await checkKey(env, me, 'this profile');
  await checkKey(env, op, 'opponent profile');

  if (!R || R.v !== 1 || typeof R.gid !== 'string' || !B64U.test(R.gid)) bad(400, 'bad result');
  if (!['red', 'white', 'draw'].includes(R.winner)) bad(400, 'bad winner');
  if (!Number.isInteger(R.plies) || R.plies < 0 || typeof R.moves !== 'string') bad(400, 'bad result');
  // Only non-English variants are named, so each result has one signed form.
  if ('variant' in R && !(typeof R.variant === 'string' && R.variant && R.variant !== 'english' && variantOf(R.variant))) bad(400, 'bad variant');
  for (const c of ['red', 'white']) {
    if (!R[c] || typeof R[c].id !== 'string' || !Number.isInteger(R[c].seq)) bad(400, 'bad seat');
  }
  const color = R.red.id === me.id ? 'red' : R.white.id === me.id ? 'white' : bad(403, 'not a player in this game');
  const other = color === 'red' ? 'white' : 'red';
  if (me.id === op.id || R.red.id === R.white.id) bad(403, 'cannot play against yourself');
  if (R[other].id !== op.id) bad(403, 'opponent cert does not match result');
  if (R[color].seq !== me.seq) bad(409, 'result is for another version of this profile');
  if (R[other].seq !== op.seq) bad(409, 'opponent cert is another version than the result');

  if (!sigs || !(await verify(await importPub(me.pub), R, sigs[color]))) bad(401, 'your signature is invalid');
  if (!(await verify(await importPub(op.pub), R, sigs[other]))) bad(401, 'opponent signature is invalid');

  const stats = { ...me.stats }, out = R.winner === 'draw' ? 'd' : R.winner === color ? 'w' : 'l';
  stats[out]++;
  const vid = R.variant || 'english';
  const rating = rated(me, vid, await eloAfter(env, me, op, vid, R.gid, out));
  return issue(env, k, { ...pick(me), stats, rating, seq: me.seq + 1, last: R.gid });
}

// POST {cert, opp, game, moves:[{path, sig}], resign?:{n, side, sig}} (T5.1)
// game = gameHeader() from shared/replay.js: {v:1, op:'game', gid, red:{id,seq}, white:{id,seq}, variant?}.
// Every move is signed by its mover over moveObj(sha(canon(game)), n, path); a resignation by the
// resigning side over resignObj(..., n, side). The server checks every signature, replays the moves
// with shared/engine.js and counts the result when the game ended on the board or by resignation,
// so the winner's result counts even if the loser never signs it.
// The submitter's cert must be at exactly the seq named in the header (one step per game, as in
// /api/result). With KV the opponent's stored cert gets the result too - only if it is still at
// the header's seq, so a game already counted through /api/result is never counted twice.
const SIDES = ['red', 'white'];
export async function replayResult(env, req) {
  const k = await keys(env);
  const { cert, opp, game: H, moves, resign } = req || {};
  const me = await checkCert(k, cert);
  const op = await checkCert(k, opp, 'opponent cert');
  await checkLatest(env, me);
  await checkKey(env, me, 'this profile');
  await checkKey(env, op, 'opponent profile');

  if (!H || typeof H !== 'object' || H.v !== 1 || H.op !== 'game' || typeof H.gid !== 'string' || !B64U.test(H.gid)) bad(400, 'bad game');
  if (Object.keys(H).some((x) => !['v', 'op', 'gid', 'red', 'white', 'variant'].includes(x))) bad(400, 'bad game');
  if ('variant' in H && !(typeof H.variant === 'string' && H.variant && H.variant !== 'english' && variantOf(H.variant))) bad(400, 'bad variant');
  const v = variantOf(H.variant);
  for (const c of SIDES) {
    if (!H[c] || typeof H[c].id !== 'string' || !Number.isInteger(H[c].seq) || Object.keys(H[c]).length !== 2) bad(400, 'bad seat');
  }
  const color = H.red.id === me.id ? 'red' : H.white.id === me.id ? 'white' : bad(403, 'not a player in this game');
  const other = color === 'red' ? 'white' : 'red';
  if (me.id === op.id || H.red.id === H.white.id) bad(403, 'cannot play against yourself');
  if (H[other].id !== op.id) bad(403, 'opponent cert does not match game');
  if (H[color].seq !== me.seq) bad(409, 'game is for another version of this profile');
  if (H[other].seq !== op.seq) bad(409, 'opponent cert is another version than the game');

  const cells = v.size * v.size;
  const okPath = (p) => Array.isArray(p) && p.length >= 2 && p.length <= 40 && p.every((x) => Number.isInteger(x) && x >= 0 && x < cells);
  if (!Array.isArray(moves) || moves.length > MAX_PLIES || !moves.every((m) => m && okPath(m.path) && typeof m.sig === 'string')) bad(400, 'bad moves');
  if (resign !== undefined && (!resign || !SIDES.includes(resign.side) || !Number.isInteger(resign.n) ||
    resign.n < 0 || resign.n > moves.length || typeof resign.sig !== 'string')) bad(400, 'bad resignation');
  // A resignation ends the game where it was made; moves sent after it do not count.
  const played = resign ? moves.slice(0, resign.n) : moves;

  const hid = await headerId(H);
  const pubs = { [color]: await importPub(me.pub), [other]: await importPub(op.pub) };
  let turn = v.first;
  for (let n = 0; n < played.length; n++, turn = -turn) {
    if (!(await verify(pubs[turn === 1 ? 'red' : 'white'], moveObj(hid, n, played[n].path), played[n].sig))) bad(401, `move ${n + 1} signature invalid`);
  }
  const r = replay(played.map((m) => m.path), v);
  if (!r.ok) bad(400, `illegal move ${r.at + 1}`);
  let winner;
  if (r.over) winner = r.over.winner;
  else if (resign) {
    if (!(await verify(pubs[resign.side], resignObj(hid, resign.n, resign.side), resign.sig))) bad(401, 'resignation signature invalid');
    winner = resign.side === 'red' ? -1 : 1;
  } else bad(409, 'game not finished');

  const outcome = (c) => winner === 0 ? 'd' : (winner === 1) === (c === 'red') ? 'w' : 'l';
  const vid = v.id;
  if (env.PROFILES) {
    const cur = await env.PROFILES.get('p:' + op.id, 'json');
    const base = cur && cur.body && cur.body.id === op.id ? cur.body : op;
    if (base.seq === H[other].seq) {
      const st = { ...base.stats }; st[outcome(other)]++;
      const rt = rated(base, vid, await eloAfter(env, base, me, vid, H.gid, outcome(other)));
      await issue(env, k, { ...pick(base), stats: st, rating: rt, seq: base.seq + 1, last: H.gid });
    }
  }
  const stats = { ...me.stats }; stats[outcome(color)]++;
  const rating = rated(me, vid, await eloAfter(env, me, op, vid, H.gid, outcome(color)));
  return issue(env, k, { ...pick(me), stats, rating, seq: me.seq + 1, last: H.gid });
}

// ---------- TURN relay credentials ----------
// Players behind symmetric NAT can't connect with STUN alone. GET /api/turn mints
// short-lived Cloudflare Realtime TURN credentials; the long-term key never leaves
// the server. Without the two secrets the endpoint is 404 and clients stay STUN-only.
export const TURN_TTL = 6 * 3600;           // credential lifetime, longer than any game
export const TURN_LIMIT = 20;               // requests per IP per window
export const TURN_WINDOW = 600;             // seconds
const TURN_API = 'https://rtc.live.cloudflare.com/v1/turn/keys/';

// Port 53 URLs are blocked by browsers and only cause timeouts (Cloudflare docs).
const port53 = u => /:53(\?|$)/.test(u);
export function cleanIceServers(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const s of list) {
    if (!s || typeof s !== 'object') continue;
    const urls = (Array.isArray(s.urls) ? s.urls : [s.urls])
      .filter(u => typeof u === 'string' && /^(stun|turns?):/.test(u) && !port53(u));
    if (!urls.length) continue;
    const e = { urls };
    if (typeof s.username === 'string') e.username = s.username;
    if (typeof s.credential === 'string') e.credential = s.credential;
    out.push(e);
  }
  return out;
}

// Simple fixed-window counter in KV. KV is eventually consistent, so a burst
// across edge locations can slip a little over the limit - fine for abuse control.
// The IP is stored only as a truncated hash and expires with the window.
async function turnRateLimit(env, ip, now = Date.now()) {
  if (!env.PROFILES) return;
  const win = Math.floor(now / 1000 / TURN_WINDOW);
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode('turn|' + (ip || '?'))));
  const key = 'rl:turn:' + [...h.slice(0, 12)].map(b => b.toString(16).padStart(2, '0')).join('') + ':' + win;
  const n = Number(await env.PROFILES.get(key)) || 0;
  if (n >= TURN_LIMIT) bad(429, 'too many relay requests - try again in a few minutes');
  await env.PROFILES.put(key, String(n + 1), { expirationTtl: TURN_WINDOW * 2 });
}

export async function turn(env, ip, fetchFn = fetch) {
  if (!env.TURN_KEY_ID || !env.TURN_KEY_API_TOKEN) bad(404, 'relay not configured');
  await turnRateLimit(env, ip);
  let r;
  try {
    r = await fetchFn(TURN_API + encodeURIComponent(env.TURN_KEY_ID) + '/credentials/generate-ice-servers', {
      method: 'POST',
      headers: { authorization: 'Bearer ' + env.TURN_KEY_API_TOKEN, 'content-type': 'application/json' },
      body: JSON.stringify({ ttl: TURN_TTL }),
    });
  } catch { bad(502, 'relay service unreachable'); }
  if (!r.ok) bad(502, 'relay service error ' + r.status);
  const j = await r.json().catch(() => null);
  const iceServers = cleanIceServers(j && j.iceServers);
  if (!iceServers.some(s => s.urls.some(u => u.startsWith('turn')))) bad(502, 'relay service returned no TURN servers');
  return { iceServers, ttl: TURN_TTL };
}

// Router shared by the Worker and the dev server.
export async function handle(request, env) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/^\/api\/?/, '');
  const json = (o, status = 200) => new Response(JSON.stringify(o), {
    status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  });
  try {
    if (request.method === 'GET' && path === 'key') return json(await getKey(env));
    if (request.method === 'GET' && path === 'whoami') return json(whoami(request, env));
    if (request.method === 'GET' && path === 'turn') return json(await turn(env, request.headers.get('cf-connecting-ip')));
    if (request.method === 'GET' && path === 'profile') return json(await getProfile(env, url.searchParams.get('id')));
    if (request.method === 'POST' && ['register', 'rename', 'result', 'replay', 'transfer', 'refresh'].includes(path)) {
      const text = await request.text();
      // A signed move list is about 120 bytes per move.
      if (text.length > (path === 'replay' ? 196608 : 16384)) bad(413, 'body too large');
      let body; try { body = JSON.parse(text); } catch { bad(400, 'bad json'); }
      const fn = { register, rename, result, replay: replayResult, transfer, refresh }[path];
      return json(await fn(env, body));
    }
    return json({ error: 'not found' }, 404);
  } catch (e) {
    return json({ error: e instanceof ApiError ? e.message : 'internal error' }, e.status || 500);
  }
}
