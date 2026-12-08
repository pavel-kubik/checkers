// End-to-end check of ending an online game, with two real Chromium browsers over WebRTC.
// Loopback is too fast to show messages lost on close, so the "slow" browser delays every
// data channel send by SLOW_MS (patched in before the page loads); the app is not changed.
//
// Usage: node scripts/e2e-online.mjs   (needs Playwright with Chromium; not an npm dependency -
// CI installs it in the e2e job, locally use any Playwright install on NODE_PATH or in node_modules)
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require('playwright')); } catch (e) {
  console.error('Playwright is not installed: npm i --no-save playwright && npx playwright install chromium');
  process.exit(1);
}

const PORT = 8790, BASE = `http://localhost:${PORT}`, SLOW_MS = 600;
const root = fileURLToPath(new URL('..', import.meta.url));

// Runs in the page before the app: slow or drop data channel sends, and record pc.close().
function patch({ slowMs, dropResign }) {
  const send = RTCDataChannel.prototype.send;
  RTCDataChannel.prototype.send = function (d) {
    if (dropResign && typeof d === 'string' && d.includes('"t":"resign"')) return;
    if (!slowMs) return send.call(this, d);
    setTimeout(() => { try { if (this.readyState === 'open') send.call(this, d); } catch (e) {} }, slowMs);
  };
  const close = RTCPeerConnection.prototype.close;
  window.__pcClosedAt = [];
  RTCPeerConnection.prototype.close = function () { window.__pcClosedAt.push(performance.now()); return close.call(this); };
}

async function pair(browser, aPatch) {
  const errors = [];
  const make = async (opts, p) => {
    const ctx = await browser.newContext(opts);
    if (p) await ctx.addInitScript(patch, p);
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(BASE + '/#home');
    await page.click('#goManual');
    return page;
  };
  const A = await make({ viewport: { width: 360, height: 640 }, hasTouch: true }, aPatch);
  const B = await make({ viewport: { width: 1280, height: 800 } }, null);
  await Promise.all([A.click('#quickBtn'), B.click('#quickBtn')]);
  for (const p of [A, B]) await p.waitForFunction(() => location.hash === '#game', null, { timeout: 30000 });
  await A.waitForTimeout(SLOW_MS + 1500); // hello and certificates arrive through the slow channel too
  return { A, B, errors };
}
const overlay = (p) => p.evaluate(() => ({
  open: document.getElementById('overDlg').open,
  title: document.getElementById('overTtl').textContent,
  sub: document.getElementById('overSub').textContent,
  end: document.getElementById('overEnd').hidden ? '' : document.getElementById('overEnd').textContent,
}));
// Resign from the menu, then leave in the same tick (the fastest possible tap on Home).
const resignAndLeave = (p) => p.evaluate(() => {
  document.getElementById('resignBtn').click();
  history.replaceState(null, '', '#home');
  window.dispatchEvent(new HashChangeEvent('hashchange'));
  return performance.now();
});

const cases = {
  async 'slow network: resign then Home at once - opponent sees the resignation'(browser) {
    const { A, B, errors } = await pair(browser, { slowMs: SLOW_MS });
    await resignAndLeave(A);
    await B.waitForFunction(() => document.getElementById('overDlg').open, null, { timeout: 8000 });
    const b = await overlay(B);
    if (b.title !== 'You win!' || !/ resigned$/.test(b.sub)) throw new Error('B: ' + JSON.stringify(b));
    await A.waitForFunction(() => window.__pcClosedAt.length > 0, null, { timeout: 5000 });
    return errors;
  },
  async 'slow network: leave a running game - opponent wins by "left the game"'(browser) {
    const { A, B, errors } = await pair(browser, { slowMs: SLOW_MS });
    await A.evaluate(() => history.back());
    await A.waitForSelector('#leaveDlg[open]');
    const txt = await A.textContent('#leaveTxt');
    if (!/resigns this game/.test(txt)) throw new Error('leave text: ' + txt);
    await A.click('#leaveGo');
    await B.waitForFunction(() => document.getElementById('overDlg').open, null, { timeout: 8000 });
    const b = await overlay(B);
    if (b.title !== 'You win!' || !/ left the game$/.test(b.sub)) throw new Error('B: ' + JSON.stringify(b));
    return errors;
  },
  async 'resign and stay - status line ends at "Opponent notified"'(browser) {
    const { A, B, errors } = await pair(browser, { slowMs: SLOW_MS });
    await A.evaluate(() => document.getElementById('resignBtn').click());
    await A.waitForFunction(() => document.getElementById('overDlg').open, null, { timeout: 5000 });
    await A.waitForFunction(() => /Opponent notified/.test(document.getElementById('overEnd').textContent), null, { timeout: 5000 });
    await B.waitForFunction(() => document.getElementById('overDlg').open, null, { timeout: 5000 });
    const b = await overlay(B);
    if (b.title !== 'You win!') throw new Error('B: ' + JSON.stringify(b));
    return errors;
  },
  async 'resign is lost - resigner sees "Could not reach" and closes after the cap'(browser) {
    const { A, errors } = await pair(browser, { dropResign: true });
    await A.evaluate(() => document.getElementById('resignBtn').click());
    await A.waitForFunction(() => /Could not reach your opponent/.test(document.getElementById('overEnd').textContent), null, { timeout: 6000 });
    const t0 = await A.evaluate(() => { history.replaceState(null, '', '#home'); window.dispatchEvent(new HashChangeEvent('hashchange')); return performance.now(); });
    await A.waitForFunction(() => window.__pcClosedAt.length > 0, null, { timeout: 5000 });
    const dt = (await A.evaluate(() => window.__pcClosedAt[0])) - t0;
    if (dt > 4000) throw new Error('closed after ' + Math.round(dt) + ' ms');
    return errors;
  },
};

const server = spawn(process.execPath, ['scripts/dev-server.mjs', String(PORT)], { cwd: root, stdio: ['ignore', 'pipe', 'inherit'] });
await new Promise((res, rej) => {
  server.stdout.on('data', (d) => { if (String(d).includes('dev server on')) res(); });
  server.on('exit', (c) => rej(new Error('dev server exited ' + c)));
});
const browser = await chromium.launch();
let failed = 0;
for (const [name, run] of Object.entries(cases)) {
  try {
    const errors = await run(browser);
    if (errors.length) throw new Error('page errors: ' + errors.join(' | '));
    console.log('ok -', name);
  } catch (e) { failed++; console.log('not ok -', name, '\n   ', e.message); }
  for (const c of browser.contexts()) await c.close();
}
await browser.close();
server.kill();
console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
