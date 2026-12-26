import type { AssizeEnv } from './env.ts';

export interface WebSessionUser {
  userId: string;
  email: string;
  name: string;
}

interface SignedTxPayload {
  v: 1;
  state: string;
  nonce: string;
  codeVerifier: string;
  returnTo: string;
  exp: number;
}

interface SignedSessionPayload {
  v: 1;
  userId: string;
  email: string;
  name: string;
  exp: number;
}

interface OidcDiscovery {
  authorizationEndpoint: string;
  tokenEndpoint: string;
  jwksUri: string;
}

const SESSION_COOKIE_BASE = 'assize_session';
const TX_COOKIE_BASE = 'assize_oidc_tx';
const SESSION_TTL_SEC = 8 * 60 * 60;
const TX_TTL_SEC = 10 * 60;
const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) {
    binary += String.fromCodePoint(byte);
  }
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

function fromBase64Url(input: string): Uint8Array {
  const padded = input.replaceAll('-', '+').replaceAll('_', '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  const binary = atob(padded + '='.repeat(padLen));
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.codePointAt(i) ?? 0;
  }
  return out;
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function isHttpsUrl(urlStr: string): boolean {
  return urlStr.startsWith('https://');
}

function getAppOrigin(request: Request, env: AssizeEnv): string {
  const configured = env.APP_URL?.trim();
  if (configured) return configured.replace(/\/$/, '');
  return new URL(request.url).origin;
}

function cookieName(base: string, origin: string): string {
  return isHttpsUrl(origin) ? `__Host-${base}` : base;
}

function serializeCookie(name: string, value: string, maxAgeSec: number, origin: string): string {
  const secure = isHttpsUrl(origin) ? '; Secure' : '';
  return `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}${secure}`;
}

function readCookie(request: Request, name: string): string | null {
  const header = request.headers.get('cookie');
  if (!header) return null;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    if (part.slice(0, idx).trim() === name) {
      return decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return null;
}

function sanitizeReturnTo(raw: string | null): string {
  if (!raw || !raw.startsWith('/') || raw.startsWith('//') || raw.startsWith('/\\')) {
    return '/';
  }
  return raw;
}

function getSessionSecret(env: AssizeEnv): string | null {
  const secret = env.SESSION_SECRET?.trim() || env.BYOK_KEK?.trim();
  return secret ? secret : null;
}

async function importHmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    'raw',
    toArrayBuffer(textEncoder.encode(secret)),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify'],
  );
}

async function signEnvelope(prefix: string, payload: object, secret: string): Promise<string> {
  const encoded = toBase64Url(textEncoder.encode(JSON.stringify(payload)));
  const key = await importHmacKey(secret);
  const sig = new Uint8Array(
    await crypto.subtle.sign(
      'HMAC',
      key,
      toArrayBuffer(textEncoder.encode(`${prefix}.${encoded}`)),
    ),
  );
  return `${encoded}.${toBase64Url(sig)}`;
}

async function verifyEnvelope<T>(prefix: string, token: string, secret: string): Promise<T | null> {
  const dot = token.indexOf('.');
  if (dot <= 0) return null;
  const encoded = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  if (!encoded || !sig) return null;
  const key = await importHmacKey(secret);
  const expectedSig = toBase64Url(
    new Uint8Array(
      await crypto.subtle.sign(
        'HMAC',
        key,
        toArrayBuffer(textEncoder.encode(`${prefix}.${encoded}`)),
      ),
    ),
  );
  if (!timingSafeEqual(sig, expectedSig)) return null;
  try {
    return JSON.parse(textDecoder.decode(fromBase64Url(encoded))) as T;
  } catch {
    return null;
  }
}

