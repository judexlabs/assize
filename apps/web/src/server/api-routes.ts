import {
  buildWellKnownKeysDocument,
  createReportSnapshot,
  renderBadgeSvg,
  type WellKnownKeysDocument,
} from '@judexlabs/assize-core';
import {
  loadSuiteFromFiles,
  type AblationVerdict,
  type ReportSnapshot,
  type VerificationTier,
} from '@judexlabs/assize-protocol';
import { handleCloudMcpRequest } from './cloud-mcp.ts';
import type { AuthPrincipal } from './oidc.ts';

export interface StoredReportRecord {
  snapshot: ReportSnapshot;
  ownerId: string;
  suiteName: string;
  taskCount: number;
  trialsPerTask: number;
  headlineVerdict: AblationVerdict;
  indexed: boolean;
}

export interface ApiRouteDeps {
  origin: string;
  curatorToken?: string;
  keys: WellKnownKeysDocument['keys'];
  resolveAuth: (request: Request, requiredScope?: string) => Promise<AuthPrincipal | null>;
  saveSuite: (record: {
    ownerId: string;
    name: string;
    suiteHash: string;
    taskCount: number;
  }) => Promise<string>;
  getReport: (reportId: string) => Promise<StoredReportRecord | null>;
  saveReport: (record: StoredReportRecord) => Promise<void>;
  deleteReport: (reportId: string) => Promise<void>;
  listPublicIndex: () => Promise<StoredReportRecord[]>;
  admitToIndex: (reportId: string, actorId: string) => Promise<void>;
  createRun?: (params: {
    ownerId: string;
    suiteFiles: Record<string, string>;
    billingMode: 'byok' | 'credits';
    byokApiKey?: string;
    baseUrlOverride?: string;
  }) => Promise<
    | {
        ok: true;
        runId: string;
        bundleId: string;
        status: 'QUEUED';
        verificationTier: VerificationTier;
      }
    | { ok: false; status: number; error: string; diagnostics?: unknown }
  >;
  getRunStatus?: (
    runId: string,
    ownerId: string,
  ) => Promise<
    | { status: 'not_found' }
    | { status: 'forbidden' }
    | { status: 'ok'; run: Record<string, unknown> }
  >;
}

const COMMIT_SHA_REGEX = /^[0-9a-f]{40}$/;

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function jsonResponse(data: unknown, status = 200, headers?: Record<string, string>): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

