import type { R2Bucket } from '@cloudflare/workers-types';
import { computeCohenKappa } from '@judexlabs/assize-core';
import type { AblationVerdict, VerificationTier } from '@judexlabs/assize-protocol';
import { desc, eq } from 'drizzle-orm';
import type { AssizeDb } from '../db/index.ts';
import {
  ablationSummaries,
  humanCalibrations,
  publicIndexEntries,
  reports,
  runs,
  trials,
  verdicts as verdictsTable,
} from '../db/schema.ts';
import type { EvalRunInput, EvalRunResult } from './workflow.ts';

export interface CatalogReportItem {
  reportId: string;
  suiteName: string;
  sutType: 'Agent' | 'Skill' | 'MCP' | 'CLI' | 'Library';
  verificationTier: VerificationTier;
  verdict: AblationVerdict;
  taskCount: number;
  trialsPerTask: number;
}

interface LoadedReportDetail {
  reportId: string;
  suiteName: string;
  verificationTier: VerificationTier;
  manifestSha256: string;
  suiteHash: string;
  matrix: Array<{
    driverId: string;
    armId: string;
    passAt1: number;
    passPowK: number;
    ciLow: number;
    ciHigh: number;
    significanceLabel: string;
    verdict: AblationVerdict;
    negativeRoiArm?: boolean;
  }>;
  attribution: {
    invokedPass: number;
    invokedFail: number;
    skippedPass: number;
    skippedFail: number;
    contextTokenTax: number;
    paramHallucinationRate: number;
  };
  baselineCostUsd: number;
  treatmentCostUsd: number;
  deltaQuality: number;
  negativeRoiArm: boolean;
  blindQuotes: Array<{
    criterionId: string;
    baselineQuote: string;
    treatmentQuote: string;
    winner: 'baseline' | 'treatment' | 'tie';
  }>;
  inconclusiveCount: number;
  cohenKappa: number | null;
}

export type ReportLookupResult =
  | { status: 'ok'; report: LoadedReportDetail }
  | { status: 'not_found' }
  | { status: 'forbidden' };

export async function persistEvalRunResult(
  db: AssizeDb,
  bucket: R2Bucket,
  params: { input: EvalRunInput; result: EvalRunResult },
): Promise<void> {
  const { input, result } = params;
  const prefix = `bundles/${result.bundle.bundleId}/`;

  await bucket.put(`${prefix}bundle.json`, JSON.stringify(result.bundle));
  for (const [relPath, content] of Object.entries(result.bundleFiles)) {
    await bucket.put(`${prefix}${relPath}`, content);
  }

  const primaryComparison = result.report.summary.armComparisons[0] as
    | { verdict?: AblationVerdict }
    | undefined;
  const headlineVerdict: AblationVerdict = primaryComparison?.verdict ?? 'INCONCLUSIVE';

  await db.insert(reports).values({
    id: result.report.reportId,
    bundleId: result.bundle.bundleId,
    runId: input.runId,
    ownerId: input.ownerId,
    parentReportId: result.report.parentReportId ?? null,
    suiteName: input.suite.name,
    mode: result.report.mode,
    verificationTier: result.report.verificationTier,
    visibility: result.report.visibility,
    manifestSha256: result.bundle.manifestSha256,
    taskCount: input.tasks.length,
    trialsPerTask: input.suite.trials,
    summaryJson: JSON.stringify({
      ...result.report.summary,
      suiteHash: input.suiteHash,
      headlineVerdict,
    }),
    attestationJson: result.attestation ? JSON.stringify(result.attestation) : null,
    indexed: false,
    createdAt: result.report.createdAt,
  });

  for (const trial of result.bundle.trials) {
    await db.insert(trials).values({
      id: trial.trialId,
      runId: input.runId,
      taskId: trial.taskId,
      driverId: trial.driverId,
      armId: trial.armId,
      repeatIndex: trial.repeatIndex,
      trajectoryR2Key: `${prefix}${trial.trajectoryPath}`,
      artifactR2Key: trial.artifactPath ? `${prefix}${trial.artifactPath}` : null,
      status: result.bundle.status,
      createdAt: result.bundle.createdAt,
    });
  }

  for (const verdict of result.verdicts) {
    await db.insert(verdictsTable).values({
      id: `vrd_${crypto.randomUUID().slice(0, 12)}`,
      reportId: result.report.reportId,
      runId: input.runId,
      trialId: verdict.trialId,
      taskId: verdict.taskId,
      driverId: verdict.driverId,
      armId: verdict.armId,
      outcome: verdict.outcome,
      rawOutcome: verdict.rawOutcome,
      failedGate: verdict.failedGate,
      tier1Passed: verdict.tier1Passed,
      tier2Status: verdict.tier2Status,
      humanOverride: verdict.humanOverride ?? null,
      invokedArm: verdict.invokedArm,
      paramHallucinations: verdict.paramHallucinations,
      contextTokenTax: verdict.contextTokenTax,
      costUsd: verdict.costUsd,
      latencyMs: verdict.latencyMs,
      createdAt: result.bundle.createdAt,
    });
  }

  for (const comp of result.report.summary.armComparisons) {
    const rec = comp as {
      baselineArmId?: string;
      treatmentArmId?: string;
      armId?: string;
      verdict?: AblationVerdict;
      passAt1Delta?: number;
      armPassPowK?: number;
      inconclusiveRate?: number;
      negativeRoiArm?: boolean;
    };
    await db.insert(ablationSummaries).values({
      id: `abl_${crypto.randomUUID().slice(0, 12)}`,
      reportId: result.report.reportId,
      armId: rec.treatmentArmId ?? rec.armId ?? 'treatment',
      baselineArmId: rec.baselineArmId ?? 'baseline',
      verdict: rec.verdict ?? 'INCONCLUSIVE',
      passAt1Delta: rec.passAt1Delta ?? 0,
      armPassPowK: rec.armPassPowK ?? 0,
      inconclusiveRate: rec.inconclusiveRate ?? 0,
      negativeRoiArm: rec.negativeRoiArm ?? false,
      metricsJson: JSON.stringify(comp),
    });
  }

  await db
    .update(runs)
    .set({
      status: result.bundle.status,
      haltReason: result.bundle.haltReason ?? null,
      totalInputTokens: result.bundle.totals.inputTokens,
      totalOutputTokens: result.bundle.totals.outputTokens,
      totalCostUsd: result.bundle.totals.costUsd,
      totalSandboxSeconds: result.bundle.totals.sandboxSeconds,
      manifestSha256: result.bundle.manifestSha256,
      completedAt: result.bundle.createdAt,
    })
    .where(eq(runs.id, input.runId));
}

