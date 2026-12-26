import {
  collapseTrialVerdict,
  compareArms,
  createBudgetLedger,
  createReportSnapshot,
  gradeTier1,
  resolveVerificationTier,
  signAttestation,
  type DriverRunResult,
} from '@judexlabs/assize-core';
import {
  buildManifestSha256,
  canonicalizeJson,
  detectCustomEndpoints,
  sha256Hex,
  type ArmConfig,
  type AssizeSuite,
  type AttestationEnvelope,
  type DriverConfig,
  type ReportSnapshot,
  type TaskDocument,
  type TraceBundle,
  type TrialVerdict,
} from '@judexlabs/assize-protocol';
import type { CreditDeductOutcome } from './billing.ts';
import type { SandboxHandle } from './sandbox-runner.ts';

export interface EvalRunInput {
  runId: string;
  bundleId: string;
  ownerId: string;
  suite: AssizeSuite;
  tasks: TaskDocument[];
  suiteFiles?: Record<string, string>;
  suiteHash: string;
  taskHash: string;
  rubricHash: string;
  resolvedTier: 'worker' | 'sandbox';
  billingMode: 'byok' | 'credits';
  privateKeyPkcs8Base64?: string;
  keyId?: string;
}

export interface EvalRunDeps {
  executeTrial: (params: {
    runId: string;
    trialId: string;
    task: TaskDocument;
    armId: string;
    driverId: string;
    arm: ArmConfig;
    driver: DriverConfig;
    suiteFiles?: Record<string, string>;
    sandbox?: SandboxHandle;
  }) => Promise<DriverRunResult>;
  deductCredits?: (params: {
    userId: string;
    runId: string;
    trialId: string;
    costUsd: number;
  }) => Promise<CreditDeductOutcome>;
  wipeKeyVault?: () => Promise<void>;
  nowIso?: () => string;
}

export interface EvalRunResult {
  bundle: TraceBundle;
  bundleFiles: Record<string, string>;
  verdicts: TrialVerdict[];
  report: ReportSnapshot;
  attestation: AttestationEnvelope | null;
}

