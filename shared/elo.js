// Elo rating per rule variant (T5.2). The server keeps each player's rating inside the signed
// profile cert as body.rating = {<variant id>: <integer>}; a variant never played is not listed
// and counts as START. Only results the server signs (/api/result, /api/replay) move a rating.
//
// Farming guard: a pair of players who play the same variant more than PAIR_FREE times within
// PAIR_WINDOW seconds get smaller gains from every further game (halved each time). Losses are
// never damped. The per-pair game count lives in KV, keyed by both ids and the variant; the
// game id is remembered, so both players' submissions of the same game see the same count.

export const START = 1200;
export const K = 32;
export const PAIR_FREE = 3;
export const PAIR_WINDOW = 24 * 3600;      // seconds
const PAIR_KEEP = 200;                      // games remembered per pair (KV value size bound)

export const expected = (r, opp) => 1 / (1 + 10 ** ((opp - r) / 400));

export function ratingOf(body, vid) {
  const r = body && body.rating && body.rating[vid];
  return Number.isInteger(r) ? r : START;
}

// Multiplier for gains in the n-th game (1 = first) of a pair within the window.
export const damping = (n) => (n <= PAIR_FREE ? 1 : 0.5 ** (n - PAIR_FREE));

// Rating change for a player rated r against opp; score 1 win, 0.5 draw, 0 loss.
export function eloDelta(r, opp, score, damp = 1) {
  let d = K * (score - expected(r, opp));
  if (d > 0) d *= damp;
  return Math.round(d) || 0;
}

// The rating map after a game: only the played variant changes.
export function rated(body, vid, delta) {
  return { ...(body.rating || {}), [vid]: ratingOf(body, vid) + delta };
}

export const pairKey = (a, b, vid) => 'pair:' + [a, b].sort().join(':') + ':' + vid;

// Returns n = this game's number among the pair's games in the last PAIR_WINDOW (1 = first).
// Without KV there is no history: every game counts as the first.
export async function pairGame(kv, a, b, vid, gid, now = Date.now()) {
  if (!kv) return 1;
  const key = pairKey(a, b, vid), t = Math.floor(now / 1000);
  const rec = (await kv.get(key, 'json')) || {};
  if (rec[gid] && Number.isInteger(rec[gid].n)) return rec[gid].n;
  const live = Object.entries(rec).filter(([, g]) => g && t - g.t < PAIR_WINDOW);
  const n = live.length + 1;
  const keep = Object.fromEntries(live.sort((x, y) => x[1].t - y[1].t).slice(-(PAIR_KEEP - 1)));
  keep[gid] = { t, n };
  await kv.put(key, JSON.stringify(keep), { expirationTtl: PAIR_WINDOW * 2 });
  return n;
}
