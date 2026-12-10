// Store screenshots and the Google Play feature graphic (T6.3).
//   node scripts/store-screenshots.mjs [--lang en,es] [--size phone,tablet10] [--out store/out]
// Starts the local dev server (scripts/dev-server.mjs) on a free port, opens the game in
// headless Chromium (Playwright) and saves one PNG per scene, store size and language:
//   store/out/<lang>/<size>/<n>-<scene>.png  and  store/out/feature-graphic.png (1024x500)
// The output folder is not committed (.gitignore); upload the files in the store consoles.
// Playwright is a build tool only, not a dependency of the game: `npm i -g playwright`
// (or any install that `import('playwright')` can find) plus `npx playwright install chromium`.
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

// CSS viewport x device scale = exact pixel size each store accepts.
export const SIZES = {
  phone:    { w: 360, h: 640, scale: 3, store: 'Google Play phone (1080x1920)' },
  tablet7:  { w: 600, h: 960, scale: 2, store: 'Google Play 7-inch tablet (1200x1920)' },
  tablet10: { w: 800, h: 1280, scale: 2, store: 'Google Play 10-inch tablet (1600x2560)' },
  iphone69: { w: 440, h: 956, scale: 3, store: 'App Store iPhone 6.9-inch (1320x2868)' },
  iphone65: { w: 428, h: 926, scale: 3, store: 'App Store iPhone 6.5-inch (1284x2778)' },
  ipad13:   { w: 1032, h: 1376, scale: 2, store: 'App Store iPad 13-inch (2064x2752)' },
};
export const LANGS = ['en', 'es'];
// Rules shown in the game scenes: the default for each listing language.
export const LANG_VARIANT = { en: 'english', es: 'spanish' };
export const FEATURE = { w: 1024, h: 500 };
export const pixelSize = (s) => ({ w: s.w * s.scale, h: s.h * s.scale });

// Parses --lang/--size/--out; unknown values are an error so a typo does not silently skip.
export function parseArgs(argv) {
  const o = { langs: LANGS, sizes: Object.keys(SIZES), out: join(ROOT, 'store', 'out') };
  for (let i = 0; i < argv.length; i++) {
    const [k, v] = [argv[i], argv[i + 1]];
    if (k === '--lang') { o.langs = v.split(','); i++; }
    else if (k === '--size') { o.sizes = v.split(','); i++; }
    else if (k === '--out') { o.out = v; i++; }
    else throw new Error('unknown argument ' + k);
  }
  for (const l of o.langs) if (!LANGS.includes(l)) throw new Error('unknown language ' + l + ' (use ' + LANGS.join(',') + ')');
  for (const s of o.sizes) if (!SIZES[s]) throw new Error('unknown size ' + s + ' (use ' + Object.keys(SIZES).join(',') + ')');
  return o;
}

// localStorage before the page starts: language, rules, no install card.
export function seedStorage(lang) {
  return { 'checkers.lang': lang, 'checkers.variant': LANG_VARIANT[lang], 'checkers.installHint.v1': 'no' };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Plays `n` moves for whoever may move: picks a movable piece, then target squares
// until the move is done (multi-step captures included).
async function playMoves(page, n, pick = 0) {
  for (let k = 0; k < n; k++) {
    await page.waitForSelector('#board .pc.can', { timeout: 15000 });
    const pcs = await page.$$('#board .pc.can');
    await pcs[(pick + k * 3) % pcs.length].click();
    for (let step = 0; step < 12; step++) {
      const tg = await page.$('#board .sq.tgt');
      if (!tg) break;
      await tg.click();
      await sleep(80);
    }
    await sleep(500);
  }
}

// Each scene leaves the page in the state to capture. Names become file names.
export const SCENES = [
  ['home', async () => {}],
  ['vs-computer', async (page) => {
    await page.click('#goOffline'); await page.click('#goAI');
    await page.click('#lvlSeg [data-v="4"]'); await page.click('#startAI');
    for (let k = 0; k < 6; k++) { await playMoves(page, 1, k); await page.waitForSelector('#board .pc.can', { timeout: 20000 }); }
  }],
  ['invite-friend', async (page) => {
    await page.click('#goFriend');
    await page.waitForFunction(() => [...document.querySelectorAll('#scrOnline .qr, #scrOnline canvas, #scrOnline svg')].some((e) => e.offsetParent && e.getBoundingClientRect().height > 80), null, { timeout: 15000 });
  }],
  ['rules', async (page) => {
    await page.click('#goOffline'); await page.click('#goAI'); await page.click('#varAI');
    await page.waitForSelector('#varDlg[open]');
  }],
  ['two-players', async (page) => {
    await page.click('#goOffline'); await page.click('#goLocal');
    await playMoves(page, 9, 1);
  }],
];

const freePort = () => new Promise((res, rej) => {
  const s = createServer(); s.on('error', rej);
  s.listen(0, () => { const p = s.address().port; s.close(() => res(p)); });
});

async function startServer() {
  const port = await freePort();
  const proc = spawn(process.execPath, [join(ROOT, 'scripts', 'dev-server.mjs'), String(port)], { stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise((res, rej) => {
    proc.on('exit', (c) => rej(new Error('dev server exited with ' + c)));
    proc.stdout.on('data', (d) => { if (String(d).includes('http://localhost')) res(); });
  });
  return { url: `http://localhost:${port}/`, stop: () => proc.kill() };
}

async function main() {
  const opt = parseArgs(process.argv.slice(2));
  let chromium;
  try { ({ chromium } = await import('playwright')); }
  catch { try { ({ chromium } = createRequire(import.meta.url)('playwright')); } catch {} }
  if (!chromium) { console.error('Playwright not found: npm i -g playwright && npx playwright install chromium'); process.exit(1); }
  const srv = await startServer();
  const browser = await chromium.launch();
  let fails = 0;
  try {
    mkdirSync(opt.out, { recursive: true });
    const fg = await browser.newPage({ viewport: { width: FEATURE.w, height: FEATURE.h } });
    await fg.goto(pathToFileURL(join(ROOT, 'store', 'feature-graphic.svg')).href);
    await fg.screenshot({ path: join(opt.out, 'feature-graphic.png') });
    await fg.close();
    for (const lang of opt.langs) for (const size of opt.sizes) {
      const s = SIZES[size], dir = join(opt.out, lang, size);
      mkdirSync(dir, { recursive: true });
      for (const [i, [name, run]] of SCENES.entries()) {
        const ctx = await browser.newContext({ viewport: { width: s.w, height: s.h }, deviceScaleFactor: s.scale, hasTouch: true, isMobile: s.w < 700, locale: lang, reducedMotion: 'reduce' });
        await ctx.addInitScript((seed) => { for (const [k, v] of Object.entries(seed)) localStorage.setItem(k, v); }, seedStorage(lang));
        const page = await ctx.newPage();
        const errors = [];
        page.on('pageerror', (e) => errors.push(e.message));
        try {
          await page.goto(srv.url);
          await page.waitForSelector('#scrHome:not([hidden])');
          await sleep(400);
          await run(page);
          await sleep(600);
          const file = join(dir, `${i + 1}-${name}.png`);
          await page.screenshot({ path: file });
          console.log((errors.length ? 'page errors ' + errors.join('; ') + ' ' : '') + file);
          if (errors.length) fails++;
        } catch (e) { fails++; console.error(`${lang} ${size} ${name}: ${e.message}`); }
        await ctx.close();
      }
    }
  } finally { await browser.close(); srv.stop(); }
  if (fails) { console.error(fails + ' scene(s) failed'); process.exit(1); }
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) main();
