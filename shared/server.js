// Profile signing service. Pure functions of (env, request body) so they run
// under the Cloudflare Worker (src/worker.js) and under the local Node dev server/tests.
//
// env.PROFILE_SIGNING_JWK  - ECDSA P-256 private key (JWK JSON string), secret
// env.PROFILE_KID          - key id, bump when rotating (default "k1")
// env.PROFILES             - optional KV namespace: latest cert per player id
//                            (enables rollback protection + GET /api/profile)

import { importPriv, importPub, sign, verify, playerId } from './crypto.js';

export class ApiError extends Error {
  constructor(status, msg) { super(msg); this.status = status; }
}
const bad = (s, m) => { throw new ApiError(s, m); };

const NAME = /^[\p{L}\p{N} _.'-]{1,20}$/u;
const B64U = /^[A-Za-z0-9_-]{1,200}$/;
const MAX_SKEW_MS = 5 * 60 * 1000;

let cache = null;
async function keys(env) {
  if (!env.PROFILE_SIGNING_JWK) bad(503, 'server signing key not configured');
  if (cache && cache.raw === env.PROFILE_SIGNING_JWK) return cache;
  const jwk = JSON.parse(env.PROFILE_SIGNING_JWK);
  const pub = { x: jwk.x, y: jwk.y };
  cache = {
    raw: env.PROFILE_SIGNING_JWK,
    kid: env.PROFILE_KID || 'k1',
    pub,
    priv: await importPriv(jwk),
    pubKey: await importPub(pub),
  };
  return cache;
}

async function issue(env, k, fields) {
  const body = { ...fields, v: 1, kid: k.kid, iat: Math.floor(Date.now() / 1000) };
  const cert = { body, sig: await sign(k.priv, body) };
  if (env.PROFILES) await env.PROFILES.put('p:' + body.id, JSON.stringify(cert));
  return cert;
}

async function checkCert(k, cert, what = 'cert') {
  if (!cert || typeof cert !== 'object' || !cert.body || typeof cert.sig !== 'string') bad(400, `bad ${what}`);
  if (cert.body.kid !== k.kid) bad(401, `${what} signed with an unknown key`);
  if (!(await verify(k.pubKey, cert.body, cert.sig))) bad(401, `${what} signature invalid`);
  return cert.body;
}

async function checkLatest(env, body) {
  if (!env.PROFILES) return;
  const cur = await env.PROFILES.get('p:' + body.id, 'json');
  if (cur && cur.body.seq > body.seq) bad(409, 'stale cert - a newer version exists');
}

const pick = b => ({ id: b.id, pub: { x: b.pub.x, y: b.pub.y }, name: b.name, stats: { ...b.stats }, seq: b.seq });

export async function getKey(env) {
  const k = await keys(env);
  return { kid: k.kid, pub: k.pub, kv: !!env.PROFILES };
}

export async function getProfile(env, id) {
  if (!env.PROFILES) bad(404, 'profile lookup not enabled');
  if (!B64U.test(id || '')) bad(400, 'bad id');
  const cur = await env.PROFILES.get('p:' + id, 'json');
  if (!cur) bad(404, 'unknown player');
  return cur;
}

// POST {name, pub:{x,y}, ts, proof} - proof = device signature over {op,name,pub,ts}
export async function register(env, req) {
  const k = await keys(env);
  const { name, pub, ts, proof } = req || {};
  if (typeof name !== 'string' || !NAME.test(name)) bad(400, 'bad name');
  if (!pub || !B64U.test(pub.x) || !B64U.test(pub.y)) bad(400, 'bad public key');
  if (typeof ts !== 'number' || Math.abs(Date.now() - ts) > MAX_SKEW_MS) bad(400, 'timestamp out of range');
  const dk = await importPub(pub).catch(() => bad(400, 'bad public key'));
  if (!(await verify(dk, { op: 'register', name, pub: { x: pub.x, y: pub.y }, ts }, proof))) bad(401, 'bad proof');
  const id = await playerId(pub);
  if (env.PROFILES) {
    const cur = await env.PROFILES.get('p:' + id, 'json');
    if (cur) return cur; // same device key - keep its history
  }
  return issue(env, k, { id, pub: { x: pub.x, y: pub.y }, name, stats: { w: 0, l: 0, d: 0 }, seq: 0 });
}

// POST {cert, name, proof} - proof = device signature over {op,id,seq,name}
export async function rename(env, req) {
  const k = await keys(env);
  const me = await checkCert(k, req && req.cert);
  await checkLatest(env, me);
  const { name, proof } = req;
  if (typeof name !== 'string' || !NAME.test(name)) bad(400, 'bad name');
  const dk = await importPub(me.pub);
  if (!(await verify(dk, { op: 'rename', id: me.id, seq: me.seq, name }, proof))) bad(401, 'bad proof');
  return issue(env, k, { ...pick(me), name, seq: me.seq + 1 });
}

// POST {cert, opp, result, sigs:{red,white}}
// result = {v:1, gid, red:{id,seq}, white:{id,seq}, winner:'red'|'white'|'draw', plies, moves}
// Both players sign the identical result with their device keys. The submitter's
// cert must be at exactly the seq named in the result, so one result can move a
// profile forward by one step only (no replay, no double counting).
export async function result(env, req) {
  const k = await keys(env);
  const { cert, opp, result: R, sigs } = req || {};
  const me = await checkCert(k, cert);
  const op = await checkCert(k, opp, 'opponent cert');
  await checkLatest(env, me);

  if (!R || R.v !== 1 || typeof R.gid !== 'string' || !B64U.test(R.gid)) bad(400, 'bad result');
  if (!['red', 'white', 'draw'].includes(R.winner)) bad(400, 'bad winner');
  if (!Number.isInteger(R.plies) || R.plies < 0 || typeof R.moves !== 'string') bad(400, 'bad result');
  for (const c of ['red', 'white']) {
    if (!R[c] || typeof R[c].id !== 'string' || !Number.isInteger(R[c].seq)) bad(400, 'bad seat');
  }
  const color = R.red.id === me.id ? 'red' : R.white.id === me.id ? 'white' : bad(403, 'not a player in this game');
  const other = color === 'red' ? 'white' : 'red';
  if (me.id === op.id || R.red.id === R.white.id) bad(403, 'cannot play against yourself');
  if (R[other].id !== op.id) bad(403, 'opponent cert does not match result');
  if (R[color].seq !== me.seq) bad(409, 'result is for another version of this profile');

  if (!sigs || !(await verify(await importPub(me.pub), R, sigs[color]))) bad(401, 'your signature is invalid');
  if (!(await verify(await importPub(op.pub), R, sigs[other]))) bad(401, 'opponent signature is invalid');

  const stats = { ...me.stats };
  stats[R.winner === 'draw' ? 'd' : R.winner === color ? 'w' : 'l']++;
  return issue(env, k, { ...pick(me), stats, seq: me.seq + 1, last: R.gid });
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
    if (request.method === 'GET' && path === 'profile') return json(await getProfile(env, url.searchParams.get('id')));
    if (request.method === 'POST' && ['register', 'rename', 'result'].includes(path)) {
      const text = await request.text();
      if (text.length > 16384) bad(413, 'body too large');
      let body; try { body = JSON.parse(text); } catch { bad(400, 'bad json'); }
      const fn = { register, rename, result }[path];
      return json(await fn(env, body));
    }
    return json({ error: 'not found' }, 404);
  } catch (e) {
    return json({ error: e instanceof ApiError ? e.message : 'internal error' }, e.status || 500);
  }
}
