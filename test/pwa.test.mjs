// PWA (T3.1): manifest, icons, the service worker and the PWA block inside public/index.html.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import vm from 'node:vm';

const pub = (p) => new URL('../public/' + p, import.meta.url);
const html = readFileSync(pub('index.html'), 'utf8');
const block = (a, b) => html.slice(html.indexOf(a), html.indexOf(b));
const P = new Function(block('/*I18N*/', '/*END I18N*/') + block('/*PWA*/', '/*END PWA*/') + 'return {pwaView,isIOS,INSTALL_HINT_KEY};')();
const manifest = JSON.parse(readFileSync(pub('manifest.webmanifest'), 'utf8'));
const swSrc = readFileSync(pub('sw.js'), 'utf8');

const pngSize = (file) => {
  const b = readFileSync(pub(file));
  assert.equal(b.subarray(1, 4).toString(), 'PNG', file + ' is a PNG');
  return [b.readUInt32BE(16), b.readUInt32BE(20)];
};

test('manifest has what browsers need to offer install', () => {
  assert.equal(manifest.name, 'Checkers');
  assert.equal(manifest.display, 'standalone');
  assert.match(manifest.start_url, /^\.\//);
  assert.equal(manifest.scope, './');
  for (const k of ['theme_color', 'background_color']) assert.match(manifest[k], /^#[0-9a-f]{6}$/i);
  const purposes = manifest.icons.map((i) => i.purpose);
  assert.ok(purposes.includes('any') && purposes.includes('maskable'));
  for (const ic of manifest.icons) {
    const [w, h] = pngSize(ic.src);
    assert.equal(`${w}x${h}`, ic.sizes, ic.src);
  }
  assert.ok(manifest.icons.some((i) => i.sizes === '192x192') && manifest.icons.some((i) => i.sizes === '512x512'));
});

test('icons referenced by the page exist with the right size', () => {
  assert.deepEqual(pngSize('icons/apple-touch-icon.png'), [180, 180]);
  assert.deepEqual(pngSize('icons/favicon-32.png'), [32, 32]);
  assert.match(html, /rel="apple-touch-icon" href="icons\/apple-touch-icon.png"/);
});

test('the manifest link is only added on http(s), so file:// stays clean', () => {
  assert.doesNotMatch(html, /<link rel="manifest"/);
  assert.match(html, /if\(\/\^https\?:\$\/\.test\(location\.protocol\)\)\{const l=document\.createElement\('link'\);l\.rel='manifest'/);
});

test('pwaView: service worker only on the hosted page', () => {
  const base = { proto: 'https:', swApi: true, online: true };
  assert.equal(P.pwaView(base).sw, true);
  assert.equal(P.pwaView({ ...base, proto: 'http:' }).sw, true, 'localhost dev server');
  assert.equal(P.pwaView({ ...base, proto: 'file:' }).sw, false);
  assert.equal(P.pwaView({ ...base, swApi: false }).sw, false);
});

test('pwaView: install card picks the prompt, then iOS steps, and hides when not useful', () => {
  const base = { proto: 'https:', swApi: true, online: true };
  assert.equal(P.pwaView(base).install, null);
  assert.equal(P.pwaView({ ...base, prompt: true }).install, 'prompt');
  assert.equal(P.pwaView({ ...base, prompt: true, ios: true }).install, 'prompt');
  assert.equal(P.pwaView({ ...base, ios: true }).install, 'ios');
  assert.match(P.pwaView({ ...base, ios: true }).text, /Add to Home Screen/);
  assert.equal(P.pwaView({ ...base, prompt: true, standalone: true }).install, null, 'already installed');
  assert.equal(P.pwaView({ ...base, ios: true, dismissed: true }).install, null, 'after Not now');
  assert.equal(P.pwaView({ ...base, proto: 'file:', prompt: true }).install, null);
  assert.equal(P.pwaView({ ...base, install: null }).text, '');
});

test('pwaView: offline only when the browser says so', () => {
  assert.equal(P.pwaView({ proto: 'https:', online: false }).offline, true);
  assert.equal(P.pwaView({ proto: 'https:', online: true }).offline, false);
  assert.equal(P.pwaView({ proto: 'file:' }).offline, false, 'unknown is not offline');
});

test('isIOS detects iPhone and iPadOS desktop mode', () => {
  assert.equal(P.isIOS('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)', 'iPhone', 5), true);
  assert.equal(P.isIOS('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 'MacIntel', 5), true);
  assert.equal(P.isIOS('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 'MacIntel', 0), false);
  assert.equal(P.isIOS('Mozilla/5.0 (Linux; Android 14; Pixel 8)', 'Linux armv8l', 5), false);
});

// ---- service worker, run in a VM with fake caches and fetch ----
function makeSW({ online = true, slow = false } = {}) {
  const stores = new Map(); // cache name -> Map(url -> body)
  const listeners = {};
  const ORIGIN = 'https://checkers.kubiklabs.eu';
  const keyOf = (k) => (typeof k === 'string' ? new URL(k, ORIGIN + '/').href : k.url);
  const res = (body, extra = {}) => ({ ok: true, type: 'basic', redirected: false, body, clone() { return this; }, ...extra });
  const net = { calls: [], online, slow };
  const ctx = {
    URL, Promise, Error,
    setTimeout: (fn) => setTimeout(fn, 5), // the navigation timeout fires fast in tests
    self: {
      location: { origin: ORIGIN },
      registration: { scope: ORIGIN + '/' },
      addEventListener: (t, fn) => { listeners[t] = fn; },
      skipWaiting: async () => {},
      clients: { claim: async () => {} },
    },
    caches: {
      async open(name) {
        if (!stores.has(name)) stores.set(name, new Map());
        const m = stores.get(name);
        return {
          async addAll(urls) { for (const u of urls) m.set(keyOf(u), res('cached ' + keyOf(u))); },
          async put(k, r) { m.set(keyOf(k), r); },
        };
      },
      async keys() { return [...stores.keys()]; },
      async delete(name) { return stores.delete(name); },
      async match(k, opt = {}) {
        let u = keyOf(k); if (opt.ignoreSearch) u = u.split('?')[0];
        for (const m of stores.values()) if (m.has(u)) return m.get(u);
        return undefined;
      },
    },
    fetch(req) {
      net.calls.push(req.url);
      if (!net.online) return Promise.reject(new TypeError('offline'));
      const r = res('fresh ' + req.url, req.redirect ? { redirected: true } : {});
      return net.slow ? new Promise((ok) => setTimeout(() => ok(r), 40)) : Promise.resolve(r);
    },
  };
  vm.runInNewContext(swSrc, ctx);
  const run = async (type, extra = {}) => {
    let p, responded = false;
    const ev = { ...extra, waitUntil: (x) => { p = x; }, respondWith: (x) => { p = x; responded = true; } };
    listeners[type](ev);
    const out = await p;
    return type === 'fetch' ? (responded ? out : 'passthrough') : out;
  };
  return { stores, run, net, ORIGIN, req: (path, o = {}) => ({ method: 'GET', mode: 'cors', url: ORIGIN + path, ...o }) };
}

test('sw: install caches the app shell, and every shell file exists', async () => {
  const sw = makeSW();
  await sw.run('install');
  const [[name, m]] = [...sw.stores];
  assert.match(name, /^checkers-shell-v\d+$/);
  assert.ok(m.has(sw.ORIGIN + '/'), 'the page itself');
  assert.ok(m.has(sw.ORIGIN + '/vendor/qr.js') && m.has(sw.ORIGIN + '/manifest.webmanifest'));
  for (const u of m.keys()) {
    const path = new URL(u).pathname.slice(1) || 'index.html';
    assert.ok(existsSync(pub(path)), 'shell file missing: ' + path);
  }
  for (const s of html.matchAll(/<script src="([^"]+)"/g)) assert.ok(m.has(sw.ORIGIN + '/' + s[1]), 'page script not cached: ' + s[1]);
});

test('sw: activate drops caches of older versions only', async () => {
  const sw = makeSW();
  await sw.run('install');
  sw.stores.set('checkers-shell-v0', new Map());
  sw.stores.set('something-else', new Map());
  await sw.run('activate');
  assert.deepEqual([...sw.stores.keys()].sort(), ['checkers-shell-v1', 'something-else'].sort());
});

test('sw: /api, other origins and POSTs go straight to the network', async () => {
  const sw = makeSW();
  assert.equal(await sw.run('fetch', { request: sw.req('/api/key') }), 'passthrough');
  assert.equal(await sw.run('fetch', { request: sw.req('/api') }), 'passthrough');
  assert.equal(await sw.run('fetch', { request: sw.req('/', { method: 'POST' }) }), 'passthrough');
  assert.equal(await sw.run('fetch', { request: { method: 'GET', mode: 'cors', url: 'https://example.com/x.js' } }), 'passthrough');
});

test('sw: online it serves fresh files and refreshes the cache', async () => {
  const sw = makeSW();
  await sw.run('install');
  const r = await sw.run('fetch', { request: sw.req('/vendor/qr.js') });
  assert.equal(r.body, 'fresh ' + sw.ORIGIN + '/vendor/qr.js');
  const nav = await sw.run('fetch', { request: sw.req('/?x=1', { mode: 'navigate' }) });
  assert.match(nav.body, /^fresh /);
  assert.match(sw.stores.get('checkers-shell-v1').get(sw.ORIGIN + '/').body, /^fresh /, 'page cached under one key');
});

test('sw: offline it serves the cached page for any route and the cached files', async () => {
  const sw = makeSW();
  await sw.run('install');
  sw.net.online = false;
  const nav = await sw.run('fetch', { request: sw.req('/', { mode: 'navigate' }) });
  assert.equal(nav.body, 'cached ' + sw.ORIGIN + '/');
  const nav2 = await sw.run('fetch', { request: sw.req('/index.html', { mode: 'navigate' }) });
  assert.equal(nav2.body, 'cached ' + sw.ORIGIN + '/');
  const js = await sw.run('fetch', { request: sw.req('/vendor/qr-scan.js') });
  assert.equal(js.body, 'cached ' + sw.ORIGIN + '/vendor/qr-scan.js');
  await assert.rejects(sw.run('fetch', { request: sw.req('/nope.js') }), /offline/);
});

test('sw: a slow network falls back to the cached page, and without a cache it waits', async () => {
  const sw = makeSW({ slow: true });
  await sw.run('install');
  const nav = await sw.run('fetch', { request: sw.req('/', { mode: 'navigate' }) });
  assert.match(nav.body, /^cached /);
  const empty = makeSW({ slow: true });
  const nav2 = await empty.run('fetch', { request: empty.req('/', { mode: 'navigate' }) });
  assert.match(nav2.body, /^fresh /);
});

test('sw: redirected responses are not cached', async () => {
  const sw = makeSW();
  await sw.run('install');
  await sw.run('fetch', { request: sw.req('/index.html', { mode: 'navigate', redirect: true }) });
  assert.match(sw.stores.get('checkers-shell-v1').get(sw.ORIGIN + '/').body, /^cached /);
});

test('sw.js is served uncached so updates are picked up', () => {
  const h = readFileSync(pub('_headers'), 'utf8');
  assert.match(h, /\/sw\.js\n\s+Cache-Control: no-cache/);
});
