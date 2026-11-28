// The Worker's second lock: Cloudflare Access token checks, with a locally generated RSA key.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { accessEmail, resetAccessCache } from '../worker/src/access.js';

const TEAM = 'https://example-team.cloudflareaccess.com', AUD = 'aud-123';
const env = { ACCESS_TEAM_DOMAIN: TEAM, ACCESS_AUD: AUD, ALLOWED_EMAIL: 'riley@example.com, ops@example.com' };
const b64 = x => Buffer.from(x).toString('base64url');
const pair = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
const jwk = { ...(await crypto.subtle.exportKey('jwk', pair.publicKey)), kid: 'k1' };
const fetchKeys = async () => [jwk];
async function token(claims, header = { alg: 'RS256', kid: 'k1' }) {
  const head = b64(JSON.stringify(header)), body = b64(JSON.stringify(claims));
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', pair.privateKey, new TextEncoder().encode(head + '.' + body));
  return head + '.' + body + '.' + b64(new Uint8Array(sig));
}
const now = Date.now(), ok = { aud: [AUD], iss: TEAM, exp: now / 1000 + 600, email: 'Riley@Example.com' };
const req = t => new Request('https://trips.example.com/', { headers: t ? { 'Cf-Access-Jwt-Assertion': t } : {} });
const check = (t, e = env) => accessEmail(req(t), e, { fetchKeys, now });
beforeEach(() => resetAccessCache());

test('a valid token for an allowed email opens', async () => { assert.equal(await check(await token(ok)), 'riley@example.com'); });
test('a second allowed email opens too', async () => { assert.equal(await check(await token({ ...ok, email: 'ops@example.com' })), 'ops@example.com'); });
test('no token, a forged token or a broken one stays closed', async () => {
  assert.equal(await check(null), null);
  assert.equal(await check('forged.token.value'), null);
  const t = await token(ok); assert.equal(await check(t.slice(0, -4) + 'AAAA'), null);
});
test('wrong audience, issuer, email or an expired token stays closed', async () => {
  assert.equal(await check(await token({ ...ok, aud: ['other'] })), null);
  assert.equal(await check(await token({ ...ok, iss: 'https://evil.cloudflareaccess.com' })), null);
  assert.equal(await check(await token({ ...ok, email: 'someone@example.com' })), null);
  assert.equal(await check(await token({ ...ok, exp: now / 1000 - 1 })), null);
});
test('not configured means nothing opens', async () => {
  assert.equal(await check(await token(ok), { ...env, ACCESS_AUD: '' }), null);
  assert.equal(await check(await token(ok), { ...env, ALLOWED_EMAIL: '' }), null);
});
test('only RS256 is accepted', async () => { assert.equal(await check(await token(ok, { alg: 'HS256', kid: 'k1' })), null); });
