// Auto update (UPDATE block in public/index.html): fingerprint of the inline code, its
// extraction from the page source, the reload decision and how the page wires it up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const pub = (p) => readFileSync(new URL('../public/' + p, import.meta.url), 'utf8');
const html = pub('index.html');
const block = (a, b) => html.slice(html.indexOf(a), html.indexOf(b));
const U = new Function(block('/*UPDATE*/', '/*END UPDATE*/') + 'return {fingerprint,inlineCode,updateAction,UPDATE_EVERY_MS,UPDATE_MIN_GAP_MS};')();
const script = html.slice(html.indexOf('/*END UPDATE*/'));

test('fingerprint: 16 hex digits, stable, sensitive to any change and to how texts are split', () => {
  const f = U.fingerprint(['body{}', 'let a=1;']);
  assert.match(f, /^[0-9a-f]{16}$/);
  assert.equal(U.fingerprint(['body{}', 'let a=1;']), f);
  assert.notEqual(U.fingerprint(['body{}', 'let a=2;']), f);
  assert.notEqual(U.fingerprint(['body{}let a=1;']), f, 'the split between blocks counts');
  assert.notEqual(U.fingerprint([]), U.fingerprint(['']));
  const seen = new Set();
  for (let i = 0; i < 5000; i++) seen.add(U.fingerprint(['x' + i]));
  assert.equal(seen.size, 5000, 'no collisions on small inputs');
});

test('inlineCode: inline scripts and styles in order, skips src scripts, keeps text as is', () => {
  const src = '<head><script>a<b</script><style media="x">p{}</style><script src="v.js"></script>' +
    '<script type="module" >m()</script></head><body><SCRIPT>B</SCRIPT ></body>';
  assert.deepEqual(U.inlineCode(src), ['a<b', 'p{}', 'm()', 'B']);
  assert.deepEqual(U.inlineCode(''), []);
});

test('the page itself: inline code is the manifest script, the style and the app script', () => {
  const parts = U.inlineCode(html);
  assert.equal(parts.length, 3);
  assert.match(parts[0], /manifest/);
  assert.match(parts[1], /^\s*:root|--felt/);
  assert.ok(parts[2].includes('/*UPDATE*/') && parts[2].includes('checkUpdate'), 'the app script');
  assert.ok(!parts.some((p) => p.includes('QR=')), 'vendor files are not inline');
  // A deploy that changes any of it changes the fingerprint.
  const changed = html.replace('/*END UPDATE*/', '/*END UPDATE*/ ');
  assert.notEqual(U.fingerprint(U.inlineCode(changed)), U.fingerprint(parts));
});

test('updateAction: same or unknown version does nothing, a new one reloads only when safe', () => {
  assert.equal(U.updateAction('a', 'a', true), 'none');
  assert.equal(U.updateAction('', 'b', true), 'none', 'file:// has no local fingerprint');
  assert.equal(U.updateAction('a', '', true), 'none');
  assert.equal(U.updateAction('a', 'b', true), 'reload');
  assert.equal(U.updateAction('a', 'b', false), 'wait');
});

test('wiring: hosted page only, no-store fetch, service worker update, safe moments, no reload in a game', () => {
  assert.match(script, /const APP_FP=\/\^https\?:\$\/\.test\(location\.protocol\)\?fingerprint\(\[\.\.\.document\.querySelectorAll\('script:not\(\[src\]\),style'\)\]/);
  assert.match(script, /fetch\(location\.pathname,\{cache:'no-store'\}\)/);
  assert.match(script, /reg\.update\(\)/);
  assert.match(script, /const updSafe=\(\)=>screen!=='game'&&!running\(\)&&L\.phase==='idle'&&!peer&&!document\.querySelector\('dialog\[open\]'\)/);
  assert.match(script, /visibilitychange',\(\)=>\{if\(document\.hidden\)maybeReload\(\);else checkUpdate\(\);\}/);
  assert.match(script, /addEventListener\('online'/);
  assert.ok(U.UPDATE_EVERY_MS >= 10 * 60 * 1000 && U.UPDATE_MIN_GAP_MS >= 30 * 1000, 'checks stay rare');
});

test('the page is never served stale from the HTTP cache', () => {
  const h = pub('_headers');
  for (const path of ['/', '/index.html', '/sw.js']) assert.match(h, new RegExp('\\n' + path.replace(/[./]/g, '\\$&') + '\\n  Cache-Control: no-cache'), path);
});

test('version at the bottom: short fingerprint, local file label, hidden in a game, every language', () => {
  const V = new Function(block('/*UPDATE*/', '/*END UPDATE*/') + 'return {shortVer};')();
  assert.equal(V.shortVer('57670c4ae867babd'), '57670c4');
  assert.equal(V.shortVer(''), '');
  assert.match(html, /<footer class="ver"><span id="appVer"><\/span> · <a href="privacy.html" data-i18n="privacy">Privacy<\/a><\/footer>/);
  assert.match(html, /body\.ingame \.ver\{display:none\}/);
  assert.match(script, /function renderVer\(\)\{\$\('appVer'\)\.textContent=t\('ver',\{v:APP_FP\?shortVer\(APP_FP\):t\('ver\.local'\)\}\);\}/);
  assert.match(script, /applyLang\(\);renderChip\(\);renderPwa\(\);renderVer\(\);/, 'follows a language switch');
  assert.match(script, /applyLang\(\);\nrenderPwa\(\);renderVer\(\);/, 'rendered at boot in the chosen language');
});