export async function executeEvalRun(
  input: EvalRunInput,
  deps: EvalRunDeps,
): Promise<EvalRunResult> {
  const now = deps.nowIso ?? (() => new Date().toISOString());
  const budget = createBudgetLedger(input.suite.budgets);
  const customEndpoints = detectCustomEndpoints(input.suite);
  const verificationTier = resolveVerificationTier({
    mode: input.suite.mode,
    executionTier: input.resolvedTier,
    hasCustomEndpoint: customEndpoints.length > 0,
  });

  const verdicts: TrialVerdict[] = [];
  const bundleFiles: Record<string, string> = {};
  const trialEntries: TraceBundle['trials'] = [];
  let status: TraceBundle['status'] = 'COMPLETED';
  let haltReason: string | undefined;
  let totalInput = 0;
  let totalOutput = 0;
  let totalCost = 0;

  try {
    outer: for (const driver of input.suite.drivers) {
      for (const arm of input.suite.arms) {
        for (const task of input.tasks) {
          for (let repeatIndex = 0; repeatIndex < input.suite.trials; repeatIndex += 1) {
            if (budget.isHalted()) {
              status = 'BUDGET_HALTED';
              haltReason = budget.haltReason() ?? 'BUDGET_EXCEEDED';
              break outer;
            }
            const trialId = `${driver.id}_${arm.id}_${task.id}_${repeatIndex}`;
            const execRes = await deps.executeTrial({
              runId: input.runId,
              trialId,
              task,
              armId: arm.id,
              driverId: driver.id,
              arm,
              driver,
              suiteFiles: input.suiteFiles,
            });
            budget.recordTokens(execRes.inputTokens + execRes.outputTokens);
            budget.recordCostUsd(execRes.costUsd);

            const trajectoryPath = `trajectories/${trialId}.jsonl`;
            const artifactPath = `artifacts/${trialId}.txt`;
            bundleFiles[trajectoryPath] = execRes.events.map((e) => JSON.stringify(e)).join('\n');
            bundleFiles[artifactPath] = execRes.outputText;
            trialEntries.push({
              trialId,
              taskId: task.id,
              driverId: driver.id,
              armId: arm.id,
              repeatIndex,
              trajectoryPath,
              artifactPath,
            });

            const tier1 = await gradeTier1({
              task,
              outputText: execRes.outputText,
              events: execRes.events,
              maxTurns: input.suite.budgets.maxTurnsPerTrial,
              fixtureFiles: input.suiteFiles,
            });
            verdicts.push(
              collapseTrialVerdict({
                runId: input.runId,
                trialId,
                taskId: task.id,
                driverId: driver.id,
                armId: arm.id,
                tier1,
                tier2Status: 'skipped',
                contextTokenTax: execRes.contextTokenTax,
                inputTokens: execRes.inputTokens,
                outputTokens: execRes.outputTokens,
                costUsd: execRes.costUsd,
                latencyMs: 0,
              }),
            );
            totalInput += execRes.inputTokens;
            totalOutput += execRes.outputTokens;
            totalCost += execRes.costUsd;

            if (input.billingMode === 'credits' && deps.deductCredits) {
              const deduct = await deps.deductCredits({
                userId: input.ownerId,
                runId: input.runId,
                trialId,
                costUsd: execRes.costUsd,
              });
              if (!deduct.ok && deduct.insufficientCredits) {
                status = 'BUDGET_HALTED';
                haltReason = 'INSUFFICIENT_CREDITS';
                break outer;
              }
            }
          }
        }
      }
    }

    const baselineArm =
      input.suite.arms.find((arm) => arm.type === 'baseline') ?? input.suite.arms[0];
    const armComparisons: Array<Record<string, unknown>> = [];
    if (baselineArm) {
      const baselineVerdicts = verdicts.filter((v) => v.armId === baselineArm.id);
      for (const arm of input.suite.arms) {
        if (arm.id === baselineArm.id) continue;
        const comparison = compareArms({
          armId: arm.id,
          baselineArmId: baselineArm.id,
          armVerdicts: verdicts.filter((v) => v.armId === arm.id),
          baselineVerdicts,
          primaryObjective: input.suite.primaryObjective,
          sameRunPaired: true,
          identicalHashes: true,
        });
        armComparisons.push({
          ...comparison,
          treatmentArmId: arm.id,
        });
      }
    }

    const manifestSha256 = await buildManifestSha256(bundleFiles);
    const createdAt = now();
    const bundle: TraceBundle = {
      schemaVersion: '1.0',
      bundleId: input.bundleId,
      runId: input.runId,
      suiteName: input.suite.name,
      suiteHash: input.suiteHash,
      taskHash: input.taskHash,
      rubricHash: input.rubricHash,
      mode: input.suite.mode,
      verificationTier,
      executionTier: input.resolvedTier,
      status,
      haltReason,
      manifestSha256,
      createdAt,
      trials: trialEntries,
      totals: {
        inputTokens: totalInput,
        outputTokens: totalOutput,
        costUsd: totalCost,
        sandboxSeconds: 0,
      },
    };

    const verdictHash = await sha256Hex(canonicalizeJson(verdicts));
    let attestation: AttestationEnvelope | null = null;
    if (input.privateKeyPkcs8Base64 && input.keyId) {
      attestation = await signAttestation(
        {
          schemaVersion: '1.0',
          bundleId: bundle.bundleId,
          suiteHash: bundle.suiteHash,
          manifestSha256,
          mode: bundle.mode,
          verificationTier,
          providerProvenance: input.suite.drivers.map((d) => ({
            role: 'driver' as const,
            id: d.id,
            provider: d.type === 'builtin-loop' ? d.provider : d.type,
            model: 'model' in d ? d.model : undefined,
            modelFamily: d.modelFamily,
            endpointVerified: customEndpoints.length === 0,
          })),
          verdictHash,
          executedAt: createdAt,
          keyId: input.keyId,
        },
        input.privateKeyPkcs8Base64,
      );
    }

    const report = await createReportSnapshot({
      bundleId: bundle.bundleId,
      manifestSha256,
      mode: bundle.mode,
      verificationTier,
      visibility: 'private',
      createdAt,
      summary: {
        armComparisons,
        inconclusiveCount: verdicts.filter((v) => v.outcome === 'INCONCLUSIVE').length,
      },
    });

    return { bundle, bundleFiles, verdicts, report, attestation };
  } finally {
    if (deps.wipeKeyVault) {
      await deps.wipeKeyVault();
    }
  }
}
