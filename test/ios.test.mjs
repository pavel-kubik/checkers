import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync, mkdtempSync, mkdirSync, writeFileSync, cpSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateSync } from 'node:zlib';
import { BUNDLE_SKIP, bundleList, patchInfoPlist, PLIST_KEYS, CAMERA_TEXT, appStoreIcon, buildBundle } from '../scripts/ios-bundle.mjs';

const root = new URL('..', import.meta.url);
const cap = JSON.parse(readFileSync(new URL('ios/capacitor.config.json', root), 'utf8'));
const pkg = JSON.parse(readFileSync(new URL('ios/package.json', root), 'utf8'));
const twa = JSON.parse(readFileSync(new URL('android/twa-manifest.json', root), 'utf8'));
const web = JSON.parse(readFileSync(new URL('public/manifest.webmanifest', root), 'utf8'));

test('Capacitor config: same app id as Android, offline bundle, app colours', () => {
  assert.equal(cap.appId, 'eu.kubiklabs.checkers');
  assert.equal(cap.appId, twa.packageId);
  assert.equal(cap.appName, web.short_name);
  assert.equal(cap.webDir, 'www');
  assert.equal(cap.server, undefined, 'no server.url: the app ships the page, it does not load the website');
  assert.equal(cap.backgroundColor, web.background_color);
  assert.equal(cap.ios.backgroundColor, web.background_color);
  assert.equal(cap.ios.path, 'native');
  assert.equal(cap.ios.contentInset, 'always', 'keeps the page inside the safe area (no viewport-fit=cover)');
});

test('ios/package.json is build tooling only and the game stays dependency-free', () => {
  assert.equal(pkg.private, true);
  for (const d of ['@capacitor/core', '@capacitor/ios']) assert.match(pkg.dependencies[d], /^\^\d+\.\d+\.\d+$/);
  assert.equal(pkg.dependencies['@capacitor/core'], pkg.dependencies['@capacitor/ios']);
  assert.equal(pkg.devDependencies['@capacitor/cli'], pkg.dependencies['@capacitor/ios']);
  const top = JSON.parse(readFileSync(new URL('package.json', root), 'utf8'));
  assert.equal(top.dependencies, undefined);
  assert.doesNotMatch(readFileSync(new URL('public/index.html', root), 'utf8'), /capacitor/i);
});

test('bundleList drops hosting-only files and dotfiles, keeps the page and vendored code', () => {
  const list = bundleList(['index.html', '_headers', 'sw.js', 'manifest.webmanifest', 'vendor/qr.js', '.DS_Store', 'icons/.keep', 'icons/icon-512.png']);
  assert.deepEqual(list, ['icons/icon-512.png', 'index.html', 'vendor/qr.js']);
  assert.deepEqual(BUNDLE_SKIP, ['_headers', 'sw.js', 'manifest.webmanifest']);
});

test('buildBundle copies public/ into ios/www with everything index.html references', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'ios-bundle-'));
  try {
    cpSync(fileURLToPath(new URL('public', root)), join(tmp, 'public'), { recursive: true });
    mkdirSync(join(tmp, 'ios', 'www'), { recursive: true });
    writeFileSync(join(tmp, 'ios', 'www', 'stale.txt'), 'old');
    const files = buildBundle(tmp);
    assert.ok(files.includes('index.html'));
    for (const f of BUNDLE_SKIP) assert.equal(existsSync(join(tmp, 'ios', 'www', f)), false, f);
    assert.equal(existsSync(join(tmp, 'ios', 'www', 'stale.txt')), false);
    const html = readFileSync(join(tmp, 'ios', 'www', 'index.html'), 'utf8');
    assert.equal(html, readFileSync(new URL('public/index.html', root), 'utf8'));
    // Every local src/href must be relative (the app origin is capacitor://localhost) and bundled.
    const refs = [...html.matchAll(/\s(?:src|href)="([^"#]+)"/g)].map(m => m[1]).filter(u => !/^[a-z]+:/i.test(u));
    assert.ok(refs.length >= 3, refs.join());
    for (const r of refs) {
      assert.ok(!r.startsWith('/'), 'absolute path breaks in the app: ' + r);
      assert.ok(files.includes(r), 'missing from bundle: ' + r);
    }
  } finally { rmSync(tmp, { recursive: true, force: true }); }
});

test('patchInfoPlist adds the camera text and encryption flag once, keeps existing values', () => {
  const plist = '<?xml version="1.0"?>\n<plist version="1.0">\n<dict>\n\t<key>CFBundleName</key>\n\t<string>Checkers</string>\n</dict>\n</plist>\n';
  const out = patchInfoPlist(plist);
  assert.match(out, /<key>NSCameraUsageDescription<\/key>\n\t<string>Checkers uses the camera only to scan QR codes/);
  assert.match(out, /<key>ITSAppUsesNonExemptEncryption<\/key>\n\t<false\/>\n<\/dict>\n<\/plist>/);
  assert.equal(patchInfoPlist(out), out);
  const custom = plist.replace('</dict>', '\t<key>NSCameraUsageDescription</key>\n\t<string>Mine</string>\n</dict>');
  const out2 = patchInfoPlist(custom);
  assert.match(out2, /<string>Mine<\/string>/);
  assert.equal(out2.match(/NSCameraUsageDescription/g).length, 1);
  assert.throws(() => patchInfoPlist('<plist/>'), /dict/);
  assert.equal(PLIST_KEYS.NSCameraUsageDescription, CAMERA_TEXT);
  assert.doesNotMatch(CAMERA_TEXT, /[\u2013\u2014]/);
});

test('App Store icon is a 1024x1024 RGB PNG without alpha channel', () => {
  const buf = appStoreIcon(64); // small size keeps the test fast; same code path as 1024
  assert.deepEqual([...buf.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  assert.equal(buf.toString('ascii', 12, 16), 'IHDR');
  assert.equal(buf.readUInt32BE(16), 64);
  assert.equal(buf.readUInt32BE(20), 64);
  assert.equal(buf[24], 8);
  assert.equal(buf[25], 2, 'colour type 2 = RGB, no alpha');
  const idat = buf.indexOf('IDAT');
  const raw = inflateSync(buf.subarray(idat + 4, idat + 4 + buf.readUInt32BE(idat - 4)));
  assert.equal(raw.length, (64 * 3 + 1) * 64);
});

test('no signing material is committed in ios/', () => {
  const ignore = readFileSync(new URL('ios/.gitignore', root), 'utf8');
  for (const p of ['*.p12', '*.p8', '*.mobileprovision']) assert.ok(ignore.split('\n').includes(p), p);
  assert.match(ignore, /^\/\*$/m);
  let tracked;
  try { tracked = execFileSync('git', ['ls-files', 'ios'], { cwd: root, encoding: 'utf8' }).split('\n').filter(Boolean); }
  catch { tracked = readdirSync(new URL('ios/', root)).map(f => 'ios/' + f); }
  for (const f of tracked) assert.doesNotMatch(f, /\.(p12|p8|cer|mobileprovision|pem)$/i, f);
});
