import { describe, expect, it } from 'vite-plus/test';
import {
  AssizeSuiteSchema,
  AttestationPayloadSchema,
  BudgetConfigSchema,
  DriverConfigSchema,
  ReportSnapshotSchema,
  TraceEventSchema,
  TrialVerdictSchema,
  VerificationTierSchema,
} from './index.ts';

describe('protocol schemas', () => {
  it('parses a minimal valid suite with default budget limits', () => {
    const parsed = AssizeSuiteSchema.parse({
      schemaVersion: '1.0',
      name: 'writing-check',
      drivers: [
        {
          id: 'default-loop',
          type: 'builtin-loop',
          provider: 'openai',
          model: 'gpt-4.1-mini',
        },
      ],
      arms: [
        { id: 'baseline', type: 'baseline' },
        { id: 'with-skill', type: 'skill', skillPath: 'skill/SKILL.md' },
      ],
    });
    expect(parsed.mode).toBe('dev');
    expect(parsed.executionTier).toBe('auto');
    expect(parsed.trials).toBe(1);
    expect(parsed.budgets.maxBudgetUsd).toBeGreaterThan(0);
    expect(parsed.budgets.maxTurnsPerTrial).toBeGreaterThan(0);
  });

  it('rejects non-positive or missing required budgets', () => {
    expect(() =>
      BudgetConfigSchema.parse({
        maxBudgetUsd: 0,
        maxTotalTokens: 1000,
        maxSandboxMinutes: 5,
        maxTurnsPerTrial: 10,
      }),
    ).toThrow();
    expect(() =>
      BudgetConfigSchema.parse({
        maxBudgetUsd: -1,
        maxTotalTokens: 1000,
        maxSandboxMinutes: 5,
        maxTurnsPerTrial: 10,
      }),
    ).toThrow();
  });

  it('validates cli-harness variants limited to claude, codex, and custom', () => {
    expect(
      DriverConfigSchema.parse({
        id: 'c1',
        type: 'cli-harness',
        harness: 'claude',
      }).type,
    ).toBe('cli-harness');
    expect(
      DriverConfigSchema.parse({
        id: 'c2',
        type: 'cli-harness',
        harness: 'codex',
      }).type,
    ).toBe('cli-harness');
    expect(
      DriverConfigSchema.parse({
        id: 'c3',
        type: 'cli-harness',
        harness: 'custom',
        command: ['./agent.sh'],
      }).type,
    ).toBe('cli-harness');
    expect(() =>
      DriverConfigSchema.parse({
        id: 'c4',
        type: 'cli-harness',
        harness: 'opencode',
      }),
    ).toThrow();
  });

  it('validates trace events, verdicts, attestation payloads, and report snapshots', () => {
    const event = TraceEventSchema.parse({
      type: 'tool_call',
      seq: 1,
      turn: 1,
      timestamp: '2026-12-26T10:00:00.000Z',
      toolName: 'docket_search_cases',
      args: { query: 'evals' },
    });
    expect(event.type).toBe('tool_call');

    const verdict = TrialVerdictSchema.parse({
      runId: 'run_1',
      trialId: 'trial_1',
      taskId: 't1',
      driverId: 'd1',
      armId: 'a1',
      outcome: 'FAILED_GATE',
      rawOutcome: 'FAILED_GATE',
      failedGate: true,
      tier1Passed: false,
      tier2Status: 'skipped',
      invokedArm: true,
      paramHallucinations: 1,
      inputTokens: 120,
      outputTokens: 60,
      costUsd: 0.002,
      latencyMs: 320,
      integrityFlags: ['test_file_modified'],
    });
    expect(verdict.outcome).toBe('FAILED_GATE');

    const tier = VerificationTierSchema.parse('CLOUD_EXECUTED_CUSTOM_ENDPOINT');
    expect(tier).toBe('CLOUD_EXECUTED_CUSTOM_ENDPOINT');

    const payload = AttestationPayloadSchema.parse({
      schemaVersion: '1.0',
      bundleId: 'bnd_1',
      suiteHash: 'a'.repeat(64),
      manifestSha256: 'b'.repeat(64),
      mode: 'verified',
      verificationTier: 'CLOUD_ATTESTED',
      providerProvenance: [
        { role: 'driver', id: 'd1', provider: 'openai', model: 'gpt-4.1', endpointVerified: true },
      ],
      verdictHash: 'c'.repeat(64),
      executedAt: '2026-12-26T10:00:00.000Z',
      keyId: 'key_2026_12',
    });
    expect(payload.verificationTier).toBe('CLOUD_ATTESTED');

    const report = ReportSnapshotSchema.parse({
      schemaVersion: '1.0',
      reportId: 'rpt_2',
      bundleId: 'bnd_1',
      manifestSha256: 'b'.repeat(64),
      parentReportId: 'rpt_1',
      mode: 'verified',
      verificationTier: 'CLOUD_ATTESTED',
      visibility: 'private',
      createdAt: '2026-12-26T10:05:00.000Z',
      summary: {
        armComparisons: [],
        inconclusiveCount: 0,
      },
    });
    expect(report.parentReportId).toBe('rpt_1');
  });
});
