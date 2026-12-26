import { generateEd25519KeyPair } from '@judexlabs/assize-core';
import { describe, expect, it } from 'vite-plus/test';
import { handleApiRequest, type StoredReportRecord } from './api-routes.ts';
import type { AuthPrincipal } from './oidc.ts';

function createApiDeps(publicKeySpkiBase64: string) {
  const reports = new Map<string, StoredReportRecord>();
  const users: Record<string, AuthPrincipal> = {
    owner: {
      userId: 'u_owner',
      scopes: ['runs:write', 'bundles:upload', 'mcp:read'],
      source: 'api_key',
    },
    other: {
      userId: 'u_other',
      scopes: ['runs:write', 'bundles:upload', 'mcp:read'],
      source: 'api_key',
    },
  };
  return {
    reports,
    deps: {
      origin: 'https://assize.judexlabs.com',
      curatorToken: 'curator-secret-token',
      keys: [
        {
          keyId: 'k1',
          algorithm: 'Ed25519' as const,
          publicKeySpkiBase64,
          status: 'active' as const,
        },
      ],
      resolveAuth: (request: Request) => {
        const header = request.headers.get('authorization');
        if (header === 'Bearer owner') return Promise.resolve(users['owner'] ?? null);
        if (header === 'Bearer other') return Promise.resolve(users['other'] ?? null);
        return Promise.resolve(null);
      },
      saveSuite: () => Promise.resolve('suite_1'),
      getReport: (id: string) => Promise.resolve(reports.get(id) ?? null),
      saveReport: (rec: StoredReportRecord) => {
        reports.set(rec.snapshot.reportId, rec);
        return Promise.resolve();
      },
      deleteReport: (id: string) => {
        reports.delete(id);
        return Promise.resolve();
      },
      listPublicIndex: () =>
        Promise.resolve(
          [...reports.values()].filter((r) => r.indexed && r.snapshot.visibility === 'public'),
        ),
      admitToIndex: (id: string) => {
        const rec = reports.get(id);
        if (rec) {
          reports.set(id, {
            ...rec,
            indexed: true,
            snapshot: { ...rec.snapshot, visibility: 'public' },
          });
        }
        return Promise.resolve();
      },
    },
  };
}

