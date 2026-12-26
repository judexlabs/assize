import { Files } from '@cloudflare/sandbox';
import type { ExecutionContext, ScheduledController } from '@cloudflare/workers-types';
import { resolveVerificationTier } from '@judexlabs/assize-core';
import {
  detectCustomEndpoints,
  loadSuiteFromFiles,
  ReportSnapshotSchema,
  type AblationVerdict,
  type LlmProvider,
  type VerificationTier,
} from '@judexlabs/assize-protocol';
import handler from '@tanstack/react-start/server-entry';
import {
  DurableObject,
  WorkflowEntrypoint,
  type WorkflowEvent,
  type WorkflowStep,
} from 'cloudflare:workers';
import { eq } from 'drizzle-orm';
import { createDb } from './db/index.ts';
import { auditEvents, publicIndexEntries, reports, runs, suites } from './db/schema.ts';
import {
  handleApiRequest,
  type ApiRouteDeps,
  type StoredReportRecord,
} from './server/api-routes.ts';
import { checkBalanceFloor, deductTrialCredits } from './server/billing.ts';
import { runDailyMaintenance } from './server/cron.ts';
import type { AssizeEnv } from './server/env.ts';
import { createKeyVaultController } from './server/key-vault-do.ts';
import { executeLiveTrial } from './server/llm-provider.ts';
import { resolveBearerAuth } from './server/oidc.ts';
import { getRunStatus, persistEvalRunResult } from './server/run-store.ts';
import { assertNoSecretEnv } from './server/sandbox-runner.ts';
import { handleAuthRoute, readWebSession } from './server/web-auth.ts';
import { executeEvalRun, type EvalRunInput } from './server/workflow.ts';

const textDecoder = new TextDecoder();

function resolvePlatformProviderKey(env: AssizeEnv, provider: LlmProvider): string | undefined {
  if (provider === 'anthropic') return env.ANTHROPIC_API_KEY;
  if (provider === 'google') return env.GOOGLE_API_KEY;
  return env.OPENAI_API_KEY;
}

function toStoredRecord(row: typeof reports.$inferSelect): StoredReportRecord {
  const summary = JSON.parse(row.summaryJson) as {
    armComparisons?: Array<Record<string, unknown>>;
    inconclusiveCount?: number;
    judgeHumanKappa?: number | null;
    headlineVerdict?: AblationVerdict;
  };
  const snapshot = ReportSnapshotSchema.parse({
    schemaVersion: '1.0',
    reportId: row.id,
    bundleId: row.bundleId,
    manifestSha256: row.manifestSha256,
    parentReportId: row.parentReportId ?? undefined,
    mode: row.mode,
    verificationTier: row.verificationTier,
    visibility: row.visibility,
    createdAt: row.createdAt,
    summary: {
      armComparisons: summary.armComparisons ?? [],
      inconclusiveCount: summary.inconclusiveCount ?? 0,
      judgeHumanKappa: summary.judgeHumanKappa ?? null,
    },
  });
  return {
    snapshot,
    ownerId: row.ownerId,
    suiteName: row.suiteName,
    taskCount: row.taskCount,
    trialsPerTask: row.trialsPerTask,
    headlineVerdict: summary.headlineVerdict ?? 'INCONCLUSIVE',
    indexed: row.indexed,
  };
}

