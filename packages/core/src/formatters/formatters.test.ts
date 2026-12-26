import { describe, expect, it } from 'vite-plus/test';
import { renderBadgeSvg } from './badge-svg.ts';
import { formatCompact, formatJson, formatMarkdown, formatSarif } from './reports.ts';

describe('formatters and honest SVG badges', () => {
  it('renders distinct Camo-safe SVG badges without faking Verified on custom or dev runs', () => {
    const attested = renderBadgeSvg({
      verificationTier: 'CLOUD_ATTESTED',
      verdict: 'SIGNIFICANT_WIN',
      passPowK: 0.85,
    });
    expect(attested).toContain('CLOUD-ATTESTED');
    expect(attested).not.toContain('<script');
    expect(attested).not.toContain('var(--');

    const custom = renderBadgeSvg({
      verificationTier: 'CLOUD_EXECUTED_CUSTOM_ENDPOINT',
      verdict: 'SIGNIFICANT_WIN',
    });
    expect(custom).toContain('CUSTOM ENDPOINT');
    expect(custom).not.toContain('CLOUD-ATTESTED');

    const dev = renderBadgeSvg({
      verificationTier: 'DEV_UNVERIFIED',
      verdict: 'INCONCLUSIVE',
    });
    expect(dev).toContain('DEV · UNVERIFIED');

    const local = renderBadgeSvg({
      verificationTier: 'SELF_REPORTED_LOCAL',
      verdict: 'SIGNIFICANT_REGRESSION',
    });
    expect(local).toContain('SELF-REPORTED');
  });

  it('formats compact, JSON, SARIF 2.1.0, and Markdown reports consistently', () => {
    const input = {
      suiteName: 'demo-suite',
      verificationTier: 'CLOUD_ATTESTED' as const,
      comparisons: [
        {
          armId: 'skill',
          baselineArmId: 'baseline',
          verdict: 'SIGNIFICANT_WIN' as const,
          testMethod: 'task_clustered_bootstrap' as const,
          passAt1Delta: 0.3,
          ciLower: 0.1,
          ciUpper: 0.5,
          pValue: null,
          negativeRoiArm: false,
          armPassAt1: 0.9,
          armPassPowK: 0.8,
          baselinePassAt1: 0.6,
          baselinePassPowK: 0.5,
          inconclusiveRate: 0,
          warnings: [],
          attribution: {
            invokedAndPassed: 9,
            bypassedAndPassed: 0,
            invokedAndFailed: 1,
            bypassedAndFailed: 0,
            paramHallucinationRate: 0,
            contextTokenTax: 1200,
          },
          roi: {
            costPerVerifiedPass: 0.02,
            tokensPerVerifiedPass: 800,
            medianLatencyMs: 250,
            p95LatencyMs: 400,
            totalCostUsd: 0.18,
            totalTokens: 7200,
          },
        },
      ],
    };

    expect(formatCompact(input)).toContain('SIGNIFICANT_WIN');
    expect(JSON.parse(formatJson(input)).suiteName).toBe('demo-suite');
    const sarif = JSON.parse(formatSarif(input));
    expect(sarif.version).toBe('2.1.0');
    expect(formatMarkdown(input)).toContain('| skill |');
  });
});