describe('cloud HTTP APIs, discovery, badges, curation, and remote MCP', () => {
  it('enforces private report isolation, immutable regrade snapshots, curation gates, and remote MCP path ban', async () => {
    const keys = await generateEd25519KeyPair();
    const { deps, reports } = createApiDeps(keys.publicKeySpkiBase64);

    reports.set('rpt_priv', {
      ownerId: 'u_owner',
      suiteName: 'private-suite',
      taskCount: 12,
      trialsPerTask: 3,
      headlineVerdict: 'SIGNIFICANT_WIN',
      indexed: false,
      snapshot: {
        schemaVersion: '1.0',
        reportId: 'rpt_priv',
        bundleId: 'bnd_1',
        manifestSha256: 'a'.repeat(64),
        mode: 'verified',
        verificationTier: 'CLOUD_ATTESTED',
        visibility: 'private',
        createdAt: '2026-12-26T10:00:00.000Z',
        summary: { armComparisons: [], inconclusiveCount: 2 },
      },
    });
    reports.set('rpt_custom', {
      ownerId: 'u_owner',
      suiteName: 'custom-endpoint',
      taskCount: 12,
      trialsPerTask: 3,
      headlineVerdict: 'SIGNIFICANT_WIN',
      indexed: false,
      snapshot: {
        schemaVersion: '1.0',
        reportId: 'rpt_custom',
        bundleId: 'bnd_2',
        manifestSha256: 'b'.repeat(64),
        mode: 'verified',
        verificationTier: 'CLOUD_EXECUTED_CUSTOM_ENDPOINT',
        visibility: 'public',
        createdAt: '2026-12-26T10:00:00.000Z',
        summary: { armComparisons: [], inconclusiveCount: 0 },
      },
    });

    const anonKeys = await handleApiRequest(
      new Request('https://assize.judexlabs.com/.well-known/assize-keys.json'),
      deps,
    );
    if (!anonKeys) throw new Error('Expected response for assize-keys.json');
    expect(anonKeys.status).toBe(200);
    expect(((await anonKeys.json()) as { keys: unknown[] }).keys).toHaveLength(1);

    const anonPriv = await handleApiRequest(
      new Request('https://assize.judexlabs.com/api/reports/rpt_priv'),
      deps,
    );
    expect(anonPriv?.status).toBe(401);
    expect(anonPriv?.headers.get('cache-control')).toBe('private, no-store');

    const otherPriv = await handleApiRequest(
      new Request('https://assize.judexlabs.com/api/reports/rpt_priv', {
        headers: { authorization: 'Bearer other' },
      }),
      deps,
    );
    expect(otherPriv?.status).toBe(403);

    const ownerPriv = await handleApiRequest(
      new Request('https://assize.judexlabs.com/api/reports/rpt_priv', {
        headers: { authorization: 'Bearer owner' },
      }),
      deps,
    );
    expect(ownerPriv?.status).toBe(200);
    expect(ownerPriv?.headers.get('cache-control')).toBe('private, no-store');

    const overrideRes = await handleApiRequest(
      new Request('https://assize.judexlabs.com/api/reports/rpt_priv/override', {
        method: 'POST',
        headers: { authorization: 'Bearer owner' },
      }),
      deps,
    );
    expect(overrideRes?.status).toBe(201);
    const overridden = (await overrideRes?.json()) as { reportId: string; parentReportId: string };
    expect(overridden.reportId).not.toBe('rpt_priv');
    expect(overridden.parentReportId).toBe('rpt_priv');
    expect(reports.get('rpt_priv')?.snapshot.summary.inconclusiveCount).toBe(2);

    const badCurator = await handleApiRequest(
      new Request('https://assize.judexlabs.com/api/index/admit', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-curator-token': 'wrong' },
        body: JSON.stringify({ reportId: 'rpt_priv' }),
      }),
      deps,
    );
    expect(badCurator?.status).toBe(403);

    const rejectCustom = await handleApiRequest(
      new Request('https://assize.judexlabs.com/api/index/admit', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-curator-token': 'curator-secret-token' },
        body: JSON.stringify({ reportId: 'rpt_custom' }),
      }),
      deps,
    );
    expect(rejectCustom?.status).toBe(400);

    const admitOk = await handleApiRequest(
      new Request('https://assize.judexlabs.com/api/index/admit', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-curator-token': 'curator-secret-token' },
        body: JSON.stringify({ reportId: 'rpt_priv' }),
      }),
      deps,
    );
    expect(admitOk?.status).toBe(200);

    const llms = await handleApiRequest(new Request('https://assize.judexlabs.com/llms.txt'), deps);
    expect(await llms?.text()).toContain('private-suite');

    const sitemap = await handleApiRequest(
      new Request('https://assize.judexlabs.com/sitemap.xml'),
      deps,
    );
    expect(await sitemap?.text()).toContain('/reports/rpt_priv');

    const badge = await handleApiRequest(
      new Request('https://assize.judexlabs.com/api/badge/rpt_custom.svg'),
      deps,
    );
    expect(await badge?.text()).toContain('CUSTOM ENDPOINT');

    const mcpPathRejected = await handleApiRequest(
      new Request('https://assize.judexlabs.com/api/mcp', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer owner' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: { name: 'assize_validate_suite', arguments: { suitePath: '/etc/passwd' } },
        }),
      }),
      deps,
    );
    expect(mcpPathRejected?.status).toBe(400);

    const badGithubRef = await handleApiRequest(
      new Request('https://assize.judexlabs.com/api/suites', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer owner' },
        body: JSON.stringify({ githubRepo: 'org/repo', commitSha: 'main' }),
      }),
      deps,
    );
    expect(badGithubRef?.status).toBe(400);

    const forcedLocal = await handleApiRequest(
      new Request('https://assize.judexlabs.com/api/bundles/upload', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer owner' },
        body: JSON.stringify({
          visibility: 'public',
          manifestSha256: 'd'.repeat(64),
          bundle: { bundleId: 'bnd_local', suiteName: 'local', mode: 'verified', trials: [] },
        }),
      }),
      deps,
    );
    if (!forcedLocal) throw new Error('Expected response for upload');
    expect(((await forcedLocal.json()) as { verificationTier: string }).verificationTier).toBe(
      'SELF_REPORTED_LOCAL',
    );
  });
});
