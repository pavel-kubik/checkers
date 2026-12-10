// Builds the offline web bundle for the iOS app (T6.2, Capacitor wrapper in ios/).
//   node scripts/ios-bundle.mjs
// - copies public/ to ios/www/ without the hosting-only files (Cloudflare headers,
//   service worker, web manifest): inside the app the page runs from capacitor://localhost,
//   which the page treats like file:// (offline play, invite links point at the hosted game)
// - writes ios/assets/icon-only.png (1024x1024, opaque) for `npx @capacitor/assets generate`
// - once the Xcode project exists (ios/native/), adds the camera usage text to Info.plist
//   so the in-app QR scanner may ask for the camera (iOS kills the app without it)
// Zero dependencies; run it before every `npx cap sync ios`.
import { readdirSync, statSync, mkdirSync, rmSync, copyFileSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pixels, png } from './gen-icons.mjs';

// Paths relative to public/ that only make sense on the hosted site.
export const BUNDLE_SKIP = ['_headers', 'sw.js', 'manifest.webmanifest'];

// Keep only the files the app needs: drop hosting-only files and dotfiles.
export function bundleList(files) {
  return files
    .map(f => f.split(sep).join('/'))
    .filter(f => !BUNDLE_SKIP.includes(f) && !f.split('/').some(p => p.startsWith('.')))
    .sort();
}

export const CAMERA_TEXT = 'Checkers uses the camera only to scan QR codes from another player or device.';
export const PLIST_KEYS = {
  NSCameraUsageDescription: CAMERA_TEXT,
  ITSAppUsesNonExemptEncryption: false, // only standard HTTPS/WebRTC crypto: no export compliance questions per upload
};

const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// Adds the keys in PLIST_KEYS to an Info.plist (XML) unless they are already there.
// Existing values are never changed, so a text edited in Xcode is kept.
export function patchInfoPlist(xml) {
  const end = xml.lastIndexOf('</dict>');
  if (end < 0) throw new Error('Info.plist: no top-level <dict>');
  let add = '';
  for (const [k, v] of Object.entries(PLIST_KEYS)) {
    if (xml.includes(`<key>${k}</key>`)) continue;
    add += `\t<key>${k}</key>\n\t${typeof v === 'boolean' ? `<${v}/>` : `<string>${esc(v)}</string>`}\n`;
  }
  return add ? xml.slice(0, end) + add + xml.slice(end) : xml;
}

function walk(dir, base = dir) {
  return readdirSync(dir).flatMap(n => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? walk(p, base) : [relative(base, p)];
  });
}

// App Store icon: 1024x1024 RGB PNG. Apple rejects icons with an alpha channel, so the
// square (maskable) art is drawn opaque and the alpha bytes are dropped.
export function appStoreIcon(size = 1024) {
  const rgba = pixels(size, false), rgb = Buffer.alloc(size * size * 3);
  for (let i = 0, j = 0; i < rgba.length; i += 4, j += 3) rgba.copy(rgb, j, i, i + 3);
  return png(size, size, rgb, 3);
}

export function buildBundle(root) {
  const pub = join(root, 'public'), www = join(root, 'ios', 'www');
  rmSync(www, { recursive: true, force: true });
  const files = bundleList(walk(pub));
  for (const f of files) {
    mkdirSync(join(www, f, '..'), { recursive: true });
    copyFileSync(join(pub, f), join(www, f));
  }
  return files;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const files = buildBundle(root);
  console.log(`ios/www: ${files.length} files (${files.join(', ')})`);
  const assets = join(root, 'ios', 'assets');
  mkdirSync(assets, { recursive: true });
  writeFileSync(join(assets, 'icon-only.png'), appStoreIcon());
  console.log('wrote ios/assets/icon-only.png (1024x1024)');
  const plist = join(root, 'ios', 'native', 'App', 'App', 'Info.plist');
  if (existsSync(plist)) {
    const before = readFileSync(plist, 'utf8'), after = patchInfoPlist(before);
    if (after !== before) { writeFileSync(plist, after); console.log('Info.plist: added ' + Object.keys(PLIST_KEYS).filter(k => !before.includes(`<key>${k}</key>`)).join(', ')); }
  } else console.log('no Xcode project yet: run `npx cap add ios` in ios/, then this script again');
}
