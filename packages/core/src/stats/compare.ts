import type { AblationVerdict, TrialVerdict } from '@judexlabs/assize-protocol';
import {
  computePassMetrics,
  computeRoiMetrics,
  computeToolAttribution,
  type RoiMetrics,
  type ToolAttributionSummary,
} from './metrics.ts';
import { exactMcNemarTest, taskClusteredBootstrapCI } from './significance.ts';

export interface CompareArmsInput {
  armId: string;
  baselineArmId: string;
  armVerdicts: TrialVerdict[];
  baselineVerdicts: TrialVerdict[];
  primaryObjective: 'gate_pass_rate' | 'pairwise_net_win_rate';
  sameRunPaired: boolean;
  identicalHashes: boolean;
  pairwiseNetWinDeltas?: number[];
  flipRate?: number;
}

export interface ArmComparisonResult {
  armId: string;
  baselineArmId: string;
  verdict: AblationVerdict;
  testMethod: 'exact_mcnemar' | 'task_clustered_bootstrap';
  passAt1Delta: number;
  ciLower: number | null;
  ciUpper: number | null;
  pValue: number | null;
  negativeRoiArm: boolean;
  armPassAt1: number;
  armPassPowK: number;
  baselinePassAt1: number;
  baselinePassPowK: number;
  inconclusiveRate: number;
  warnings: string[];
  attribution: ToolAttributionSummary;
  roi: RoiMetrics;
}

function groupByTask(verdicts: TrialVerdict[]): Map<string, TrialVerdict[]> {
  const map = new Map<string, TrialVerdict[]>();
  for (const v of verdicts) {
    const arr = map.get(v.taskId) ?? [];
    arr.push(v);
    map.set(v.taskId, arr);
  }
  return map;
}

export function compareArms(input: CompareArmsInput): ArmComparisonResult {
  const warnings: string[] = [];
  if (!input.sameRunPaired || !input.identicalHashes) {
    warnings.push('UNPAIRED_RUNS_WARNING');
  }

  const armMetrics = computePassMetrics(input.armVerdicts);
  const baseMetrics = computePassMetrics(input.baselineVerdicts);
  const attribution = computeToolAttribution(input.armVerdicts);
  const roi = computeRoiMetrics(input.armVerdicts);
  const baseRoi = computeRoiMetrics(input.baselineVerdicts);

  const armByTask = groupByTask(input.armVerdicts);
  const baseByTask = groupByTask(input.baselineVerdicts);
  const commonTasks = [...armByTask.keys()].filter((t) => baseByTask.has(t)).toSorted();

  const maxRepeats = commonTasks.reduce((max, t) => {
    const aLen = armByTask.get(t)?.length ?? 0;
    const bLen = baseByTask.get(t)?.length ?? 0;
    return Math.max(max, aLen, bLen);
  }, 1);

  const armGateRate =
    input.armVerdicts.length === 0
      ? 0
      : input.armVerdicts.filter((v) => v.tier1Passed).length / input.armVerdicts.length;
  const baseGateRate =
    input.baselineVerdicts.length === 0
      ? 0
      : input.baselineVerdicts.filter((v) => v.tier1Passed).length / input.baselineVerdicts.length;
  const gateRegressed = armGateRate < baseGateRate - 1e-9;

  const taskDeltas: number[] = [];
  const binaryPairs: Array<[boolean, boolean]> = [];
  for (const taskId of commonTasks) {
    const armTrials = armByTask.get(taskId) ?? [];
    const baseTrials = baseByTask.get(taskId) ?? [];
    const armRate = armTrials.filter((v) => v.outcome === 'PASS').length / armTrials.length;
    const baseRate = baseTrials.filter((v) => v.outcome === 'PASS').length / baseTrials.length;
    taskDeltas.push(armRate - baseRate);
    binaryPairs.push([
      armTrials.every((v) => v.outcome === 'PASS'),
      baseTrials.every((v) => v.outcome === 'PASS'),
    ]);
  }

  const objectiveDeltas =
    input.primaryObjective === 'pairwise_net_win_rate' && input.pairwiseNetWinDeltas
      ? input.pairwiseNetWinDeltas
      : taskDeltas;

  let testMethod: 'exact_mcnemar' | 'task_clustered_bootstrap';
  let ciLower: number | null = null;
  let ciUpper: number | null = null;
  let pValue: number | null = null;
  let verdict: AblationVerdict = 'INCONCLUSIVE';

  if (maxRepeats === 1 && input.primaryObjective === 'gate_pass_rate') {
    testMethod = 'exact_mcnemar';
    const mcn = exactMcNemarTest(binaryPairs);
    pValue = mcn.pValue;
    if (mcn.pValue < 0.05 && mcn.b > mcn.c && !gateRegressed) {
      verdict = 'SIGNIFICANT_WIN';
    } else if (mcn.pValue < 0.05 && mcn.c > mcn.b) {
      verdict = 'SIGNIFICANT_REGRESSION';
    }
  } else {
    testMethod = 'task_clustered_bootstrap';
    const ci = taskClusteredBootstrapCI(objectiveDeltas);
    ciLower = ci.lower;
    ciUpper = ci.upper;
    pValue = exactMcNemarTest(binaryPairs).pValue;
    if (ci.lower > 0 && !gateRegressed) {
      verdict = 'SIGNIFICANT_WIN';
    } else if (ci.upper < 0) {
      verdict = 'SIGNIFICANT_REGRESSION';
    }
  }

  const moreExpensive =
    roi.totalCostUsd > baseRoi.totalCostUsd ||
    (roi.costPerVerifiedPass !== null &&
      baseRoi.costPerVerifiedPass !== null &&
      roi.costPerVerifiedPass > baseRoi.costPerVerifiedPass);
  const negativeRoiArm = verdict !== 'SIGNIFICANT_WIN' && moreExpensive;

  return {
    armId: input.armId,
    baselineArmId: input.baselineArmId,
    verdict,
    testMethod,
    passAt1Delta: armMetrics.passAt1 - baseMetrics.passAt1,
    ciLower,
    ciUpper,
    pValue,
    negativeRoiArm,
    armPassAt1: armMetrics.passAt1,
    armPassPowK: armMetrics.passPowK,
    baselinePassAt1: baseMetrics.passAt1,
    baselinePassPowK: baseMetrics.passPowK,
    inconclusiveRate: armMetrics.inconclusiveRate,
    warnings,
    attribution,
    roi,
  };
}
