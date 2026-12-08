// Instant profile (T1.6): the PROFILE block inside public/index.html and the
// country support in shared/server.js (whoami, register, rename).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ALG, sign, verify, importPub } from '../shared/crypto.js';
import * as S from '../shared/server.js';

const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const block = (a, b) => html.slice(html.indexOf(a), html.indexOf(b));
const P = new Function(block('/*PROFILE*/', '/*END PROFILE*/') +
  'return {NAME_ADJ,NAME_ANIMAL,genName,COUNTRIES,validCountry,flagOf,withFlag,countryName,langRegion,pickCountry,filterCountries};')();

// Same rule as the server's NAME check, so a generated name always registers.
const NAME = /^[\p{L}\p{N} _.'-]{1,20}$/u;

test('generated names are "Adjective Animal NN" and always valid profile names', () => {
  for (const a of P.NAME_ADJ) for (const b of P.NAME_ANIMAL) {
    const n = `${a} ${b} 99`;
    assert.ok(n.length <= 20, n);
    assert.match(n, NAME);
  }
  assert.equal(new Set(P.NAME_ADJ).size, P.NAME_ADJ.length);
  assert.equal(new Set(P.NAME_ANIMAL).size, P.NAME_ANIMAL.length);
  assert.equal(P.genName(() => 0), `${P.NAME_ADJ[0]} ${P.NAME_ANIMAL[0]} 10`);
  assert.equal(P.genName(() => 0.999999), `${P.NAME_ADJ.at(-1)} ${P.NAME_ANIMAL.at(-1)} 99`);
  assert.equal(P.genName(() => 1), `${P.NAME_ADJ.at(-1)} ${P.NAME_ANIMAL.at(-1)} 99`, 'rnd()=1 never overflows');
  for (let i = 0; i < 200; i++) assert.match(P.genName(), /^[A-Z][a-z]+ [A-Z][a-z]+ [1-9]\d$/);
});

test('country list: ISO 3166-1 alpha-2 plus XK, unique and sorted', () => {
  assert.equal(P.COUNTRIES.length, 250);
  assert.equal(new Set(P.COUNTRIES).size, 250);
  assert.deepEqual([...P.COUNTRIES].sort(), P.COUNTRIES);
  for (const c of ['CZ', 'US', 'GB', 'BR', 'XK', 'TR']) assert.ok(P.validCountry(c), c);
  for (const c of ['XX', 'T1', 'cz', 'EU', 'UK', '', null, undefined, 42, 'CZE']) assert.equal(P.validCountry(c), false, String(c));
});

test('flag conversion uses regional-indicator symbols', () => {
  assert.equal(P.flagOf('CZ'), '\u{1F1E8}\u{1F1FF}');
  assert.equal(P.flagOf('US'), '\u{1F1FA}\u{1F1F8}');
  assert.equal(P.flagOf('GB'), '🇬🇧');
  assert.equal(P.flagOf(''), '');
  assert.equal(P.flagOf('XX'), '');
  assert.equal(P.flagOf('<b'), '', 'no markup from a peer');
  assert.equal(P.withFlag('Swift Otter 42', 'CZ'), '🇨🇿 Swift Otter 42');
  assert.equal(P.withFlag('Swift Otter 42', ''), 'Swift Otter 42');
});

test('country fallback chain: server, then browser language region, else none', () => {
  assert.equal(P.pickCountry('CZ', ['en-US']), 'CZ', 'the IP lookup wins');
  assert.equal(P.pickCountry(null, ['en-US']), 'US');
  assert.equal(P.pickCountry('XX', ['cs', 'en-GB']), 'GB', 'unknown server answer and region-less tags are skipped');
  assert.equal(P.pickCountry(undefined, ['zh-Hant-TW']), 'TW', 'script subtag before the region');
  assert.equal(P.pickCountry(undefined, ['pt_BR']), 'BR');
  assert.equal(P.pickCountry(undefined, ['es-419']), '', 'UN M.49 areas are not countries');
  assert.equal(P.pickCountry(undefined, ['cs']), '');
  assert.equal(P.pickCountry(undefined, []), '');
  assert.equal(P.pickCountry(undefined, undefined), '');
  assert.equal(P.langRegion('en-ZZ'), '', 'unknown region');
});

test('country names and search', () => {
  assert.equal(P.countryName('CZ'), 'Czechia');
  assert.equal(P.countryName('DE'), 'Germany');
  const list = P.COUNTRIES.map((code) => ({ code, name: P.countryName(code) }));
  assert.equal(P.filterCountries(list, '').length, 250);
  assert.deepEqual(P.filterCountries(list, 'czech').map((x) => x.code), ['CZ']);
  assert.deepEqual(P.filterCountries(list, 'cz').map((x) => x.code), ['CZ'], 'code match');
  assert.ok(P.filterCountries(list, 'cote').some((x) => x.code === 'CI'), 'accents ignored');
  assert.ok(P.filterCountries(list, 'GERM').some((x) => x.code === 'DE'), 'case ignored');
  assert.equal(P.filterCountries(list, 'zzzz').length, 0);
});

// ---------- server ----------
async function makeEnv() {
  const { privateKey } = await crypto.subtle.generateKey(ALG, true, ['sign', 'verify']);
  const mem = new Map();
  return {
    PROFILE_SIGNING_JWK: JSON.stringify(await crypto.subtle.exportKey('jwk', privateKey)), PROFILE_KID: 'k1',
    PROFILES: { get: async (k, t) => (mem.has(k) ? (t === 'json' ? JSON.parse(mem.get(k)) : mem.get(k)) : null), put: async (k, v) => mem.set(k, v) },
  };
}
async function device() {
  const pair = await crypto.subtle.generateKey(ALG, false, ['sign', 'verify']);
  const j = await crypto.subtle.exportKey('jwk', pair.publicKey);
  return { priv: pair.privateKey, pub: { x: j.x, y: j.y } };
}
async function reg(env, dev, name, country) {
  const ts = Date.now();
  return S.register(env, { name, country, pub: dev.pub, ts, proof: await sign(dev.priv, { op: 'register', name, country, pub: dev.pub, ts }) });
}
async function rename(env, dev, cert, name, country) {
  const b = cert.body;
  return S.rename(env, { cert, name, country, proof: await sign(dev.priv, { op: 'rename', id: b.id, seq: b.seq, name, country }) });
}
const roundTrip = (c) => JSON.parse(JSON.stringify(c));
async function valid(env, c) {
  const k = await S.getKey(env);
  return verify(await importPub(k.pub), roundTrip(c).body, c.sig);
}

test('whoami returns only a 2-letter country, never the IP', () => {
  assert.deepEqual(S.whoami({ cf: { country: 'CZ', city: 'Prague' }, headers: new Headers({ 'cf-connecting-ip': '1.2.3.4' }) }), { country: 'CZ' });
  assert.deepEqual(S.whoami({ cf: { country: 'XX' } }), { country: null }, 'unknown');
  assert.deepEqual(S.whoami({ cf: { country: 'T1' } }), { country: null }, 'Tor');
  assert.deepEqual(S.whoami({}), { country: null }, 'no cf object (dev server)');
  assert.deepEqual(S.whoami({}, { DEV_COUNTRY: 'BR' }), { country: 'BR' }, 'dev override');
  assert.deepEqual(S.whoami({ cf: { country: 'cz' } }), { country: null });
});

test('GET /api/whoami through the router', async () => {
  const r = await S.handle(new Request('https://x/api/whoami'), { DEV_COUNTRY: 'DE' });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await r.json(), { country: 'DE' });
});

