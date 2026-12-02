// Cloudflare Pages Function: every /api/* request lands here.
import { handle } from '../../shared/server.js';

export const onRequest = ({ request, env }) => handle(request, env);