function buildApiDeps(request: Request, env: AssizeEnv): ApiRouteDeps {
  const db = createDb(env.DB);
  const origin = new URL(request.url).origin;
  const keys =
    env.ATTESTATION_PUBLIC_KEY && env.ATTESTATION_KEY_ID
      ? [
          {
            keyId: env.ATTESTATION_KEY_ID,
            algorithm: 'Ed25519' as const,
            publicKeySpkiBase64: env.ATTESTATION_PUBLIC_KEY,
            status: 'active' as const,
          },
        ]
      : [];

  return {
    origin,
    curatorToken: env.INDEX_CURATOR_TOKEN,
    keys,
    resolveAuth: async (req, requiredScope) => {
      const sessionUser = await readWebSession(req, env);
      if (sessionUser) {
        return {
          userId: sessionUser.userId,
          email: sessionUser.email,
          scopes: ['runs:write', 'bundles:upload', 'mcp:read'],
          source: 'oidc',
        };
      }
      if (!env.BILLING_SERVICE_TOKEN || !env.BILLING_API_URL) {
        return null;
      }
      return resolveBearerAuth(
        req,
        {
          billingApiUrl: env.BILLING_API_URL,
          serviceToken: env.BILLING_SERVICE_TOKEN,
        },
        requiredScope,
      );
    },
    saveSuite: async (record) => {
      const suiteId = `suite_${crypto.randomUUID().slice(0, 12)}`;
      await db.insert(suites).values({
        id: suiteId,
        ownerId: record.ownerId,
        name: record.name,
        suiteHash: record.suiteHash,
        taskHash: record.suiteHash,
        rubricHash: record.suiteHash,
        resolvedTier: 'worker',
        sourceType: 'api',
        r2Prefix: `suites/${suiteId}/`,
        taskCount: record.taskCount,
        createdAt: new Date().toISOString(),
      });
      return suiteId;
    },
    getReport: async (reportId) => {
      const [row] = await db.select().from(reports).where(eq(reports.id, reportId)).limit(1);
      return row ? toStoredRecord(row) : null;
    },
    saveReport: async (record) => {
      const summaryPayload = {
        ...record.snapshot.summary,
        headlineVerdict: record.headlineVerdict,
      };
      await db.insert(reports).values({
        id: record.snapshot.reportId,
        bundleId: record.snapshot.bundleId,
        runId: record.snapshot.bundleId,
        ownerId: record.ownerId,
        parentReportId: record.snapshot.parentReportId ?? null,
        suiteName: record.suiteName,
        mode: record.snapshot.mode,
        verificationTier: record.snapshot.verificationTier,
        visibility: record.snapshot.visibility,
        manifestSha256: record.snapshot.manifestSha256,
        taskCount: record.taskCount,
        trialsPerTask: record.trialsPerTask,
        summaryJson: JSON.stringify(summaryPayload),
        indexed: record.indexed,
        createdAt: record.snapshot.createdAt,
      });
    },
    deleteReport: async (reportId) => {
      await db.delete(publicIndexEntries).where(eq(publicIndexEntries.reportId, reportId));
      await db.delete(reports).where(eq(reports.id, reportId));
    },
    listPublicIndex: async () => {
      const rows = await db.select().from(reports).where(eq(reports.indexed, true));
      return rows
        .map((row) => toStoredRecord(row))
        .filter((rec) => rec.snapshot.visibility === 'public');
    },
    admitToIndex: async (reportId, actorId) => {
      const [row] = await db.select().from(reports).where(eq(reports.id, reportId)).limit(1);
      if (!row) return;
      const nowIso = new Date().toISOString();
      const record = toStoredRecord(row);
      await db
        .update(reports)
        .set({ indexed: true, visibility: 'public' })
        .where(eq(reports.id, reportId));
      await db
        .insert(publicIndexEntries)
        .values({
          reportId,
          suiteName: record.suiteName,
          sutType: 'Skill',
          verificationTier: record.snapshot.verificationTier as VerificationTier,
          headlineVerdict: record.headlineVerdict,
          admittedBy: actorId,
          admittedAt: nowIso,
        })
        .onConflictDoNothing();
      await db.insert(auditEvents).values({
        id: `evt_${crypto.randomUUID().slice(0, 12)}`,
        actorId,
        action: 'index.admit',
        targetId: reportId,
        createdAt: nowIso,
      });
    },
    createRun: async (params) => {
      if (env.ENABLE_CLOUD_RUNS === 'false') {
        return { ok: false, status: 503, error: 'Cloud runs are temporarily disabled.' };
      }
      const loaded = await loadSuiteFromFiles(params.suiteFiles);
      if (!loaded.ok) {
        return { ok: false, status: 400, error: 'Invalid suite.', diagnostics: loaded.errors };
      }
      const suite = params.baseUrlOverride
        ? {
            ...loaded.suite,
            drivers: loaded.suite.drivers.map((d) =>
              d.type === 'builtin-loop' ? { ...d, baseURL: params.baseUrlOverride } : d,
            ),
          }
        : loaded.suite;
      const customEndpoints = detectCustomEndpoints(suite);
      const verificationTier = resolveVerificationTier({
        mode: suite.mode,
        executionTier: loaded.resolvedTier,
        hasCustomEndpoint: customEndpoints.length > 0,
      });

      if (params.billingMode === 'byok' && !params.byokApiKey) {
        return { ok: false, status: 400, error: 'BYOK runs require a provider API key.' };
      }
      if (params.billingMode === 'credits') {
        if (!env.BILLING_API_URL || !env.BILLING_SERVICE_TOKEN) {
          return { ok: false, status: 503, error: 'Managed credits billing is not configured.' };
        }
        const okBalance = await checkBalanceFloor(params.ownerId, 10, {
          billingApiUrl: env.BILLING_API_URL,
          serviceToken: env.BILLING_SERVICE_TOKEN,
        });
        if (!okBalance) {
          return { ok: false, status: 402, error: 'INSUFFICIENT_CREDITS' };
        }
      }

      const nowIso = new Date().toISOString();
      const suiteId = `suite_${crypto.randomUUID().slice(0, 12)}`;
      const runId = `run_${crypto.randomUUID().slice(0, 12)}`;
      const bundleId = `bnd_${crypto.randomUUID().slice(0, 12)}`;

      if (params.billingMode === 'byok' && params.byokApiKey) {
        const vaultStub = env.EPHEMERAL_KEY_VAULT.get(env.EPHEMERAL_KEY_VAULT.idFromName(runId));
        await vaultStub.fetch('https://vault.internal/lease', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            apiKey: params.byokApiKey,
            maxRunWallTimeMs: suite.budgets.maxSandboxMinutes * 60_000,
          }),
        });
      }

      await db.insert(suites).values({
        id: suiteId,
        ownerId: params.ownerId,
        name: suite.name,
        suiteHash: loaded.suiteHash,
        taskHash: loaded.taskHash,
        rubricHash: loaded.rubricHash,
        resolvedTier: loaded.resolvedTier,
        sourceType: 'web',
        r2Prefix: `suites/${suiteId}/`,
        taskCount: loaded.tasks.length,
        createdAt: nowIso,
      });

      await db.insert(runs).values({
        id: runId,
        suiteId,
        ownerId: params.ownerId,
        bundleId,
        mode: suite.mode,
        verificationTier,
        executionTier: loaded.resolvedTier,
        status: 'QUEUED',
        trialsPerTask: suite.trials,
        hasCustomEndpoint: customEndpoints.length > 0,
        billingMode: params.billingMode,
        createdAt: nowIso,
      });

      const payload: EvalRunInput = {
        runId,
        bundleId,
        ownerId: params.ownerId,
        suite,
        tasks: loaded.tasks,
        suiteFiles: params.suiteFiles,
        suiteHash: loaded.suiteHash,
        taskHash: loaded.taskHash,
        rubricHash: loaded.rubricHash,
        resolvedTier: loaded.resolvedTier,
        billingMode: params.billingMode,
        privateKeyPkcs8Base64: env.ATTESTATION_PRIVATE_KEY,
        keyId: env.ATTESTATION_KEY_ID,
      };
      await env.EVAL_WORKFLOW.create({ id: runId, params: payload });

      return { ok: true, runId, bundleId, status: 'QUEUED', verificationTier };
    },
    getRunStatus: (runId, ownerId) => getRunStatus(db, runId, ownerId),
  };
}

