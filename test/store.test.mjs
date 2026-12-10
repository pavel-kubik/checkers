// Store listing kit (T6.3): privacy page, listing texts, screenshot sizes, feature graphic.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SIZES, LANGS, LANG_VARIANT, FEATURE, pixelSize, parseArgs, seedStorage, SCENES } from '../scripts/store-screenshots.mjs';
import { bundleList } from '../scripts/ios-bundle.mjs';
import { VARIANTS } from '../shared/engine.js';

const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const privacy = read('public/privacy.html');
const index = read('public/index.html');
const listing = JSON.parse(read('store/listing.json'));

test('privacy page is self-contained and works from file://', () => {
  assert.match(privacy, /<meta name="viewport"/);
  assert.doesNotMatch(privacy, /<script[^>]+src=/, 'no external scripts');
  assert.doesNotMatch(privacy, /<link[^>]+href="https?:/, 'no external stylesheets or fonts');
  assert.doesNotMatch(privacy, /<img[^>]+src="https?:/, 'no remote images');
  assert.doesNotMatch(privacy, /[–—]/, 'short hyphens only');
  assert.match(privacy, /href="index.html"/, 'back link to the game');
  assert.match(privacy, /Last updated \d{1,2} \w+ \d{4}/);
});

test('privacy page covers what the game sends and stores', () => {
  for (const s of ['device key', 'nickname', 'IP address', 'Hide my IP address', 'STUN', 'Cloudflare', 'Camera', 'Children', 'deletion', '2 days', '90 days', '20 minutes', '6 hours']) {
    assert.ok(privacy.includes(s), 'mentions ' + s);
  }
});

test('every screen footer links the privacy page with a 44 px target', () => {
  assert.match(index, /<footer class="ver"><span id="appVer"><\/span> · <a href="privacy.html" data-i18n="privacy">Privacy<\/a><\/footer>/);
  assert.match(index, /\.ver a\{[^}]*min-height:44px/);
});

test('long screen titles truncate instead of pushing the profile chip off screen', () => {
  assert.doesNotMatch(index, /header>\.row\{[^}]*min-width:auto/);
});

test('iOS bundle ships the privacy page', () => {
  assert.ok(bundleList(['index.html', 'privacy.html', 'sw.js']).includes('privacy.html'));
});

test('store texts fit the Google Play and App Store limits', () => {
  assert.equal(listing.privacyUrl, 'https://checkers.kubiklabs.eu/privacy.html');
  assert.deepEqual(Object.keys(listing).filter((k) => k.length === 2).sort(), [...LANGS].sort());
  for (const lang of LANGS) {
    const { play, ios } = listing[lang];
    const max = { title: 30, short: 80, full: 4000 };
    for (const [k, n] of Object.entries(max)) assert.ok(play[k].length > 0 && play[k].length <= n, `${lang} play.${k} ${play[k].length}/${n}`);
    const imax = { name: 30, subtitle: 30, promo: 170, keywords: 100 };
    for (const [k, n] of Object.entries(imax)) assert.ok(ios[k].length > 0 && ios[k].length <= n, `${lang} ios.${k} ${ios[k].length}/${n}`);
    assert.equal(ios.description, '@play.full', 'App Store description reuses the Play text');
    assert.doesNotMatch(ios.keywords, /, /, 'keywords: commas without spaces (spaces count)');
    for (const v of [play.title, play.short, play.full, ios.name, ios.subtitle, ios.promo, ios.keywords]) assert.doesNotMatch(v, /[–—]/);
  }
});

test('screenshot sizes match the store pixel sizes', () => {
  const want = { phone: [1080, 1920], tablet7: [1200, 1920], tablet10: [1600, 2560], iphone69: [1320, 2868], iphone65: [1284, 2778], ipad13: [2064, 2752] };
  for (const [k, [w, h]] of Object.entries(want)) assert.deepEqual(pixelSize(SIZES[k]), { w, h }, k);
  assert.deepEqual(Object.keys(SIZES).sort(), Object.keys(want).sort());
  assert.deepEqual(FEATURE, { w: 1024, h: 500 });
  const svg = read('store/feature-graphic.svg');
  assert.match(svg, /width="1024" height="500"/);
  assert.doesNotMatch(svg, /href="https?:|@import/, 'no remote fonts or images');
});

test('screenshot script options and seeded storage', () => {
  const d = parseArgs([]);
  assert.deepEqual(d.langs, LANGS);
  assert.deepEqual(d.sizes, Object.keys(SIZES));
  assert.deepEqual(parseArgs(['--lang', 'es', '--size', 'phone,ipad13', '--out', 'x']), { langs: ['es'], sizes: ['phone', 'ipad13'], out: 'x' });
  assert.throws(() => parseArgs(['--lang', 'xx']), /unknown language/);
  assert.throws(() => parseArgs(['--size', 'watch']), /unknown size/);
  assert.throws(() => parseArgs(['--bogus']), /unknown argument/);
  for (const l of LANGS) {
    assert.ok(VARIANTS[LANG_VARIANT[l]], l + ' variant exists');
    assert.deepEqual(seedStorage(l), { 'checkers.lang': l, 'checkers.variant': LANG_VARIANT[l], 'checkers.installHint.v1': 'no' });
  }
  assert.ok(SCENES.length >= 4 && SCENES.length <= 8, 'Play takes 2-8 screenshots per device type');
  assert.equal(new Set(SCENES.map(([n]) => n)).size, SCENES.length);
});
