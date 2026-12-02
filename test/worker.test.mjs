import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/worker.js';

const env = { ASSETS: { fetch: async () => new Response('asset') }, PROFILE_SIGNING_JWK: '' };

test('worker routes /api to the signing service and the rest to assets', async () => {
  assert.equal(await (await worker.fetch(new Request('http://x/'), env)).text(), 'asset');
  assert.equal(await (await worker.fetch(new Request('http://x/index.html'), env)).text(), 'asset');
  const r = await worker.fetch(new Request('http://x/api/key'), env);
  assert.equal(r.status, 503); // no key configured in this test
  assert.equal((await worker.fetch(new Request('http://x/api'), env)).status, 404);
});
