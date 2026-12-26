import type { TrialVerdict } from '@judexlabs/assize-protocol';

export interface PassMetrics {
  passAt1: number;
  passPowK: number;
  inconclusiveRate: number;
  totalTrials: number;
  totalTasks: number;
}

export interface ToolAttributionSummary {
  invokedAndPassed: number;
  bypassedAndPassed: number;
  invokedAndFailed: number;
  bypassedAndFailed: number;
  paramHallucinationRate: number;
  contextTokenTax: number;
}

export interface RoiMetrics {
  costPerVerifiedPass: number | null;
  tokensPerVerifiedPass: number | null;
  medianLatencyMs: number;
  p95LatencyMs: number;
  totalCostUsd: number;
  totalTokens: number;
}

export function computePassMetrics(verdicts: TrialVerdict[]): PassMetrics {
  const totalTrials = verdicts.length;
  if (totalTrials === 0) {
    return { passAt1: 0, passPowK: 0, inconclusiveRate: 0, totalTrials: 0, totalTasks: 0 };
  }
  const passCount = verdicts.filter((v) => v.outcome === 'PASS').length;
  const inconclusiveCount = verdicts.filter((v) => v.outcome === 'INCONCLUSIVE').length;

  const byTask = new Map<string, TrialVerdict[]>();
  for (const v of verdicts) {
    const list = byTask.get(v.taskId) ?? [];
    list.push(v);
    byTask.set(v.taskId, list);
  }
  const totalTasks = byTask.size;
  let allPassTasks = 0;
  for (const taskTrials of byTask.values()) {
    if (taskTrials.every((t) => t.outcome === 'PASS')) {
      allPassTasks += 1;
    }
  }

  return {
    passAt1: passCount / totalTrials,
    passPowK: totalTasks === 0 ? 0 : allPassTasks / totalTasks,
    inconclusiveRate: inconclusiveCount / totalTrials,
    totalTrials,
    totalTasks,
  };
}

export function computeToolAttribution(verdicts: TrialVerdict[]): ToolAttributionSummary {
  let invokedAndPassed = 0;
  let bypassedAndPassed = 0;
  let invokedAndFailed = 0;
  let bypassedAndFailed = 0;
  let hallucinationTrials = 0;
  let contextTokenTax = 0;

  for (const v of verdicts) {
    const passed = v.outcome === 'PASS';
    if (v.invokedArm && passed) invokedAndPassed += 1;
    else if (!v.invokedArm && passed) bypassedAndPassed += 1;
    else if (v.invokedArm && !passed) invokedAndFailed += 1;
    else bypassedAndFailed += 1;

    if (v.paramHallucinations > 0) hallucinationTrials += 1;
    contextTokenTax += v.contextTokenTax;
  }

  return {
    invokedAndPassed,
    bypassedAndPassed,
    invokedAndFailed,
    bypassedAndFailed,
    paramHallucinationRate: verdicts.length === 0 ? 0 : hallucinationTrials / verdicts.length,
    contextTokenTax,
  };
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx] ?? 0;
}

export function computeRoiMetrics(verdicts: TrialVerdict[]): RoiMetrics {
  const totalCostUsd = verdicts.reduce((sum, v) => sum + v.costUsd, 0);
  const totalTokens = verdicts.reduce((sum, v) => sum + v.inputTokens + v.outputTokens, 0);
  const verifiedPasses = verdicts.filter((v) => v.outcome === 'PASS').length;
  const latencies = verdicts.map((v) => v.latencyMs).toSorted((a, b) => a - b);

  return {
    costPerVerifiedPass: verifiedPasses === 0 ? null : totalCostUsd / verifiedPasses,
    tokensPerVerifiedPass: verifiedPasses === 0 ? null : totalTokens / verifiedPasses,
    medianLatencyMs: percentile(latencies, 50),
    p95LatencyMs: percentile(latencies, 95),
    totalCostUsd,
    totalTokens,
  };
}