export async function listCatalogReports(db: AssizeDb): Promise<CatalogReportItem[]> {
  const indexedRows = await db
    .select()
    .from(publicIndexEntries)
    .orderBy(desc(publicIndexEntries.admittedAt));
  if (indexedRows.length === 0) return [];
  const reportRows = await db.select().from(reports).where(eq(reports.indexed, true));
  const byId = new Map(reportRows.map((row) => [row.id, row]));
  const items: CatalogReportItem[] = [];
  for (const entry of indexedRows) {
    const rpt = byId.get(entry.reportId);
    if (!rpt || rpt.visibility !== 'public') continue;
    const validSut: CatalogReportItem['sutType'] =
      entry.sutType === 'Agent' ||
      entry.sutType === 'Skill' ||
      entry.sutType === 'MCP' ||
      entry.sutType === 'CLI' ||
      entry.sutType === 'Library'
        ? entry.sutType
        : 'Skill';
    items.push({
      reportId: entry.reportId,
      suiteName: entry.suiteName,
      sutType: validSut,
      verificationTier: entry.verificationTier as VerificationTier,
      verdict: entry.headlineVerdict as AblationVerdict,
      taskCount: rpt.taskCount,
      trialsPerTask: rpt.trialsPerTask,
    });
  }
  return items;
}