test('register signs the country into the cert; no country keeps the old shape', async () => {
  const env = await makeEnv();
  const a = await reg(env, await device(), 'Swift Otter 42', 'CZ');
  assert.equal(a.body.country, 'CZ');
  assert.ok(await valid(env, a));
  const b = await reg(env, await device(), 'Brave Fox 17');
  assert.ok(!('country' in b.body), 'older clients get the same cert as before');
  assert.ok(await valid(env, b));
  await assert.rejects(reg(env, await device(), 'Bad', 'Czechia'), /bad country/);
  await assert.rejects(reg(env, await device(), 'Bad', 'cz'), /bad country/);
});

test('register proof covers the country', async () => {
  const env = await makeEnv(); const d = await device(); const ts = Date.now();
  const proof = await sign(d.priv, { op: 'register', name: 'Pavel', pub: d.pub, ts });
  await assert.rejects(S.register(env, { name: 'Pavel', country: 'CZ', pub: d.pub, ts, proof }), /bad proof/);
});

test('rename changes or removes the country; results keep it', async () => {
  const env = await makeEnv(); const d = await device();
  const c0 = await reg(env, d, 'Swift Otter 42', 'CZ');
  const c1 = await rename(env, d, c0, 'Swift Otter 42', 'SK');
  assert.equal(c1.body.country, 'SK'); assert.equal(c1.body.seq, 1); assert.ok(await valid(env, c1));
  const c2 = await rename(env, d, c1, 'Pavel', undefined);
  assert.ok(!('country' in c2.body), '"No flag" removes it'); assert.equal(c2.body.name, 'Pavel');
  const c3 = await rename(env, d, c2, 'Pavel', 'CZ');
  assert.equal(c3.body.country, 'CZ');
  // a forged country change fails the proof
  const b = c3.body;
  const proof = await sign(d.priv, { op: 'rename', id: b.id, seq: b.seq, name: 'Pavel', country: 'CZ' });
  await assert.rejects(S.rename(env, { cert: c3, name: 'Pavel', country: 'US', proof }), /bad proof/);
  // an old client's rename (no country in proof or body) still works
  const old = await S.rename(env, { cert: c3, name: 'Pavel K', proof: await sign(d.priv, { op: 'rename', id: b.id, seq: b.seq, name: 'Pavel K' }) });
  assert.equal(old.body.name, 'Pavel K');
});

test('the country survives a signed result', async () => {
  const env = await makeEnv(); const da = await device(); const db = await device();
  const a = roundTrip(await reg(env, da, 'Swift Otter 42', 'CZ'));
  const b = roundTrip(await reg(env, db, 'Brave Fox 17'));
  const R = { v: 1, gid: 'g1', red: { id: a.body.id, seq: 0 }, white: { id: b.body.id, seq: 0 }, winner: 'red', plies: 20, moves: 'x' };
  const sigs = { red: await sign(da.priv, R), white: await sign(db.priv, R) };
  const a1 = await S.result(env, { cert: a, opp: b, result: R, sigs });
  assert.equal(a1.body.country, 'CZ');
  assert.deepEqual(a1.body.stats, { w: 1, l: 0, d: 0 });
  const b1 = await S.result(env, { cert: b, opp: a, result: R, sigs });
  assert.ok(!('country' in b1.body));
});

test('first run opens on the home screen: no profile dialog at boot', () => {
  const boot = html.slice(html.indexOf('// ---------- boot ----------'));
  assert.ok(!/openProfile\(\)/.test(boot), 'boot must not open the editor');
  assert.match(boot, /resolveCountry\(\)/);
  assert.match(html, /const hello=\(\)=>\(\{[^)]*country:/, 'hello carries the country');
});