export class Sandbox extends DurableObject<AssizeEnv> {
  async runCommand(params: {
    argv: string[];
    cwd?: string;
    env?: Record<string, string>;
    files?: Record<string, string>;
  }): Promise<{ exitCode: number; stdout: string; stderr: string }> {
    const safeEnv = params.env ?? {};
    assertNoSecretEnv(safeEnv);
    const container = this.ctx.container;
    if (!container) {
      throw new Error('Container binding is not configured.');
    }
    if (!container.running) {
      container.start({ enableInternet: false });
    }
    if (params.files) {
      const files = new Files(container);
      for (const [filePath, content] of Object.entries(params.files)) {
        await files.writeFile(filePath, content);
      }
    }
    const proc = await container.exec(params.argv, {
      cwd: params.cwd ?? '/workspace',
      env: safeEnv,
    });
    const output = await proc.output();
    return {
      exitCode: output.exitCode,
      stdout: textDecoder.decode(output.stdout),
      stderr: textDecoder.decode(output.stderr),
    };
  }

  override async fetch(request: Request): Promise<Response> {
    if (request.method === 'POST' && new URL(request.url).pathname === '/exec') {
      const body = (await request.json()) as {
        argv: string[];
        cwd?: string;
        env?: Record<string, string>;
        files?: Record<string, string>;
      };
      const out = await this.runCommand(body);
      return new Response(JSON.stringify(out), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    return new Response('Not found', { status: 404 });
  }

  async destroyContainer(): Promise<void> {
    const container = this.ctx.container;
    if (container?.running) {
      await container.destroy();
    }
  }
}

export class EphemeralKeyVault extends DurableObject<AssizeEnv> {
  private controller() {
    return createKeyVaultController(
      this.ctx.storage,
      this.env.BYOK_KEK ?? 'dev-ephemeral-kek-placeholder',
    );
  }

  storeLease(params: { apiKey: string; maxRunWallTimeMs: number }) {
    return this.controller().storeLease(params);
  }

  getDecryptedKey(nowMs?: number) {
    return this.controller().getDecryptedKey(nowMs);
  }

  issueOutboundToken(params: { runId: string; trialId: string; ttlMs: number }) {
    return this.controller().issueOutboundToken(params);
  }

  verifyOutboundToken(token: string, expectedRunId: string, expectedTrialId: string) {
    return this.controller().verifyOutboundToken(token, expectedRunId, expectedTrialId);
  }

  wipe() {
    return this.controller().wipe();
  }

  override async fetch(request: Request): Promise<Response> {
    const pathname = new URL(request.url).pathname;
    if (request.method === 'POST' && pathname === '/lease') {
      const body = (await request.json()) as { apiKey: string; maxRunWallTimeMs: number };
      const lease = await this.controller().storeLease(body);
      return new Response(JSON.stringify(lease), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    if (request.method === 'POST' && pathname === '/decrypt') {
      const apiKey = await this.controller().getDecryptedKey();
      return new Response(JSON.stringify({ apiKey }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    if (request.method === 'POST' && pathname === '/wipe') {
      await this.controller().wipe();
      return new Response(JSON.stringify({ wiped: true }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    return new Response('Not found', { status: 404 });
  }

  override async alarm(): Promise<void> {
    await this.controller().alarm();
  }
}

export class AssizeEvalWorkflow extends WorkflowEntrypoint<AssizeEnv, EvalRunInput> {
  override async run(event: Readonly<WorkflowEvent<EvalRunInput>>, step: WorkflowStep) {
    const payload = event.payload;
    return step.do(
      'execute-eval-run',
      { retries: { limit: 1, delay: '5 seconds', backoff: 'constant' } },
      async () => {
        const db = createDb(this.env.DB);
        const vaultStub = this.env.EPHEMERAL_KEY_VAULT.get(
          this.env.EPHEMERAL_KEY_VAULT.idFromName(payload.runId),
        );
        let byokKey: string | undefined;
        try {
          await db.update(runs).set({ status: 'RUNNING' }).where(eq(runs.id, payload.runId));
          if (payload.billingMode === 'byok') {
            const decRes = await vaultStub.fetch('https://vault.internal/decrypt', {
              method: 'POST',
            });
            if (!decRes.ok) {
              throw new Error('BYOK_LEASE_UNAVAILABLE');
            }
            const decJson = (await decRes.json()) as { apiKey?: string };
            byokKey = decJson.apiKey;
          }

          const result = await executeEvalRun(payload, {
            executeTrial: (trialParams) => {
              const apiKey =
                payload.billingMode === 'byok'
                  ? byokKey
                  : trialParams.driver.type === 'builtin-loop'
                    ? resolvePlatformProviderKey(this.env, trialParams.driver.provider)
                    : undefined;
              return executeLiveTrial({
                suite: payload.suite,
                driver: trialParams.driver,
                arm: trialParams.arm,
                task: trialParams.task,
                suiteFiles: trialParams.suiteFiles ?? {},
                apiKey,
                sandboxRunCommand: async (cmd) => {
                  const sbxStub = this.env.SANDBOX.get(
                    this.env.SANDBOX.idFromName(`${payload.runId}:${trialParams.trialId}`),
                  );
                  const res = await sbxStub.fetch('https://sandbox.internal/exec', {
                    method: 'POST',
                    headers: { 'content-type': 'application/json' },
                    body: JSON.stringify(cmd),
                  });
                  if (!res.ok) {
                    throw new Error(`Sandbox execution failed (${res.status})`);
                  }
                  return (await res.json()) as {
                    exitCode: number;
                    stdout: string;
                    stderr: string;
                  };
                },
              });
            },
            deductCredits:
              payload.billingMode === 'credits' &&
              this.env.BILLING_SERVICE_TOKEN &&
              this.env.BILLING_API_URL
                ? (params) =>
                    deductTrialCredits(params, {
                      billingApiUrl: this.env.BILLING_API_URL ?? '',
                      serviceToken: this.env.BILLING_SERVICE_TOKEN ?? '',
                    })
                : undefined,
            wipeKeyVault: async () => {
              await vaultStub.fetch('https://vault.internal/wipe', { method: 'POST' });
            },
          });

          await persistEvalRunResult(db, this.env.ASSIZE_BUNDLES_BUCKET, {
            input: payload,
            result,
          });
          return {
            bundleId: result.bundle.bundleId,
            reportId: result.report.reportId,
            status: result.bundle.status,
            verdictCount: result.verdicts.length,
            manifestSha256: result.bundle.manifestSha256,
          };
        } catch (err) {
          const reason = err instanceof Error ? err.message : 'RUN_FAILED';
          await db
            .update(runs)
            .set({ status: 'FAILED', haltReason: reason, completedAt: new Date().toISOString() })
            .where(eq(runs.id, payload.runId));
          await vaultStub.fetch('https://vault.internal/wipe', { method: 'POST' });
          throw err;
        }
      },
    );
  }
}

const worker = {
  async fetch(request: Request, env: AssizeEnv): Promise<Response> {
    const url = new URL(request.url);
    if (request.method === 'GET' && url.pathname === '/index') {
      return new Response(null, {
        status: 301,
        headers: { location: `${url.origin}/catalog` },
      });
    }
    const authResponse = await handleAuthRoute(request, env);
    if (authResponse) {
      return authResponse;
    }
    const apiResponse = await handleApiRequest(request, buildApiDeps(request, env));
    if (apiResponse) {
      return apiResponse;
    }
    return handler.fetch(request);
  },

  scheduled(_controller: ScheduledController, env: AssizeEnv, ctx: ExecutionContext): void {
    const db = createDb(env.DB);
    ctx.waitUntil(
      runDailyMaintenance({
        listBundles: async () => {
          const rows = await db.select().from(reports);
          return rows.map((row) => ({
            bundleId: row.bundleId,
            mode: row.mode === 'verified' ? 'verified' : 'dev',
            indexed: row.indexed,
            createdAt: row.createdAt,
          }));
        },
        deleteBundle: async (bundleId) => {
          const listed = await env.ASSIZE_BUNDLES_BUCKET.list({ prefix: `bundles/${bundleId}/` });
          for (const obj of listed.objects) {
            await env.ASSIZE_BUNDLES_BUCKET.delete(obj.key);
          }
          await db.delete(reports).where(eq(reports.bundleId, bundleId));
          await db.delete(runs).where(eq(runs.bundleId, bundleId));
        },
        pruneStaleState: () => Promise.resolve(0),
      }),
    );
  },
};

export default worker;
