import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import worker from '../src/worker.js';
import { ANDROID_PACKAGE, ASSETLINKS_PATH, parseFingerprints, assetLinks, assetLinksRoute } from '../shared/assetlinks.js';

const root = new URL('..', import.meta.url);
const twa = JSON.parse(readFileSync(new URL('android/twa-manifest.json', root), 'utf8'));
const web = JSON.parse(readFileSync(new URL('public/manifest.webmanifest', root), 'utf8'));
const FP1 = 'AB:CD:EF:01:23:45:67:89:AB:CD:EF:01:23:45:67:89:AB:CD:EF:01:23:45:67:89:AB:CD:EF:01:23:45:67:89';
const FP2 = '00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF';

test('TWA config matches the app id, host and web manifest', () => {
  assert.equal(twa.packageId, 'eu.kubiklabs.checkers');
  assert.equal(twa.packageId, ANDROID_PACKAGE);
  assert.equal(twa.host, 'checkers.kubiklabs.eu');
  assert.equal(twa.fullScopeUrl, `https://${twa.host}/`);
  assert.equal(twa.webManifestUrl, `https://${twa.host}/manifest.webmanifest`);
  assert.equal(twa.name, web.name);
  assert.equal(twa.launcherName, web.short_name);
  assert.equal(twa.themeColor, web.theme_color);
  assert.equal(twa.backgroundColor, web.background_color);
  assert.equal(twa.display, web.display);
  assert.equal(new URL(twa.startUrl, twa.fullScopeUrl).href, new URL(web.start_url, twa.fullScopeUrl).href);
  assert.equal(twa.enableNotifications, false);
  assert.ok(Number.isInteger(twa.appVersionCode) && twa.appVersionCode >= 1);
});

test('TWA icons point at icons that exist in public/', () => {
  const host = `https://${twa.host}/`;
  for (const [url, purpose] of [[twa.iconUrl, 'any'], [twa.maskableIconUrl, 'maskable']]) {
    assert.ok(url.startsWith(host), url);
    const rel = url.slice(host.length);
    assert.ok(existsSync(new URL('public/' + rel, root)), rel);
    assert.ok(web.icons.some(i => i.src === rel && i.purpose === purpose && i.sizes === '512x512'), rel);
  }
});

test('no signing key or password is committed in android/', () => {
  assert.match(twa.signingKey.path, /\.keystore$/);
  assert.equal(JSON.stringify(twa).match(/password/i), null);
  assert.deepEqual(twa.fingerprints, []);
  const ignore = readFileSync(new URL('android/.gitignore', root), 'utf8');
  assert.match(ignore, /^\*\.keystore$/m);
  assert.match(ignore, /^\*\.jks$/m);
  let tracked;
  try { tracked = execFileSync('git', ['ls-files', 'android'], { cwd: root, encoding: 'utf8' }).split('\n').filter(Boolean); }
  catch { tracked = readdirSync(new URL('android/', root)).map(f => 'android/' + f); }
  for (const f of tracked) assert.doesNotMatch(f, /\.(keystore|jks|p12|pem)$/i, f);
});

test('parseFingerprints accepts keytool and plain hex forms, drops junk', () => {
  assert.deepEqual(parseFingerprints(''), []);
  assert.deepEqual(parseFingerprints(undefined), []);
  assert.deepEqual(parseFingerprints(FP1), [FP1]);
  assert.deepEqual(parseFingerprints(FP1.toLowerCase()), [FP1]);
  assert.deepEqual(parseFingerprints(FP2.replace(/:/g, '')), [FP2]);
  assert.deepEqual(parseFingerprints(` ${FP1},\n${FP2} ; ${FP1}`), [FP1, FP2]);
  assert.deepEqual(parseFingerprints('AB:CD, not-a-fingerprint, ' + FP1.slice(3)), []);
  assert.deepEqual(parseFingerprints(FP1.replace('AB', 'GG')), []);
});

test('assetLinks builds the handle_all_urls statement for the app', () => {
  assert.equal(assetLinks({}), null);
  assert.equal(assetLinks({ ANDROID_CERT_SHA256: 'nope' }), null);
  assert.deepEqual(assetLinks({ ANDROID_CERT_SHA256: `${FP1},${FP2}` }), [{
    relation: ['delegate_permission/common.handle_all_urls'],
    target: { namespace: 'android_app', package_name: 'eu.kubiklabs.checkers', sha256_cert_fingerprints: [FP1, FP2] },
  }]);
});

test('assetlinks route: 404 without a fingerprint, JSON with one, GET and HEAD only', async () => {
  const url = 'https://checkers.kubiklabs.eu' + ASSETLINKS_PATH;
  const none = assetLinksRoute(new Request(url), {});
  assert.equal(none.status, 404);
  assert.equal(none.headers.get('cache-control'), 'no-store');
  const ok = assetLinksRoute(new Request(url), { ANDROID_CERT_SHA256: FP1 });
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get('content-type'), 'application/json');
  assert.equal((await ok.json())[0].target.sha256_cert_fingerprints[0], FP1);
  const head = assetLinksRoute(new Request(url, { method: 'HEAD' }), { ANDROID_CERT_SHA256: FP1 });
  assert.equal(head.status, 200);
  assert.equal(await head.text(), '');
  assert.equal(assetLinksRoute(new Request(url, { method: 'POST', body: 'x' }), { ANDROID_CERT_SHA256: FP1 }).status, 405);
});

test('the Worker serves assetlinks.json itself and no static file shadows it', async () => {
  const env = { ASSETS: { fetch: async () => new Response('asset') }, ANDROID_CERT_SHA256: FP1 };
  const r = await worker.fetch(new Request('https://checkers.kubiklabs.eu' + ASSETLINKS_PATH), env);
  assert.equal(r.status, 200);
  assert.equal((await r.json())[0].target.package_name, ANDROID_PACKAGE);
  assert.equal(existsSync(new URL('public' + ASSETLINKS_PATH, root)), false);
  assert.equal(await (await worker.fetch(new Request('https://checkers.kubiklabs.eu/.well-known/other'), env)).text(), 'asset');
});
