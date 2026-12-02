// Generates the server signing key (ECDSA P-256) as a private JWK.
//   node scripts/gen-key.mjs > .dev.vars          (local dev)
//   node scripts/gen-key.mjs --raw | npx wrangler pages secret put PROFILE_SIGNING_JWK --project-name checkers
const { privateKey } = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
const jwk = JSON.stringify(await crypto.subtle.exportKey('jwk', privateKey));
if (process.argv.includes('--raw')) process.stdout.write(jwk);
else process.stdout.write(`PROFILE_SIGNING_JWK=${jwk}\nPROFILE_KID=k1\n`);
