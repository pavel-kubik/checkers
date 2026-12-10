// Digital Asset Links for the Android app (T6.1, Trusted Web Activity in android/).
// Android checks https://<host>/.well-known/assetlinks.json to confirm the app and the
// site belong together; when it matches, the app opens full screen without a URL bar.
//
// GET /.well-known/assetlinks.json
//   200 [{relation: ['delegate_permission/common.handle_all_urls'],
//         target: {namespace: 'android_app', package_name, sha256_cert_fingerprints}}]
//   404 while no fingerprint is configured (the app then falls back to a Custom Tab)
//
// Fingerprints come from the Worker secret ANDROID_CERT_SHA256: SHA-256 certificate
// fingerprints separated by commas, spaces or new lines (the upload key and the Play App
// Signing key). They are public values, but keeping them out of the repo lets Pavel add
// or replace a key without a PR. The path has no file in public/, so static assets do not
// match it and the request reaches the Worker.

export const ANDROID_PACKAGE = 'eu.kubiklabs.checkers';
export const ASSETLINKS_PATH = '/.well-known/assetlinks.json';
const FP = /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/;

// Accepts "AB:CD:..." (as keytool and Play Console print it) or 64 hex digits without
// colons, any case. Invalid entries are dropped, duplicates removed.
export function parseFingerprints(value) {
  const out = [];
  for (const raw of String(value || '').split(/[\s,;]+/)) {
    let f = raw.trim().toUpperCase();
    if (/^[0-9A-F]{64}$/.test(f)) f = f.match(/../g).join(':');
    if (FP.test(f) && !out.includes(f)) out.push(f);
  }
  return out;
}

export function assetLinks(env = {}) {
  const fingerprints = parseFingerprints(env.ANDROID_CERT_SHA256);
  if (!fingerprints.length) return null;
  return [{
    relation: ['delegate_permission/common.handle_all_urls'],
    target: { namespace: 'android_app', package_name: ANDROID_PACKAGE, sha256_cert_fingerprints: fingerprints },
  }];
}

export function assetLinksRoute(request, env) {
  const headers = { 'content-type': 'application/json', 'access-control-allow-origin': '*' };
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response(JSON.stringify({ error: 'method not allowed' }), { status: 405, headers: { ...headers, allow: 'GET, HEAD' } });
  }
  const links = assetLinks(env);
  if (!links) return new Response(JSON.stringify({ error: 'no Android app fingerprint configured' }), { status: 404, headers: { ...headers, 'cache-control': 'no-store' } });
  const body = request.method === 'HEAD' ? null : JSON.stringify(links);
  return new Response(body, { status: 200, headers: { ...headers, 'cache-control': 'public, max-age=3600' } });
}