function escapeXml(text: string): string {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

export async function handleApiRequest(
  request: Request,
  deps: ApiRouteDeps,
): Promise<Response | null> {
  const url = new URL(request.url);
  const { pathname } = url;

  if (request.method === 'GET' && pathname === '/.well-known/assize-keys.json') {
    const doc = buildWellKnownKeysDocument(deps.keys);
    return jsonResponse(doc, 200, { 'cache-control': 'public, s-maxage=300' });
  }

  if (request.method === 'GET' && pathname === '/llms.txt') {
    const entries = await deps.listPublicIndex();
    const lines = [
      '# Assize — Verified (Driver x SUT) Ablation Index',
      '',
      '> Immutable, SHA-256-verified ablation reports across Agents, Skills, MCP servers, CLIs, and libraries.',
      '',
      ...entries.map(
        (e) =>
          `- [${e.suiteName}](${deps.origin}/reports/${e.snapshot.reportId}): ${e.headlineVerdict} (${e.snapshot.verificationTier})`,
      ),
    ];
    return new Response(`${lines.join('\n')}\n`, {
      status: 200,
      headers: {
        'content-type': 'text/plain; charset=utf-8',
        'cache-control': 'public, s-maxage=300',
      },
    });
  }

  if (request.method === 'GET' && pathname === '/sitemap.xml') {
    const entries = await deps.listPublicIndex();
    const urls = [
      `${deps.origin}/`,
      `${deps.origin}/catalog`,
      ...entries.map((e) => `${deps.origin}/reports/${e.snapshot.reportId}`),
    ];
    const xml = `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls
      .map((u) => `<url><loc>${escapeXml(u)}</loc></url>`)
      .join('')}</urlset>`;
    return new Response(xml, {
      status: 200,
      headers: {
        'content-type': 'application/xml; charset=utf-8',
        'cache-control': 'public, s-maxage=300',
      },
    });
  }

  if (request.method === 'POST' && pathname === '/api/suites') {
    const auth = await deps.resolveAuth(request, 'runs:write');
    if (!auth) return jsonResponse({ error: 'Unauthorized' }, 401);
    const body = (await request.json()) as {
      files?: Record<string, string>;
      githubRepo?: string;
      commitSha?: string;
    };
    if (body.githubRepo) {
      if (!body.commitSha || !COMMIT_SHA_REGEX.test(body.commitSha)) {
        return jsonResponse(
          { error: 'GitHub ingestion requires an immutable 40-char hex commitSha.' },
          400,
        );
      }
      const suiteId = await deps.saveSuite({
        ownerId: auth.userId,
        name: body.githubRepo.replaceAll(/[^a-zA-Z0-9._-]/g, '-').slice(0, 64),
        suiteHash: body.commitSha.padEnd(64, '0'),
        taskCount: 0,
      });
      return jsonResponse({ suiteId, source: 'github', commitSha: body.commitSha }, 201);
    }
    if (!body.files) {
      return jsonResponse({ error: 'Provide either inline files or githubRepo+commitSha.' }, 400);
    }
    const loaded = await loadSuiteFromFiles(body.files);
    if (!loaded.ok) {
      return jsonResponse({ error: 'Invalid suite', diagnostics: loaded.errors }, 400);
    }
    const suiteId = await deps.saveSuite({
      ownerId: auth.userId,
      name: loaded.suite.name,
      suiteHash: loaded.suiteHash,
      taskCount: loaded.tasks.length,
    });
    return jsonResponse(
      { suiteId, suiteHash: loaded.suiteHash, resolvedTier: loaded.resolvedTier },
      201,
    );
  }

  const badgeMatch = /^\/api\/badge\/([a-zA-Z0-9._-]+)\.svg$/.exec(pathname);
  if (request.method === 'GET' && badgeMatch?.[1]) {
    const record = await deps.getReport(badgeMatch[1]);
    if (!record) return jsonResponse({ error: 'Report not found' }, 404);
    if (record.snapshot.visibility === 'private') {
      const auth = await deps.resolveAuth(request);
      if (!auth || auth.userId !== record.ownerId) {
        return jsonResponse({ error: 'Forbidden' }, 403, { 'cache-control': 'private, no-store' });
      }
    }
    const svg = renderBadgeSvg({
      verificationTier: record.snapshot.verificationTier,
      verdict: record.headlineVerdict,
    });
    return new Response(svg, {
      status: 200,
      headers: {
        'content-type': 'image/svg+xml; charset=utf-8',
        'cache-control':
          record.snapshot.visibility === 'public' ? 'public, s-maxage=60' : 'private, no-store',
      },
    });
  }

  const reportMatch = /^\/api\/reports\/([a-zA-Z0-9._-]+)$/.exec(pathname);
  if (reportMatch?.[1] && request.method === 'GET') {
    const record = await deps.getReport(reportMatch[1]);
    if (!record) return jsonResponse({ error: 'Report not found' }, 404);
    if (record.snapshot.visibility === 'private') {
      const auth = await deps.resolveAuth(request);
      if (!auth) {
        return jsonResponse({ error: 'Unauthorized' }, 401, {
          'cache-control': 'private, no-store',
        });
      }
      if (auth.userId !== record.ownerId) {
        return jsonResponse({ error: 'Forbidden' }, 403, { 'cache-control': 'private, no-store' });
      }
      return jsonResponse(record.snapshot, 200, { 'cache-control': 'private, no-store' });
    }
    return jsonResponse(record.snapshot, 200, {
      'cache-control': 'public, s-maxage=60, stale-while-revalidate=300',
    });
  }

  if (reportMatch?.[1] && request.method === 'DELETE') {
    const auth = await deps.resolveAuth(request);
    if (!auth) return jsonResponse({ error: 'Unauthorized' }, 401);
    const record = await deps.getReport(reportMatch[1]);
    if (!record) return jsonResponse({ error: 'Report not found' }, 404);
    if (record.ownerId !== auth.userId) return jsonResponse({ error: 'Forbidden' }, 403);
    await deps.deleteReport(reportMatch[1]);
    return jsonResponse({ deleted: true, reportId: reportMatch[1] }, 200);
  }

  const mutateMatch = /^\/api\/reports\/([a-zA-Z0-9._-]+)\/(regrade|override)$/.exec(pathname);
  if (mutateMatch?.[1] && request.method === 'POST') {
    const auth = await deps.resolveAuth(request);
    if (!auth) return jsonResponse({ error: 'Unauthorized' }, 401);
    const existing = await deps.getReport(mutateMatch[1]);
    if (!existing) return jsonResponse({ error: 'Report not found' }, 404);
    if (existing.ownerId !== auth.userId) return jsonResponse({ error: 'Forbidden' }, 403);
    const createdAt = new Date().toISOString();
    const nextSnapshot = await createReportSnapshot({
      bundleId: existing.snapshot.bundleId,
      manifestSha256: existing.snapshot.manifestSha256,
      parentReportId: existing.snapshot.reportId,
      mode: existing.snapshot.mode,
      verificationTier: existing.snapshot.verificationTier,
      visibility: existing.snapshot.visibility,
      createdAt,
      summary: {
        ...existing.snapshot.summary,
        inconclusiveCount:
          mutateMatch[2] === 'override' ? 0 : existing.snapshot.summary.inconclusiveCount,
      },
    });
    await deps.saveReport({
      ...existing,
      snapshot: nextSnapshot,
      indexed: false,
    });
    return jsonResponse(nextSnapshot, 201);
  }

  if (request.method === 'POST' && pathname === '/api/bundles/upload') {
    const auth = await deps.resolveAuth(request, 'bundles:upload');
    if (!auth) return jsonResponse({ error: 'Unauthorized' }, 401);
    const body = (await request.json()) as {
      visibility?: 'private' | 'public';
      manifestSha256: string;
      bundle: {
        bundleId: string;
        suiteName: string;
        mode: 'dev' | 'verified';
        trials: unknown[];
      };
    };
    const forcedTier: VerificationTier = 'SELF_REPORTED_LOCAL';
    const snapshot = await createReportSnapshot({
      bundleId: body.bundle.bundleId,
      manifestSha256: body.manifestSha256,
      mode: body.bundle.mode,
      verificationTier: forcedTier,
      visibility: body.visibility === 'public' ? 'public' : 'private',
      createdAt: new Date().toISOString(),
      summary: { armComparisons: [], inconclusiveCount: 0 },
    });
    await deps.saveReport({
      snapshot,
      ownerId: auth.userId,
      suiteName: body.bundle.suiteName,
      taskCount: body.bundle.trials.length,
      trialsPerTask: 1,
      headlineVerdict: 'INCONCLUSIVE',
      indexed: false,
    });
    return jsonResponse({ reportId: snapshot.reportId, verificationTier: forcedTier }, 201);
  }

  if (request.method === 'POST' && pathname === '/api/index/admit') {
    const suppliedToken = request.headers.get('x-curator-token') ?? '';
    if (!deps.curatorToken || !timingSafeEqual(suppliedToken, deps.curatorToken)) {
      return jsonResponse({ error: 'Forbidden' }, 403);
    }
    const body = (await request.json()) as { reportId?: string };
    if (!body.reportId) return jsonResponse({ error: 'Missing reportId' }, 400);
    const record = await deps.getReport(body.reportId);
    if (!record) return jsonResponse({ error: 'Report not found' }, 404);
    if (record.snapshot.verificationTier !== 'CLOUD_ATTESTED') {
      return jsonResponse({ error: 'Only CLOUD_ATTESTED reports may be admitted to /index.' }, 400);
    }
    if (record.snapshot.mode !== 'verified' || record.taskCount < 10 || record.trialsPerTask < 3) {
      return jsonResponse(
        { error: 'Index admission requires mode=verified, n >= 10 tasks, and k >= 3 trials.' },
        400,
      );
    }
    await deps.admitToIndex(body.reportId, 'curator');
    return jsonResponse({ admitted: true, reportId: body.reportId }, 200);
  }

  if (request.method === 'POST' && pathname === '/api/runs') {
    const auth = await deps.resolveAuth(request, 'runs:write');
    if (!auth) return jsonResponse({ error: 'Unauthorized' }, 401);
    if (!deps.createRun) {
      return jsonResponse({ error: 'Cloud run dispatch is not configured.' }, 503);
    }
    const body = (await request.json()) as {
      suiteFiles?: Record<string, string>;
      billingMode?: 'byok' | 'credits';
      byokApiKey?: string;
      baseURL?: string;
    };
    if (!body.suiteFiles || typeof body.suiteFiles !== 'object') {
      return jsonResponse({ error: 'Missing suiteFiles map.' }, 400);
    }
    const billingMode = body.billingMode === 'credits' ? 'credits' : 'byok';
    const created = await deps.createRun({
      ownerId: auth.userId,
      suiteFiles: body.suiteFiles,
      billingMode,
      byokApiKey: body.byokApiKey?.trim() || undefined,
      baseUrlOverride: body.baseURL?.trim() || undefined,
    });
    if (!created.ok) {
      return jsonResponse(
        {
          error: created.error,
          ...(created.diagnostics ? { diagnostics: created.diagnostics } : {}),
        },
        created.status,
      );
    }
    return jsonResponse(
      {
        runId: created.runId,
        bundleId: created.bundleId,
        status: created.status,
        verificationTier: created.verificationTier,
      },
      202,
    );
  }

  const runMatch = /^\/api\/runs\/([a-zA-Z0-9._-]+)$/.exec(pathname);
  if (request.method === 'GET' && runMatch?.[1]) {
    const auth = await deps.resolveAuth(request);
    if (!auth) return jsonResponse({ error: 'Unauthorized' }, 401);
    if (!deps.getRunStatus) {
      return jsonResponse({ error: 'Run status lookup is not configured.' }, 503);
    }
    const found = await deps.getRunStatus(runMatch[1], auth.userId);
    if (found.status === 'not_found') return jsonResponse({ error: 'Run not found' }, 404);
    if (found.status === 'forbidden') return jsonResponse({ error: 'Forbidden' }, 403);
    return jsonResponse(found.run, 200, { 'cache-control': 'private, no-store' });
  }

  if (request.method === 'POST' && pathname === '/api/mcp') {
    const auth = await deps.resolveAuth(request, 'mcp:read');
    const body = await request.json();
    const res = await handleCloudMcpRequest(body, auth, {
      validateInlineSuite: (files) => loadSuiteFromFiles(files),
      getReport: async (reportId, actor) => {
        const rec = await deps.getReport(reportId);
        if (!rec) return { error: 'Not found' };
        if (rec.snapshot.visibility === 'private' && rec.ownerId !== actor.userId) {
          return { error: 'Forbidden' };
        }
        return rec.snapshot;
      },
      explainMetric: (metric) =>
        metric === 'pass_pow_k' ? 'Fraction of tasks passing all k consecutive trials.' : null,
    });
    return jsonResponse(res.body, res.status);
  }

  return null;
}
