import type { VerificationTier } from '@judexlabs/assize-protocol';
import type { ArmComparisonResult } from '../stats/compare.ts';

export interface ReportFormatInput {
  suiteName: string;
  verificationTier: VerificationTier;
  comparisons: ArmComparisonResult[];
}

export function formatCompact(input: ReportFormatInput): string {
  const lines = [`assize · ${input.suiteName} [${input.verificationTier}]`];
  for (const cmp of input.comparisons) {
    const delta = `${cmp.passAt1Delta >= 0 ? '+' : ''}${(cmp.passAt1Delta * 100).toFixed(1)}%`;
    const roiTag = cmp.negativeRoiArm ? ' NEGATIVE_ROI_ARM' : '';
    const warnTag = cmp.warnings.length > 0 ? ` [${cmp.warnings.join(',')}]` : '';
    lines.push(
      `  ${cmp.armId} vs ${cmp.baselineArmId}: ${cmp.verdict} (Pass@1 ${delta}, Pass^k ${(cmp.armPassPowK * 100).toFixed(1)}%)${roiTag}${warnTag}`,
    );
  }
  return lines.join('\n');
}

export function formatJson(input: ReportFormatInput): string {
  return JSON.stringify(input, null, 2);
}

export function formatSarif(input: ReportFormatInput): string {
  const results = input.comparisons.flatMap((cmp) => {
    const out: Array<{
      ruleId: string;
      level: 'error' | 'warning' | 'note';
      message: { text: string };
    }> = [];
    if (cmp.verdict === 'SIGNIFICANT_REGRESSION') {
      out.push({
        ruleId: 'assize/ablation/regression',
        level: 'error',
        message: {
          text: `Arm "${cmp.armId}" regressed significantly vs "${cmp.baselineArmId}" (${(cmp.passAt1Delta * 100).toFixed(1)}%).`,
        },
      });
    } else if (cmp.verdict === 'INCONCLUSIVE') {
      out.push({
        ruleId: 'assize/ablation/inconclusive',
        level: 'warning',
        message: {
          text: `Arm "${cmp.armId}" vs "${cmp.baselineArmId}" is INCONCLUSIVE.`,
        },
      });
    }
    if (cmp.negativeRoiArm) {
      out.push({
        ruleId: 'assize/roi/negative',
        level: 'warning',
        message: {
          text: `Arm "${cmp.armId}" flagged as NEGATIVE_ROI_ARM (higher cost without significant win).`,
        },
      });
    }
    return out;
  });

  return JSON.stringify(
    {
      version: '2.1.0',
      runs: [
        {
          tool: {
            driver: {
              name: 'assize',
              informationUri: 'https://assize.judexlabs.com',
            },
          },
          results,
        },
      ],
    },
    null,
    2,
  );
}

export function formatMarkdown(input: ReportFormatInput): string {
  const lines = [
    `# Assize Report — ${input.suiteName}`,
    '',
    `Verification Tier: \`${input.verificationTier}\``,
    '',
    '| Arm | Baseline | Verdict | Pass@1 Δ | Pass^k | Inconclusive | ROI |',
    '| :--- | :--- | :--- | ---: | ---: | ---: | :--- |',
  ];
  for (const cmp of input.comparisons) {
    const delta = `${cmp.passAt1Delta >= 0 ? '+' : ''}${(cmp.passAt1Delta * 100).toFixed(1)}%`;
    const roiText = cmp.negativeRoiArm ? 'NEGATIVE_ROI_ARM' : 'OK';
    lines.push(
      `| ${cmp.armId} | ${cmp.baselineArmId} | ${cmp.verdict} | ${delta} | ${(cmp.armPassPowK * 100).toFixed(1)}% | ${(cmp.inconclusiveRate * 100).toFixed(1)}% | ${roiText} |`,
    );
  }
  return lines.join('\n');
}
