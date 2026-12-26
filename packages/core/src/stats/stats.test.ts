import type { TrialVerdict } from '@judexlabs/assize-protocol';
import { describe, expect, it } from 'vite-plus/test';
import { compareArms } from './compare.ts';
import { computePassMetrics, computeRoiMetrics, computeToolAttribution } from './metrics.ts';
import { exactMcNemarTest, taskClusteredBootstrapCI } from './significance.ts';

function makeVerdict(overrides: Partial<TrialVerdict>): TrialVerdict {
  return {
    runId: 'run-1',
    trialId: overrides.trialId ?? 'tr-1',
    taskId: overrides.taskId ?? 't-1',
    driverId: 'd-1',
    armId: overrides.armId ?? 'baseline',
    outcome: 'PASS',
    rawOutcome: 'PASS',
    failedGate: false,
    tier1Passed: true,
    tier2Status: 'passed',
    invokedArm: false,
    paramHallucinations: 0,
    contextTokenTax: 0,
    inputTokens: 100,
    outputTokens: 50,
    costUsd: 0.01,
    latencyMs: 100,
    integrityFlags: [],
    ...overrides,
  };
}

describe('statistical engine', () => {
  it('keeps unresolved INCONCLUSIVE trials in Pass@1 and Pass^k denominators', () => {
    const verdicts: TrialVerdict[] = [
      makeVerdict({ taskId: 't1', trialId: '1', outcome: 'PASS' }),
      makeVerdict({ taskId: 't1', trialId: '2', outcome: 'INCONCLUSIVE' }),
      makeVerdict({ taskId: 't2', trialId: '3', outcome: 'PASS' }),
      makeVerdict({ taskId: 't2', trialId: '4', outcome: 'PASS' }),
    ];
    const metrics = computePassMetrics(verdicts);
    expect(metrics.passAt1).toBeCloseTo(0.75, 6);
    expect(metrics.passPowK).toBeCloseTo(0.5, 6);
    expect(metrics.inconclusiveRate).toBeCloseTo(0.25, 6);
  });

  it('computes exact McNemar and deterministic task-clustered bootstrap CI', () => {
    const mcn = exactMcNemarTest([
      [true, false],
      [true, false],
      [true, false],
      [true, false],
      [true, false],
      [true, false],
      [true, true],
    ]);
    expect(mcn.b).toBe(6);
    expect(mcn.c).toBe(0);
    expect(mcn.pValue).toBeLessThan(0.05);

    const ci1 = taskClusteredBootstrapCI([0.5, 0.4, 0.6, 0.5], { iterations: 1000, seed: 42 });
    const ci2 = taskClusteredBootstrapCI([0.5, 0.4, 0.6, 0.5], { iterations: 1000, seed: 42 });
    expect(ci1).toEqual(ci2);
    expect(ci1.lower).toBeGreaterThan(0);
  });

  it('avoids pseudoreplication when k >= 3 and flags NEGATIVE_ROI_ARM and UNPAIRED_RUNS_WARNING', () => {
    const baseline: TrialVerdict[] = [];
    const skill: TrialVerdict[] = [];
    for (let t = 1; t <= 4; t += 1) {
      for (let r = 1; r <= 3; r += 1) {
        baseline.push(
          makeVerdict({
            taskId: `t${t}`,
            trialId: `b-${t}-${r}`,
            armId: 'baseline',
            outcome: 'FAIL',
            tier1Passed: false,
            costUsd: 0.01,
          }),
        );
        skill.push(
          makeVerdict({
            taskId: `t${t}`,
            trialId: `s-${t}-${r}`,
            armId: 'skill',
            outcome: 'PASS',
            invokedArm: true,
            costUsd: 0.02,
          }),
        );
      }
    }
    const winCmp = compareArms({
      armId: 'skill',
      baselineArmId: 'baseline',
      armVerdicts: skill,
      baselineVerdicts: baseline,
      primaryObjective: 'gate_pass_rate',
      sameRunPaired: true,
      identicalHashes: true,
    });
    expect(winCmp.testMethod).toBe('task_clustered_bootstrap');
    expect(winCmp.verdict).toBe('SIGNIFICANT_WIN');
    expect(winCmp.negativeRoiArm).toBe(false);
    expect(winCmp.warnings).toEqual([]);

    const negBase = [
      makeVerdict({ runId: 'r1', taskId: 't1', armId: 'baseline', outcome: 'PASS', costUsd: 0.01 }),
      makeVerdict({ runId: 'r1', taskId: 't2', armId: 'baseline', outcome: 'PASS', costUsd: 0.01 }),
    ];
    const negArm = [
      makeVerdict({
        runId: 'r2',
        taskId: 't1',
        armId: 'bloated',
        outcome: 'PASS',
        invokedArm: false,
        costUsd: 0.09,
        contextTokenTax: 4000,
      }),
      makeVerdict({
        runId: 'r2',
        taskId: 't2',
        armId: 'bloated',
        outcome: 'PASS',
        invokedArm: true,
        costUsd: 0.09,
        contextTokenTax: 4000,
      }),
    ];
    const negCmp = compareArms({
      armId: 'bloated',
      baselineArmId: 'baseline',
      armVerdicts: negArm,
      baselineVerdicts: negBase,
      primaryObjective: 'gate_pass_rate',
      sameRunPaired: false,
      identicalHashes: true,
    });
    expect(negCmp.verdict).toBe('INCONCLUSIVE');
    expect(negCmp.negativeRoiArm).toBe(true);
    expect(negCmp.warnings).toContain('UNPAIRED_RUNS_WARNING');

    const attr = computeToolAttribution(negArm);
    expect(attr.bypassedAndPassed).toBe(1);
    expect(attr.invokedAndPassed).toBe(1);
    expect(attr.contextTokenTax).toBe(8000);

    const roi = computeRoiMetrics(negArm);
    expect(roi.costPerVerifiedPass).toBeCloseTo(0.09, 6);
  });
});
