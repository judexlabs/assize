import { Files } from '@cloudflare/sandbox';
import type { ExecutionContext, ScheduledController } from '@cloudflare/workers-types';
import {
  ReportSnapshotSchema,
  type AblationVerdict,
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
import { deductTrialCredits } from './server/billing.ts';
import { runDailyMaintenance } from './server/cron.ts';
import type { AssizeEnv } from './server/env.ts';
import { createKeyVaultController } from './server/key-vault-do.ts';
import { resolveBearerAuth } from './server/oidc.ts';
import { assertNoSecretEnv } from './server/sandbox-runner.ts';
import { executeEvalRun, type EvalRunInput } from './server/workflow.ts';

const textDecoder = new TextDecoder();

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
    resolveAuth: (req, requiredScope) => {
      if (!env.BILLING_SERVICE_TOKEN) {
        return Promise.resolve(null);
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
    if (request.method === 'POST' && new URL(request.url).pathname === '/wipe') {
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
        const vaultStub = this.env.EPHEMERAL_KEY_VAULT.get(
          this.env.EPHEMERAL_KEY_VAULT.idFromName(payload.runId),
        );
        const result = await executeEvalRun(payload, {
          executeTrial: () => Promise.reject(new Error('LIVE_TRIAL_DISPATCH_NOT_CONFIGURED')),
          deductCredits:
            payload.billingMode === 'credits' && this.env.BILLING_SERVICE_TOKEN
              ? (params) =>
                  deductTrialCredits(params, {
                    billingApiUrl: this.env.BILLING_API_URL,
                    serviceToken: this.env.BILLING_SERVICE_TOKEN ?? '',
                  })
              : undefined,
          wipeKeyVault: async () => {
            await vaultStub.fetch('https://vault.internal/wipe', { method: 'POST' });
          },
        });
        return {
          bundleId: result.bundle.bundleId,
          reportId: result.report.reportId,
          status: result.bundle.status,
          verdictCount: result.verdicts.length,
          manifestSha256: result.bundle.manifestSha256,
        };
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