export async function loadReportDetail(
  db: AssizeDb,
  reportId: string,
  viewerUserId: string | null,
): Promise<ReportLookupResult> {
  const [row] = await db.select().from(reports).where(eq(reports.id, reportId)).limit(1);
  if (!row) return { status: 'not_found' };
  if (row.visibility === 'private' && row.ownerId !== viewerUserId) {
    return { status: 'forbidden' };
  }

  const [verdictRows, summaryRows, calibrationRows] = await Promise.all([
    db.select().from(verdictsTable).where(eq(verdictsTable.reportId, reportId)),
    db.select().from(ablationSummaries).where(eq(ablationSummaries.reportId, reportId)),
    db.select().from(humanCalibrations).where(eq(humanCalibrations.reportId, reportId)),
  ]);

  const parsedSummary = JSON.parse(row.summaryJson) as {
    suiteHash?: string;
    inconclusiveCount?: number;
  };

  let invokedPass = 0;
  let invokedFail = 0;
  let skippedPass = 0;
  let skippedFail = 0;
  let contextTokenTax = 0;
  let paramHallucinations = 0;
  let baselineCostUsd = 0;
  let treatmentCostUsd = 0;

  const grouped = new Map<string, { driverId: string; armId: string; rows: typeof verdictRows }>();
  for (const v of verdictRows) {
    const key = `${v.driverId}:${v.armId}`;
    const list = grouped.get(key) ?? { driverId: v.driverId, armId: v.armId, rows: [] };
    list.rows.push(v);
    grouped.set(key, list);

    const passed = v.outcome === 'PASS';
    if (v.invokedArm && passed) invokedPass += 1;
    else if (v.invokedArm && !passed) invokedFail += 1;
    else if (!v.invokedArm && passed) skippedPass += 1;
    else skippedFail += 1;

    contextTokenTax += v.contextTokenTax;
    paramHallucinations += v.paramHallucinations;
    if (v.armId === 'baseline') baselineCostUsd += v.costUsd;
    else treatmentCostUsd += v.costUsd;
  }

  const summaryByArm = new Map(summaryRows.map((s) => [s.armId, s]));
  const matrix: LoadedReportDetail['matrix'] = [];
  for (const group of grouped.values()) {
    const total = group.rows.length || 1;
    const passCount = group.rows.filter((r) => r.outcome === 'PASS').length;
    const passAt1 = passCount / total;
    const summary = summaryByArm.get(group.armId);
    const metrics = summary
      ? (JSON.parse(summary.metricsJson) as {
          ciLower?: number | null;
          ciUpper?: number | null;
          testMethod?: string;
        })
      : undefined;
    matrix.push({
      driverId: group.driverId,
      armId: group.armId,
      passAt1,
      passPowK: summary?.armPassPowK ?? passAt1,
      ciLow: metrics?.ciLower ?? 0,
      ciHigh: metrics?.ciUpper ?? passAt1,
      significanceLabel: metrics?.testMethod ?? 'Observed',
      verdict: (summary?.verdict as AblationVerdict | undefined) ?? 'INCONCLUSIVE',
      negativeRoiArm: summary?.negativeRoiArm ?? false,
    });
  }

  const calibrationPairs = calibrationRows.map((c) => ({
    judge: c.aiOutcome === 'PASS' ? ('PASS' as const) : ('FAIL' as const),
    human: c.humanOutcome === 'PASS' ? ('PASS' as const) : ('FAIL' as const),
  }));
  const kappaRes = calibrationPairs.length > 0 ? computeCohenKappa(calibrationPairs) : null;
  const primarySummary = summaryRows[0];

  return {
    status: 'ok',
    report: {
      reportId: row.id,
      suiteName: row.suiteName,
      verificationTier: row.verificationTier as VerificationTier,
      manifestSha256: row.manifestSha256,
      suiteHash: parsedSummary.suiteHash ?? row.manifestSha256,
      matrix,
      attribution: {
        invokedPass,
        invokedFail,
        skippedPass,
        skippedFail,
        contextTokenTax,
        paramHallucinationRate:
          verdictRows.length > 0 ? paramHallucinations / verdictRows.length : 0,
      },
      baselineCostUsd,
      treatmentCostUsd,
      deltaQuality: primarySummary?.passAt1Delta ?? 0,
      negativeRoiArm: summaryRows.some((s) => s.negativeRoiArm),
      blindQuotes: [],
      inconclusiveCount: parsedSummary.inconclusiveCount ?? 0,
      cohenKappa: kappaRes?.kappa ?? null,
    },
  };
}

export async function getRunStatus(
  db: AssizeDb,
  runId: string,
  ownerId: string,
): Promise<
  | { status: 'not_found' }
  | { status: 'forbidden' }
  | {
      status: 'ok';
      run: {
        runId: string;
        bundleId: string;
        runStatus: string;
        haltReason: string | null;
        reportId: string | null;
        verificationTier: string;
      };
    }
> {
  const [runRow] = await db.select().from(runs).where(eq(runs.id, runId)).limit(1);
  if (!runRow) return { status: 'not_found' };
  if (runRow.ownerId !== ownerId) return { status: 'forbidden' };
  const [reportRow] = await db
    .select({ id: reports.id })
    .from(reports)
    .where(eq(reports.runId, runId))
    .limit(1);
  return {
    status: 'ok',
    run: {
      runId: runRow.id,
      bundleId: runRow.bundleId,
      runStatus: runRow.status,
      haltReason: runRow.haltReason,
      reportId: reportRow?.id ?? null,
      verificationTier: runRow.verificationTier,
    },
  };
}
