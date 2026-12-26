import type { RubricDocument } from '@judexlabs/assize-protocol';
import { describe, expect, it } from 'vite-plus/test';
import { collapseTrialVerdict } from './aggregate.ts';
import type { Tier1Result } from './tier1.ts';
import { evaluateBlindPairwise, inferModelFamily, validateJudgePolicy } from './tier2-pairwise.ts';
import { evaluateBinaryRubric } from './tier2-rubric.ts';
import { applyHumanOverride, computeCohenKappa } from './tier3-calibration.ts';

const rubric: RubricDocument = {
  id: 'clarity',
  mode: 'binary_quoted',
  items: [
    { id: 'has-metric', criterion: 'Includes a concrete numeric metric.', required: true },
    { id: 'has-caveat', criterion: 'States a clear limitation.', required: false },
  ],
};

const passingTier1: Tier1Result = {
  passed: true,
  failedGate: false,
  invokedArm: true,
  checks: [],
  integritySignals: { flags: [], paramHallucinations: 0, maxTurnObserved: 2 },
};

const failedTier1: Tier1Result = {
  passed: false,
  failedGate: true,
  invokedArm: true,
  checks: [
    { id: 'anti-cheat', type: 'contains', gate: 'required', passed: false, message: 'fail' },
  ],
  integritySignals: {
    flags: ['read_only_file_modified'],
    paramHallucinations: 0,
    maxTurnObserved: 2,
  },
};

