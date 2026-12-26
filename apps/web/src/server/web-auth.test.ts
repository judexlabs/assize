import { describe, expect, it } from 'vite-plus/test';
import type { AssizeEnv } from './env.ts';
import { handleAuthRoute, readWebSession } from './web-auth.ts';

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) {
    binary += String.fromCodePoint(byte);
  }
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

function makeEnv(): AssizeEnv {
  return {
    DB: {} as AssizeEnv['DB'],
    ASSIZE_BUNDLES_BUCKET: {} as AssizeEnv['ASSIZE_BUNDLES_BUCKET'],
    EVAL_WORKFLOW: {} as AssizeEnv['EVAL_WORKFLOW'],
    EPHEMERAL_KEY_VAULT: {} as AssizeEnv['EPHEMERAL_KEY_VAULT'],
    SANDBOX: {} as AssizeEnv['SANDBOX'],
    OIDC_ISSUER_URL: 'https://sso.example.org',
    OIDC_CLIENT_ID: 'assize',
    OIDC_CLIENT_SECRET: 'test-client-secret',
    BILLING_API_URL: 'https://sso.example.org',
    SESSION_SECRET: 'test-session-secret-0123456789',
    APP_URL: 'https://assize.example.org',
  };
}

describe('host-only OIDC web auth', () => {
  it('completes PKCE login redirect, verifies EdDSA id_token via JWKS, and rejects tampered cookies', async () => {
    const env = makeEnv();
    const pair = (await crypto.subtle.generateKey({ name: 'Ed25519' }, true, [
      'sign',
      'verify',
    ])) as CryptoKeyPair;
    const publicJwk = (await crypto.subtle.exportKey('jwk', pair.publicKey)) as JsonWebKey;
    const nowSec = Math.floor(Date.now() / 1000);

    const loginRes = await handleAuthRoute(
      new Request('https://assize.example.org/api/auth/login?returnTo=/runs/new'),
      env,
      {
        fetchImpl: () =>
          Promise.resolve(
            new Response(
              JSON.stringify({
                authorization_endpoint: 'https://sso.example.org/api/auth/oauth2/authorize',
                token_endpoint: 'https://sso.example.org/api/auth/oauth2/token',
                jwks_uri: 'https://sso.example.org/api/auth/jwks',
              }),
              { status: 200 },
            ),
          ),
      },
    );
    if (!loginRes) throw new Error('Expected login redirect response');
    expect(loginRes.status).toBe(302);
    const location = new URL(loginRes.headers.get('location') ?? '');
    expect(location.searchParams.get('client_id')).toBe('assize');
    expect(location.searchParams.get('code_challenge_method')).toBe('S256');
    const state = location.searchParams.get('state') ?? '';
    const nonce = location.searchParams.get('nonce') ?? '';
    const txCookie = (loginRes.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
    expect(txCookie.startsWith('__Host-assize_oidc_tx=')).toBe(true);

    const enc = new TextEncoder();
    const headerB64 = toBase64Url(enc.encode(JSON.stringify({ alg: 'EdDSA', kid: 'k1' })));
    const payloadB64 = toBase64Url(
      enc.encode(
        JSON.stringify({
          iss: 'https://sso.example.org',
          aud: 'assize',
          sub: 'usr_123',
          email: 'builder@example.org',
          name: 'Builder',
          nonce,
          exp: nowSec + 300,
        }),
      ),
    );
    const sig = new Uint8Array(
      await crypto.subtle.sign(
        { name: 'Ed25519' },
        pair.privateKey,
        enc.encode(`${headerB64}.${payloadB64}`),
      ),
    );
    const idToken = `${headerB64}.${payloadB64}.${toBase64Url(sig)}`;

    const callbackRes = await handleAuthRoute(
      new Request(`https://assize.example.org/api/auth/callback?code=abc&state=${state}`, {
        headers: { cookie: txCookie },
      }),
      env,
      {
        fetchImpl: function strictFetch(this: unknown, url) {
          if (this !== undefined && this !== globalThis) {
            throw new TypeError('Illegal invocation');
          }
          const s = typeof url === 'string' ? url : url instanceof URL ? url.toString() : url.url;
          if (s.includes('openid-configuration')) {
            return Promise.resolve(
              new Response(
                JSON.stringify({
                  authorization_endpoint: 'https://sso.example.org/api/auth/oauth2/authorize',
                  token_endpoint: 'https://sso.example.org/api/auth/oauth2/token',
                  jwks_uri: 'https://sso.example.org/api/auth/jwks',
                }),
                { status: 200 },
              ),
            );
          }
          if (s.includes('/token')) {
            return Promise.resolve(
              new Response(JSON.stringify({ id_token: idToken }), { status: 200 }),
            );
          }
          return Promise.resolve(
            new Response(JSON.stringify({ keys: [{ ...publicJwk, kid: 'k1' }] }), { status: 200 }),
          );
        },
      },
    );
    if (!callbackRes) throw new Error('Expected callback response');
    expect(callbackRes.status).toBe(302);
    expect(callbackRes.headers.get('location')).toBe('https://assize.example.org/runs/new');

    const sessionCookie = (callbackRes.headers.getSetCookie()[1] ?? '').split(';')[0] ?? '';
    expect(sessionCookie.startsWith('__Host-assize_session=')).toBe(true);

    const session = await readWebSession(
      new Request('https://assize.example.org/catalog', { headers: { cookie: sessionCookie } }),
      env,
    );
    expect(session).toEqual({
      userId: 'usr_123',
      email: 'builder@example.org',
      name: 'Builder',
    });

    const tampered = await readWebSession(
      new Request('https://assize.example.org/catalog', {
        headers: { cookie: `${sessionCookie}x` },
      }),
      env,
    );
    expect(tampered).toBeNull();
  });
});
