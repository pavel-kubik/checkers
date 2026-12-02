// Cloudflare Worker entry: /api/* goes to the profile signing service,
// everything else is served from static assets (public/).
import { handle } from '../shared/server.js';

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (pathname === '/api' || pathname.startsWith('/api/')) return handle(request, env);
    return env.ASSETS.fetch(request);
  },
};
