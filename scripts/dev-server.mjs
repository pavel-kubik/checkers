// Zero-dependency local stand-in for `wrangler dev`:
// serves public/ and routes /api/* to the same handler the Worker uses,
// with an in-memory KV. Reads PROFILE_SIGNING_JWK from .dev.vars (generated if missing).
//   node scripts/dev-server.mjs [port]
//   DEV_COUNTRY=CZ node scripts/dev-server.mjs   (GET /api/whoami answers CZ)
// /api/match (quick match and rooms) runs the same Matchmaker as the Durable Object,
// over a minimal WebSocket implementation (text frames only, no rate limit).
import { createServer } from 'node:http';
import { readFile, writeFile, access } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { handle } from '../shared/server.js';
import { Matchmaker, roomCode, rejoinParams } from '../shared/match.js';
import { Counter, isStatsPath, statsRoute } from '../shared/stats.js';
import { ASSETLINKS_PATH, assetLinksRoute } from '../shared/assetlinks.js';

const root = new URL('..', import.meta.url).pathname;
const varsPath = join(root, '.dev.vars');
try { await access(varsPath); } catch {
  await writeFile(varsPath, execFileSync(process.execPath, [join(root, 'scripts/gen-key.mjs')]));
  console.log('Generated .dev.vars with a fresh signing key');
}
const env = Object.fromEntries((await readFile(varsPath, 'utf8')).split('\n').filter(Boolean)
  .map(l => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
if (process.env.DEV_COUNTRY) env.DEV_COUNTRY = process.env.DEV_COUNTRY; // stands in for request.cf.country
const mem = new Map();
env.PROFILES = {
  async get(k, type) { const v = mem.get(k); return v == null ? null : type === 'json' ? JSON.parse(v) : v; },
  async put(k, v) { mem.set(k, v); },
};

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.json': 'application/json', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.png': 'image/png' };
const port = Number(process.argv[2] || 8788);

const mm = new Matchmaker();
// Usage counters in memory (the Worker keeps them in the "stats" Durable Object).
const statMem = new Map();
const counter = new Counter({
  async get(k) { return statMem.get(k); }, async put(k, v) { statMem.set(k, v); },
  async delete(k) { statMem.delete(k); }, async list({ prefix }) { return new Map([...statMem].filter(([k]) => k.startsWith(prefix))); },
});
// Minimal RFC 6455 server side: handshake, unmasking client text frames, unmasked replies.
function wsAccept(req, socket) {
  const key = req.headers['sec-websocket-key'];
  socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' +
    createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64') + '\r\n\r\n');
  const frame = (op, payload) => {
    const n = payload.length, head = n < 126 ? Buffer.from([0x80 | op, n]) : n < 65536 ? Buffer.from([0x80 | op, 126, n >> 8, n & 255]) : null;
    if (head) socket.write(Buffer.concat([head, payload]));
  };
  const ws = {
    open: true,
    send(t) { if (this.open) frame(1, Buffer.from(t)); },
    close() { if (!this.open) return; this.open = false; frame(8, Buffer.alloc(0)); socket.end(); mm.close(ws); },
  };
  let buf = Buffer.alloc(0);
  socket.on('data', d => {
    buf = Buffer.concat([buf, d]);
    while (buf.length >= 2) {
      const op = buf[0] & 15; let n = buf[1] & 127, off = 2;
      if (n === 126) { if (buf.length < 4) return; n = buf.readUInt16BE(2); off = 4; }
      else if (n === 127) { ws.close(); return; }
      if (buf.length < off + 4 + n) return;
      const mask = buf.subarray(off, off + 4), data = Buffer.from(buf.subarray(off + 4, off + 4 + n));
      for (let i = 0; i < n; i++) data[i] ^= mask[i & 3];
      buf = buf.subarray(off + 4 + n);
      if (op === 1) mm.message(ws, data.toString());
      else if (op === 8) { ws.close(); return; }
    }
  });
  socket.on('close', () => { ws.open = false; mm.close(ws); });
  socket.on('error', () => { ws.open = false; mm.close(ws); });
  return ws;
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${port}`);
  if (url.pathname === ASSETLINKS_PATH) { // ANDROID_CERT_SHA256 in .dev.vars, like the Worker secret
    const r = assetLinksRoute(new Request(url, { method: req.method }), env);
    res.writeHead(r.status, Object.fromEntries(r.headers)); res.end(Buffer.from(await r.arrayBuffer()));
    return;
  }
  if (url.pathname.startsWith('/api/')) {
    const chunks = []; for await (const c of req) chunks.push(c);
    const r = await (isStatsPath(url.pathname) ? (rq) => statsRoute(rq, env, counter) : (rq) => handle(rq, env))(new Request(url, { method: req.method, headers: req.headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : Buffer.concat(chunks) }));
    res.writeHead(r.status, Object.fromEntries(r.headers)); res.end(Buffer.from(await r.arrayBuffer()));
    return;
  }
  const rel = normalize(url.pathname === '/' ? '/index.html' : url.pathname).replace(/^(\.\.[/\\])+/, '');
  try {
    const body = await readFile(join(root, 'public', rel));
    res.writeHead(200, { 'content-type': TYPES[extname(rel)] || 'application/octet-stream' }); res.end(body);
  } catch { res.writeHead(404); res.end('not found'); }
});
server.on('upgrade', (req, socket) => {
  const url = new URL(req.url, `http://localhost:${port}`), a = url.searchParams.get('a');
  const q = url.searchParams, rj = a === 'rejoin' ? rejoinParams(q.get('gid'), q.get('side'), q.get('host')) : null;
  if (url.pathname !== '/api/match' || !['queue', 'room', 'join', 'rejoin'].includes(a) || (a === 'join' && !roomCode(q.get('code'))) || (a === 'rejoin' && !rj)) {
    socket.end('HTTP/1.1 400 Bad Request\r\n\r\n'); return;
  }
  mm.connect(wsAccept(req, socket), a, a === 'rejoin' ? rj : q.get('code'), q.get('v'));
});
server.listen(port, () => console.log(`Checkers dev server on http://localhost:${port}`));
