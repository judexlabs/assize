import type { TrialOutcomeKind, TrialVerdict } from '@judexlabs/assize-protocol';
import type { Tier1Result } from './tier1.ts';

export interface CollapseTrialInput {
  runId: string;
  trialId: string;
  taskId: string;
  driverId: string;
  armId: string;
  tier1: Tier1Result;
  tier2Status: 'passed' | 'failed' | 'inconclusive' | 'skipped';
  inconclusiveReason?: string;
  contextTokenTax?: number;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  latencyMs: number;
}

export function collapseTrialVerdict(input: CollapseTrialInput): TrialVerdict {
  let rawOutcome: TrialOutcomeKind;
  let effectiveTier2: TrialVerdict['tier2Status'] = input.tier2Status;

  if (input.tier1.failedGate) {
    rawOutcome = 'FAILED_GATE';
    effectiveTier2 = 'skipped';
  } else if (!input.tier1.passed || input.tier2Status === 'failed') {
    rawOutcome = 'FAIL';
  } else if (input.tier2Status === 'inconclusive') {
    rawOutcome = 'INCONCLUSIVE';
  } else {
    rawOutcome = 'PASS';
  }

  return {
    runId: input.runId,
    trialId: input.trialId,
    taskId: input.taskId,
    driverId: input.driverId,
    armId: input.armId,
    outcome: rawOutcome,
    rawOutcome,
    failedGate: input.tier1.failedGate,
    tier1Passed: input.tier1.passed,
    tier2Status: effectiveTier2,
    invokedArm: input.tier1.invokedArm,
    paramHallucinations: input.tier1.integritySignals.paramHallucinations,
    contextTokenTax: input.contextTokenTax ?? 0,
    inputTokens: input.inputTokens,
    outputTokens: input.outputTokens,
    costUsd: input.costUsd,
    latencyMs: input.latencyMs,
    integrityFlags: input.tier1.integritySignals.flags,
    inconclusiveReason: rawOutcome === 'INCONCLUSIVE' ? input.inconclusiveReason : undefined,
  };
}
