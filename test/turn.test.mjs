import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as S from '../shared/server.js';

const CF_REPLY = {
  iceServers: [
    { urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.cloudflare.com:53'] },
    {
      urls: [
        'turn:turn.cloudflare.com:3478?transport=udp',
        'turn:turn.cloudflare.com:53?transport=udp',
        'turn:turn.cloudflare.com:80?transport=tcp',
        'turns:turn.cloudflare.com:443?transport=tcp',
      ],
      username: 'u123', credential: 'c456',
    },
  ],
};

function kv() {
  const mem = new Map(), puts = [];
  return { mem, puts, get: async k => (mem.has(k) ? mem.get(k) : null), put: async (k, v, o) => { puts.push([k, v, o]); mem.set(k, v); } };
}
function fakeFetch(reply = CF_REPLY, status = 201) {
  const calls = [];
  const fn = async (url, init) => { calls.push({ url, init }); return new Response(JSON.stringify(reply), { status }); };
  fn.calls = calls;
  return fn;
}
const env = (extra = {}) => ({ TURN_KEY_ID: 'key/1', TURN_KEY_API_TOKEN: 'secret-token', PROFILES: kv(), ...extra });

test('turn is 404 without secrets and never calls Cloudflare', async () => {
  const f = fakeFetch();
  await assert.rejects(S.turn({}, '1.2.3.4', f), e => e.status === 404);
  await assert.rejects(S.turn({ TURN_KEY_ID: 'x' }, '1.2.3.4', f), e => e.status === 404);
  assert.equal(f.calls.length, 0);
});

test('turn mints credentials with the key id and token, drops port 53', async () => {
  const f = fakeFetch();
  const r = await S.turn(env(), '1.2.3.4', f);
  assert.equal(f.calls.length, 1);
  const { url, init } = f.calls[0];
  assert.equal(url, 'https://rtc.live.cloudflare.com/v1/turn/keys/key%2F1/credentials/generate-ice-servers');
  assert.equal(init.method, 'POST');
  assert.equal(init.headers.authorization, 'Bearer secret-token');
  assert.deepEqual(JSON.parse(init.body), { ttl: S.TURN_TTL });
  assert.equal(r.ttl, S.TURN_TTL);
  assert.deepEqual(r.iceServers, [
    { urls: ['stun:stun.cloudflare.com:3478'] },
    { urls: ['turn:turn.cloudflare.com:3478?transport=udp', 'turn:turn.cloudflare.com:80?transport=tcp', 'turns:turn.cloudflare.com:443?transport=tcp'], username: 'u123', credential: 'c456' },
  ]);
  assert.ok(!JSON.stringify(r).includes('secret-token'));
});

test('turn rate-limits per IP and stores only a hashed key with expiry', async () => {
  const e = env(), f = fakeFetch();
  for (let i = 0; i < S.TURN_LIMIT; i++) await S.turn(e, '9.9.9.9', f);
  await assert.rejects(S.turn(e, '9.9.9.9', f), err => err.status === 429);
  await S.turn(e, '8.8.8.8', f); // another IP still works
  assert.equal(f.calls.length, S.TURN_LIMIT + 1);
  for (const [k, , o] of e.PROFILES.puts) {
    assert.match(k, /^rl:turn:[0-9a-f]{24}:\d+$/);
    assert.ok(!k.includes('9.9.9.9'));
    assert.ok(o.expirationTtl >= 60);
  }
});

test('turn works without KV (no rate limit)', async () => {
  const r = await S.turn(env({ PROFILES: undefined }), null, fakeFetch());
  assert.equal(r.iceServers.length, 2);
});

test('turn maps upstream failures to 502', async () => {
  await assert.rejects(S.turn(env(), 'a', fakeFetch({ error: 'x' }, 401)), e => e.status === 502);
  await assert.rejects(S.turn(env(), 'a', fakeFetch({ iceServers: [{ urls: 'stun:x:3478' }] })), e => e.status === 502);
  await assert.rejects(S.turn(env(), 'a', async () => { throw new Error('net'); }), e => e.status === 502);
});

test('cleanIceServers keeps only stun/turn URLs and string credentials', () => {
  assert.deepEqual(S.cleanIceServers(null), []);
  assert.deepEqual(S.cleanIceServers([{ urls: 'turn:a:3478', username: 'u', credential: 'c', extra: 1 }, { urls: ['http://evil'] }, null]),
    [{ urls: ['turn:a:3478'], username: 'u', credential: 'c' }]);
});

test('GET /api/turn is routed and returns 404 JSON when not configured', async () => {
  const r = await S.handle(new Request('http://x/api/turn'), {});
  assert.equal(r.status, 404);
  assert.deepEqual(await r.json(), { error: 'relay not configured' });
  assert.equal(r.headers.get('cache-control'), 'no-store');
});