async function discoverOidc(issuer: string, fetchImpl: typeof fetch): Promise<OidcDiscovery> {
  const base = issuer.replace(/\/$/, '');
  const fallback: OidcDiscovery = {
    authorizationEndpoint: `${base}/api/auth/oauth2/authorize`,
    tokenEndpoint: `${base}/api/auth/oauth2/token`,
    jwksUri: `${base}/api/auth/jwks`,
  };
  try {
    const res = await fetchImpl(`${base}/.well-known/openid-configuration`);
    if (!res.ok) return fallback;
    const doc = (await res.json()) as {
      authorization_endpoint?: string;
      token_endpoint?: string;
      jwks_uri?: string;
    };
    return {
      authorizationEndpoint: doc.authorization_endpoint ?? fallback.authorizationEndpoint,
      tokenEndpoint: doc.token_endpoint ?? fallback.tokenEndpoint,
      jwksUri: doc.jwks_uri ?? fallback.jwksUri,
    };
  } catch {
    return fallback;
  }
}

function getVerifyAlgorithm(alg: string): {
  importAlg: RsaHashedImportParams | EcKeyImportParams | AlgorithmIdentifier;
  verifyAlg: AlgorithmIdentifier | EcdsaParams;
} | null {
  if (alg === 'RS256') {
    return {
      importAlg: { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      verifyAlg: 'RSASSA-PKCS1-v1_5',
    };
  }
  if (alg === 'ES256') {
    return {
      importAlg: { name: 'ECDSA', namedCurve: 'P-256' },
      verifyAlg: { name: 'ECDSA', hash: 'SHA-256' },
    };
  }
  if (alg === 'EdDSA') {
    return { importAlg: { name: 'Ed25519' }, verifyAlg: { name: 'Ed25519' } };
  }
  return null;
}

async function verifyIdToken(params: {
  idToken: string;
  jwksUri: string;
  expectedIssuer: string;
  expectedAudience: string;
  expectedNonce: string;
  fetchImpl: typeof fetch;
  nowSec: number;
}): Promise<WebSessionUser | null> {
  const parts = params.idToken.split('.');
  if (parts.length !== 3) return null;
  const [headerB64, payloadB64, sigB64] = parts;
  if (!headerB64 || !payloadB64 || !sigB64) return null;

  let header: { alg?: string; kid?: string };
  let payload: {
    iss?: string;
    aud?: string | string[];
    exp?: number;
    nonce?: string;
    sub?: string;
    email?: string;
    name?: string;
  };
  try {
    header = JSON.parse(textDecoder.decode(fromBase64Url(headerB64))) as typeof header;
    payload = JSON.parse(textDecoder.decode(fromBase64Url(payloadB64))) as typeof payload;
  } catch {
    return null;
  }

  const algSpec = header.alg ? getVerifyAlgorithm(header.alg) : null;
  if (!algSpec) return null;

  const { fetchImpl } = params;
  const jwksRes = await fetchImpl(params.jwksUri);
  if (!jwksRes.ok) return null;
  const jwks = (await jwksRes.json()) as { keys?: Array<JsonWebKey & { kid?: string }> };
  const candidates = (jwks.keys ?? []).filter((k) => !header.kid || k.kid === header.kid);
  const signedBytes = toArrayBuffer(textEncoder.encode(`${headerB64}.${payloadB64}`));
  const sigBytes = toArrayBuffer(fromBase64Url(sigB64));

  let signatureValid = false;
  for (const jwk of candidates) {
    try {
      const cryptoKey = await crypto.subtle.importKey('jwk', jwk, algSpec.importAlg, false, [
        'verify',
      ]);
      if (await crypto.subtle.verify(algSpec.verifyAlg, cryptoKey, sigBytes, signedBytes)) {
        signatureValid = true;
        break;
      }
    } catch {
      continue;
    }
  }
  if (!signatureValid) return null;

  const normExpectedIss = params.expectedIssuer.replace(/\/$/, '');
  const normActualIss = (payload.iss ?? '').replace(/\/$/, '');
  if (normActualIss !== normExpectedIss) return null;
  const audList = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  if (!audList.includes(params.expectedAudience)) return null;
  if (typeof payload.exp !== 'number' || payload.exp <= params.nowSec) return null;
  if (!payload.nonce || !timingSafeEqual(payload.nonce, params.expectedNonce)) return null;
  if (!payload.sub) return null;

  return {
    userId: payload.sub,
    email: payload.email ?? '',
    name: payload.name ?? payload.email ?? payload.sub,
  };
}

export async function readWebSession(
  request: Request,
  env: AssizeEnv,
  nowMs = Date.now(),
): Promise<WebSessionUser | null> {
  const secret = getSessionSecret(env);
  if (!secret) return null;
  const origin = getAppOrigin(request, env);
  const token = readCookie(request, cookieName(SESSION_COOKIE_BASE, origin));
  if (!token) return null;
  const payload = await verifyEnvelope<SignedSessionPayload>('assize-session:v1', token, secret);
  if (!payload || payload.v !== 1 || !payload.userId) return null;
  if (payload.exp <= Math.floor(nowMs / 1000)) return null;
  return { userId: payload.userId, email: payload.email, name: payload.name };
}

export async function handleAuthRoute(
  request: Request,
  env: AssizeEnv,
  options?: { fetchImpl?: typeof fetch; nowMs?: number },
): Promise<Response | null> {
  const url = new URL(request.url);
  if (!url.pathname.startsWith('/api/auth/')) return null;

  const fetchImpl: typeof fetch = options?.fetchImpl ?? ((input, init) => fetch(input, init));
  const nowMs = options?.nowMs ?? Date.now();
  const nowSec = Math.floor(nowMs / 1000);
  const origin = getAppOrigin(request, env);
  const sessionSecret = getSessionSecret(env);
  const issuer = env.OIDC_ISSUER_URL?.trim();
  const clientId = env.OIDC_CLIENT_ID?.trim();
  const clientSecret = env.OIDC_CLIENT_SECRET?.trim();

  if (request.method === 'GET' && url.pathname === '/api/auth/me') {
    const user = await readWebSession(request, env, nowMs);
    return new Response(JSON.stringify({ authenticated: user !== null, user }), {
      status: 200,
      headers: {
        'content-type': 'application/json',
        'cache-control': 'private, no-store',
      },
    });
  }

  if (url.pathname === '/api/auth/logout') {
    return new Response(null, {
      status: 302,
      headers: {
        location: `${origin}/`,
        'set-cookie': serializeCookie(cookieName(SESSION_COOKIE_BASE, origin), '', 0, origin),
      },
    });
  }

  if (!sessionSecret || !issuer || !clientId || !clientSecret) {
    return new Response(JSON.stringify({ error: 'OIDC authentication is not configured.' }), {
      status: 503,
      headers: { 'content-type': 'application/json' },
    });
  }

  if (request.method === 'GET' && url.pathname === '/api/auth/login') {
    const state = toBase64Url(crypto.getRandomValues(new Uint8Array(24)));
    const nonce = toBase64Url(crypto.getRandomValues(new Uint8Array(24)));
    const codeVerifier = toBase64Url(crypto.getRandomValues(new Uint8Array(32)));
    const challenge = toBase64Url(
      new Uint8Array(
        await crypto.subtle.digest('SHA-256', toArrayBuffer(textEncoder.encode(codeVerifier))),
      ),
    );
    const returnTo = sanitizeReturnTo(url.searchParams.get('returnTo'));
    const txToken = await signEnvelope(
      'assize-oidc-tx:v1',
      {
        v: 1,
        state,
        nonce,
        codeVerifier,
        returnTo,
        exp: nowSec + TX_TTL_SEC,
      } satisfies SignedTxPayload,
      sessionSecret,
    );
    const discovery = await discoverOidc(issuer, fetchImpl);
    const authorize = new URL(discovery.authorizationEndpoint);
    authorize.searchParams.set('client_id', clientId);
    authorize.searchParams.set('redirect_uri', `${origin}/api/auth/callback`);
    authorize.searchParams.set('response_type', 'code');
    authorize.searchParams.set('scope', 'openid profile email');
    authorize.searchParams.set('state', state);
    authorize.searchParams.set('nonce', nonce);
    authorize.searchParams.set('code_challenge', challenge);
    authorize.searchParams.set('code_challenge_method', 'S256');
    return new Response(null, {
      status: 302,
      headers: {
        location: authorize.toString(),
        'set-cookie': serializeCookie(
          cookieName(TX_COOKIE_BASE, origin),
          txToken,
          TX_TTL_SEC,
          origin,
        ),
      },
    });
  }

  if (request.method === 'GET' && url.pathname === '/api/auth/callback') {
    const clearTx = serializeCookie(cookieName(TX_COOKIE_BASE, origin), '', 0, origin);
    const code = url.searchParams.get('code')?.trim();
    const state = url.searchParams.get('state')?.trim();
    const txCookie = readCookie(request, cookieName(TX_COOKIE_BASE, origin));
    if (!code || !state || !txCookie) {
      return new Response(JSON.stringify({ error: 'Missing OIDC callback state.' }), {
        status: 400,
        headers: { 'content-type': 'application/json', 'set-cookie': clearTx },
      });
    }
    const tx = await verifyEnvelope<SignedTxPayload>('assize-oidc-tx:v1', txCookie, sessionSecret);
    if (!tx || tx.v !== 1 || tx.exp <= nowSec || !timingSafeEqual(tx.state, state)) {
      return new Response(JSON.stringify({ error: 'Invalid OIDC state transaction.' }), {
        status: 400,
        headers: { 'content-type': 'application/json', 'set-cookie': clearTx },
      });
    }
    const discovery = await discoverOidc(issuer, fetchImpl);
    const tokenRes = await fetchImpl(discovery.tokenEndpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        redirect_uri: `${origin}/api/auth/callback`,
        client_id: clientId,
        client_secret: clientSecret,
        code_verifier: tx.codeVerifier,
      }),
    });
    if (!tokenRes.ok) {
      return new Response(JSON.stringify({ error: 'OIDC token exchange failed.' }), {
        status: 401,
        headers: { 'content-type': 'application/json', 'set-cookie': clearTx },
      });
    }
    const tokenJson = (await tokenRes.json()) as { id_token?: string };
    if (!tokenJson.id_token) {
      return new Response(JSON.stringify({ error: 'Missing id_token in response.' }), {
        status: 401,
        headers: { 'content-type': 'application/json', 'set-cookie': clearTx },
      });
    }
    const user = await verifyIdToken({
      idToken: tokenJson.id_token,
      jwksUri: discovery.jwksUri,
      expectedIssuer: issuer,
      expectedAudience: clientId,
      expectedNonce: tx.nonce,
      fetchImpl,
      nowSec,
    });
    if (!user) {
      return new Response(JSON.stringify({ error: 'Invalid id_token.' }), {
        status: 401,
        headers: { 'content-type': 'application/json', 'set-cookie': clearTx },
      });
    }
    const sessionToken = await signEnvelope(
      'assize-session:v1',
      { v: 1, ...user, exp: nowSec + SESSION_TTL_SEC } satisfies SignedSessionPayload,
      sessionSecret,
    );
    const headers = new Headers({ location: `${origin}${sanitizeReturnTo(tx.returnTo)}` });
    headers.append('set-cookie', clearTx);
    headers.append(
      'set-cookie',
      serializeCookie(
        cookieName(SESSION_COOKIE_BASE, origin),
        sessionToken,
        SESSION_TTL_SEC,
        origin,
      ),
    );
    return new Response(null, { status: 302, headers });
  }

  return new Response(JSON.stringify({ error: 'Not found' }), {
    status: 404,
    headers: { 'content-type': 'application/json' },
  });
}
