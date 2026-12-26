import { describe, expect, it } from 'vite-plus/test';
import { checkBalanceFloor, deductTrialCredits, usdToCredits } from './billing.ts';
import { createKeyVaultController, type KeyVaultStorage } from './key-vault-do.ts';
import { introspectApiKey } from './oidc.ts';

function createMemoryStorage(): { storage: KeyVaultStorage; dump: () => string } {
  const map = new Map<string, unknown>();
  return {
    storage: {
      get: <T>(key: string) => Promise.resolve(map.get(key) as T | undefined),
      put: (key, value) => {
        map.set(key, value);
        return Promise.resolve();
      },
      deleteAll: () => {
        map.clear();
        return Promise.resolve();
      },
      setAlarm: () => Promise.resolve(),
    },
    dump: () => JSON.stringify([...map.entries()]),
  };
}

describe('apps/web foundation adapters and EphemeralKeyVault', () => {
  it('encrypts BYOK keys at rest, enforces TTL expiry, validates outbound tokens, and wipes cleanly', async () => {
    const rawSecret = ['byok', 'demo', 'secret', '999999'].join('_');
    const mem = createMemoryStorage();
    const vault = createKeyVaultController(mem.storage, 'worker-kek-test-material-012345');

    const baseTime = 1_700_000_000_000;
    const { expiresAtMs } = await vault.storeLease({
      apiKey: rawSecret,
      maxRunWallTimeMs: 60_000,
      nowMs: baseTime,
    });
    expect(expiresAtMs).toBe(baseTime + 60_000 + 5 * 60_000);
    expect(mem.dump()).not.toContain(rawSecret);

    expect(await vault.getDecryptedKey(baseTime + 1000)).toBe(rawSecret);

    const token = await vault.issueOutboundToken({
      runId: 'run-1',
      trialId: 'trial-1',
      ttlMs: 30_000,
      nowMs: baseTime,
    });
    expect(await vault.verifyOutboundToken(token, 'run-1', 'trial-1', baseTime + 5000)).toBe(true);
    expect(await vault.verifyOutboundToken(token, 'run-1', 'trial-2', baseTime + 5000)).toBe(false);
    expect(await vault.verifyOutboundToken(token, 'run-1', 'trial-1', baseTime + 40_000)).toBe(
      false,
    );

    await expect(vault.getDecryptedKey(expiresAtMs + 1)).rejects.toThrow('BYOK_LEASE_EXPIRED');

    await vault.storeLease({ apiKey: rawSecret, maxRunWallTimeMs: 60_000, nowMs: baseTime });
    await vault.wipe();
    await expect(vault.getDecryptedKey(baseTime)).rejects.toThrow('BYOK_LEASE_EXPIRED');
  });

  it('deducts integer billing credits idempotently and maps HTTP 402 to INSUFFICIENT_CREDITS', async () => {
    expect(usdToCredits(0.0021)).toBe(3);

    let capturedBody = '';
    const okRes = await deductTrialCredits(
      { userId: 'u1', runId: 'r1', trialId: 't1', costUsd: 0.005 },
      {
        billingApiUrl: 'https://billing.example.com',
        serviceToken: 'svc-tok',
        fetchImpl: (_url, init) => {
          capturedBody = typeof init?.body === 'string' ? init.body : '';
          return Promise.resolve(
            new Response(JSON.stringify({ ok: true, totalBalance: 95 }), { status: 200 }),
          );
        },
      },
    );
    expect(okRes).toEqual({ ok: true, creditsCharged: 5, remainingCredits: 95 });
    const parsedDeduct = JSON.parse(capturedBody) as {
      idempotencyKey: string;
      productSlug: string;
      refId: string;
    };
    expect(parsedDeduct.idempotencyKey).toBe('assize:r1:t1');
    expect(parsedDeduct.productSlug).toBe('assize');
    expect(parsedDeduct.refId).toBe('t1');

    const exhausted = await deductTrialCredits(
      { userId: 'u1', runId: 'r1', trialId: 't2', costUsd: 0.5 },
      {
        billingApiUrl: 'https://billing.example.com',
        serviceToken: 'svc-tok',
        fetchImpl: () => Promise.resolve(new Response('Payment required', { status: 402 })),
      },
    );
    expect(exhausted).toEqual({
      ok: false,
      insufficientCredits: true,
      status: 402,
      message: 'INSUFFICIENT_CREDITS',
    });

    let entitlementsUrl = '';
    const hasFloor = await checkBalanceFloor('u1', 10, {
      billingApiUrl: 'https://billing.example.com',
      serviceToken: 'svc-tok',
      fetchImpl: (url) => {
        entitlementsUrl =
          typeof url === 'string' ? url : url instanceof URL ? url.toString() : url.url;
        return Promise.resolve(
          new Response(JSON.stringify({ credits: { total: 12 } }), { status: 200 }),
        );
      },
    });
    expect(hasFloor).toBe(true);
    expect(entitlementsUrl).toContain('/api/v1/entitlements?userId=u1&product=assize');
  });

  it('introspects scoped API keys via generic billing endpoint', async () => {
    let introspectBody = '';
    const ssoAuth = await introspectApiKey(
      'k_sso',
      {
        billingApiUrl: 'https://billing.example.com',
        serviceToken: 'svc-tok',
        fetchImpl: (_url, init) => {
          introspectBody = typeof init?.body === 'string' ? init.body : '';
          return Promise.resolve(
            new Response(JSON.stringify({ valid: true, userId: 'u_sso' }), { status: 200 }),
          );
        },
      },
      'runs:write',
    );
    expect(ssoAuth?.userId).toBe('u_sso');
    expect(JSON.parse(introspectBody)).toEqual({ apiKey: 'k_sso', productSlug: 'assize' });

    const auth = await introspectApiKey(
      'k_test',
      {
        billingApiUrl: 'https://billing.example.com',
        serviceToken: 'svc-tok',
        fetchImpl: () =>
          Promise.resolve(
            new Response(
              JSON.stringify({ active: true, userId: 'u1', scopes: ['runs:write', 'mcp:read'] }),
              { status: 200 },
            ),
          ),
      },
      'runs:write',
    );
    expect(auth?.userId).toBe('u1');

    const denied = await introspectApiKey(
      'k_test',
      {
        billingApiUrl: 'https://billing.example.com',
        serviceToken: 'svc-tok',
        fetchImpl: () =>
          Promise.resolve(
            new Response(JSON.stringify({ active: true, userId: 'u1', scopes: ['mcp:read'] }), {
              status: 200,
            }),
          ),
      },
      'runs:write',
    );
    expect(denied).toBeNull();
  });
});