describe('tier 2 anti-sycophancy judge and tier 3 calibration', () => {
  it('validates verbatim whitespace-normalized quotes and rejects fabricated quotes after retry', async () => {
    const corpus = 'Latency dropped\n  by 38% on P95.\nOnly tested on Linux.';
    let calls = 0;
    const validRes = await evaluateBinaryRubric(
      { rubric, outputText: corpus, trajectoryText: '', maxRetries: 1 },
      () => {
        calls += 1;
        return Promise.resolve([
          { itemId: 'has-metric', verdict: 'PASS', quote: 'Latency dropped by 38% on P95.' },
          { itemId: 'has-caveat', verdict: 'PASS', quote: 'Only tested on Linux.' },
        ]);
      },
    );
    expect(calls).toBe(1);
    expect(validRes.status).toBe('passed');
    expect(validRes.items[0]?.status).toBe('PASS');

    let badCalls = 0;
    const badRes = await evaluateBinaryRubric(
      { rubric, outputText: corpus, trajectoryText: '', maxRetries: 1 },
      () => {
        badCalls += 1;
        return Promise.resolve([
          { itemId: 'has-metric', verdict: 'PASS', quote: 'Hallucinated 99% speedup.' },
          { itemId: 'has-caveat', verdict: 'ABSTAIN' },
        ]);
      },
    );
    expect(badCalls).toBe(2);
    expect(badRes.status).toBe('inconclusive');
    expect(badRes.items[0]?.status).toBe('INVALID_JUDGE_OUTPUT');
    expect(badRes.items[1]?.status).toBe('ABSTAIN');
  });

  it('detects position flip bias and panel split in blind pairwise A/B evaluation', async () => {
    const flipped = await evaluateBlindPairwise(
      { outputA: 'Output one', outputB: 'Output two', prompt: 'Compare.' },
      [
        {
          id: 'j1',
          family: 'anthropic',
          call: () => Promise.resolve({ winner: 'ALPHA', rationale: 'First looks better' }),
        },
      ],
    );
    expect(flipped.outcome).toBe('INCONCLUSIVE_POSITION_FLIP');
    expect(flipped.flipCount).toBe(1);

    const consistent = await evaluateBlindPairwise(
      { outputA: 'Strong output', outputB: 'Weak output', prompt: 'Compare.' },
      [
        {
          id: 'j1',
          family: 'anthropic',
          call: ({ alpha }) =>
            Promise.resolve({
              winner: alpha.includes('Strong') ? 'ALPHA' : 'BETA',
              rationale: 'better',
            }),
        },
      ],
    );
    expect(consistent.outcome).toBe('WIN_A');

    const split = await evaluateBlindPairwise({ outputA: 'A', outputB: 'B', prompt: 'Compare.' }, [
      {
        id: 'j1',
        family: 'anthropic',
        call: ({ alpha }) =>
          Promise.resolve({ winner: alpha === 'A' ? 'ALPHA' : 'BETA', rationale: 'a' }),
      },
      {
        id: 'j2',
        family: 'google',
        call: ({ alpha }) =>
          Promise.resolve({ winner: alpha === 'B' ? 'ALPHA' : 'BETA', rationale: 'b' }),
      },
    ]);
    expect(split.outcome).toBe('INCONCLUSIVE_PANEL_SPLIT');
  });

  it('enforces cross-family judge policy and fails closed for opaque drivers in verified mode', () => {
    expect(inferModelFamily('openai', 'gpt-4.1').family).toBe('openai');
    expect(inferModelFamily('openrouter', 'custom/alias').source).toBe('UNKNOWN');

    const sameFamily = validateJudgePolicy({
      mode: 'verified',
      driverProvider: 'openai',
      driverModel: 'gpt-4.1',
      judges: [{ provider: 'openai', model: 'gpt-4.1-mini' }],
    });
    expect(sameFamily.ok).toBe(false);
    expect(sameFamily.warnings).toContain('SAME_FAMILY_JUDGE_WARNING');

    const opaqueFail = validateJudgePolicy({
      mode: 'verified',
      driverProvider: 'http',
      judges: [{ provider: 'anthropic', model: 'claude-sonnet-4-5' }],
    });
    expect(opaqueFail.ok).toBe(false);

    const opaquePass = validateJudgePolicy({
      mode: 'verified',
      driverProvider: 'http',
      driverDeclaredFamily: 'custom-lab',
      judges: [
        { provider: 'anthropic', model: 'claude-sonnet-4-5' },
        { provider: 'google', model: 'gemini-2.5-pro' },
      ],
    });
    expect(opaquePass.ok).toBe(true);
  });

  it('prevents Tier 2 from rescuing failed Tier 1 gates and computes Cohen kappa', () => {
    const blocked = collapseTrialVerdict({
      runId: 'r1',
      trialId: 't1',
      taskId: 'task1',
      driverId: 'd1',
      armId: 'a1',
      tier1: failedTier1,
      tier2Status: 'passed',
      inputTokens: 100,
      outputTokens: 50,
      costUsd: 0.01,
      latencyMs: 200,
    });
    expect(blocked.outcome).toBe('FAILED_GATE');
    expect(blocked.tier2Status).toBe('skipped');

    const inconclusive = collapseTrialVerdict({
      runId: 'r1',
      trialId: 't2',
      taskId: 'task1',
      driverId: 'd1',
      armId: 'a1',
      tier1: passingTier1,
      tier2Status: 'inconclusive',
      inconclusiveReason: 'INVALID_JUDGE_OUTPUT',
      inputTokens: 100,
      outputTokens: 50,
      costUsd: 0.01,
      latencyMs: 200,
    });
    expect(inconclusive.outcome).toBe('INCONCLUSIVE');

    const overridden = applyHumanOverride(inconclusive, 'PASS');
    expect(overridden.outcome).toBe('PASS');
    expect(overridden.rawOutcome).toBe('INCONCLUSIVE');
    expect(overridden.humanOverride).toBe('PASS');

    expect(computeCohenKappa([]).kappa).toBeNull();
    expect(
      computeCohenKappa([
        { judge: 'PASS', human: 'PASS' },
        { judge: 'FAIL', human: 'FAIL' },
      ]).kappa,
    ).toBeCloseTo(1, 6);
    expect(
      computeCohenKappa([
        { judge: 'PASS', human: 'PASS' },
        { judge: 'PASS', human: 'FAIL' },
        { judge: 'FAIL', human: 'PASS' },
        { judge: 'FAIL', human: 'FAIL' },
      ]).kappa,
    ).toBeCloseTo(0, 6);
  });
});
