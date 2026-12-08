// Zero-dependency local stand-in for `wrangler dev`:
// serves public/ and routes /api/* to the same handler the Worker uses,
// with an in-memory KV. Reads PROFILE_SIGNING_JWK from .dev.vars (generated if missing).
//   node scripts/dev-server.mjs [port]
//   DEV_COUNTRY=CZ node scripts/dev-server.mjs   (GET /api/whoami answers CZ)
import { createServer } from 'node:http';
import { readFile, writeFile, access } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { execFileSync } from 'node:child_process';
import { handle } from '../shared/server.js';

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

createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${port}`);
  if (url.pathname.startsWith('/api/')) {
    const chunks = []; for await (const c of req) chunks.push(c);
    const r = await handle(new Request(url, { method: req.method, headers: req.headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : Buffer.concat(chunks) }), env);
    res.writeHead(r.status, Object.fromEntries(r.headers)); res.end(Buffer.from(await r.arrayBuffer()));
    return;
  }
  const rel = normalize(url.pathname === '/' ? '/index.html' : url.pathname).replace(/^(\.\.[/\\])+/, '');
  try {
    const body = await readFile(join(root, 'public', rel));
    res.writeHead(200, { 'content-type': TYPES[extname(rel)] || 'application/octet-stream' }); res.end(body);
  } catch { res.writeHead(404); res.end('not found'); }
}).listen(port, () => console.log(`Checkers dev server on http://localhost:${port}`));
