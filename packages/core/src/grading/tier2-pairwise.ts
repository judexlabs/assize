import type { RunMode } from '@judexlabs/assize-protocol';

export interface PairwiseJudge {
  id: string;
  family: string;
  call: (params: {
    prompt: string;
    alpha: string;
    beta: string;
  }) => Promise<{ winner: 'ALPHA' | 'BETA' | 'TIE'; rationale: string }>;
}

export interface PairwiseResult {
  outcome: 'WIN_A' | 'WIN_B' | 'TIE' | 'INCONCLUSIVE_POSITION_FLIP' | 'INCONCLUSIVE_PANEL_SPLIT';
  flipCount: number;
  judgeVotes: Array<{
    judgeId: string;
    family: string;
    forwardWinner: string;
    swappedWinner: string;
    resolved: 'WIN_A' | 'WIN_B' | 'TIE' | 'INCONCLUSIVE_POSITION_FLIP';
  }>;
}

export interface JudgePolicyResult {
  ok: boolean;
  warnings: string[];
  error?: string;
}

export function inferModelFamily(
  provider: string,
  model?: string,
  declared?: string,
): { family: string | null; source: 'INFERRED' | 'DECLARED_BY_AUTHOR' | 'UNKNOWN' } {
  if (declared && declared.trim().length > 0) {
    return { family: declared.trim().toLowerCase(), source: 'DECLARED_BY_AUTHOR' };
  }
  const p = provider.toLowerCase();
  const m = (model ?? '').toLowerCase();
  if (p === 'openai' || m.startsWith('gpt-') || m.startsWith('o1') || m.startsWith('o3')) {
    return { family: 'openai', source: 'INFERRED' };
  }
  if (p === 'anthropic' || m.includes('claude')) {
    return { family: 'anthropic', source: 'INFERRED' };
  }
  if (p === 'google' || m.includes('gemini')) {
    return { family: 'google', source: 'INFERRED' };
  }
  if (m.includes('deepseek')) {
    return { family: 'deepseek', source: 'INFERRED' };
  }
  if (m.includes('llama') || m.includes('meta/')) {
    return { family: 'meta', source: 'INFERRED' };
  }
  return { family: null, source: 'UNKNOWN' };
}

export function validateJudgePolicy(input: {
  mode: RunMode;
  driverProvider: string;
  driverModel?: string;
  driverDeclaredFamily?: string;
  judges: Array<{ provider: string; model?: string; declaredFamily?: string }>;
}): JudgePolicyResult {
  const warnings: string[] = [];
  const driverFamily = inferModelFamily(
    input.driverProvider,
    input.driverModel,
    input.driverDeclaredFamily,
  );
  const judgeFamilies = input.judges.map((j) =>
    inferModelFamily(j.provider, j.model, j.declaredFamily),
  );
  const distinctJudgeFamilies = new Set(
    judgeFamilies.map((f) => f.family).filter((f): f is string => f !== null),
  );

  if (driverFamily.family && judgeFamilies.some((jf) => jf.family === driverFamily.family)) {
    warnings.push('SAME_FAMILY_JUDGE_WARNING');
  }

  if (input.mode !== 'verified') {
    return { ok: true, warnings };
  }

  if (driverFamily.source === 'UNKNOWN') {
    return {
      ok: false,
      warnings,
      error:
        'Verified mode requires known driver modelFamily (or explicit declaredFamily with a >= 2 family judge panel)',
    };
  }
  if (driverFamily.source === 'DECLARED_BY_AUTHOR' && distinctJudgeFamilies.size < 2) {
    return {
      ok: false,
      warnings,
      error: 'Opaque driver with declared modelFamily requires a >= 2 distinct-family judge panel',
    };
  }
  if (warnings.includes('SAME_FAMILY_JUDGE_WARNING') && distinctJudgeFamilies.size < 2) {
    return {
      ok: false,
      warnings,
      error: 'Verified mode disallows single same-family judge',
    };
  }
  return { ok: true, warnings };
}

function mapForward(winner: 'ALPHA' | 'BETA' | 'TIE'): 'WIN_A' | 'WIN_B' | 'TIE' {
  if (winner === 'ALPHA') return 'WIN_A';
  if (winner === 'BETA') return 'WIN_B';
  return 'TIE';
}

function mapSwapped(winner: 'ALPHA' | 'BETA' | 'TIE'): 'WIN_A' | 'WIN_B' | 'TIE' {
  if (winner === 'ALPHA') return 'WIN_B';
  if (winner === 'BETA') return 'WIN_A';
  return 'TIE';
}

export async function evaluateBlindPairwise(
  input: { outputA: string; outputB: string; prompt: string },
  judges: PairwiseJudge[],
): Promise<PairwiseResult> {
  const judgeVotes: PairwiseResult['judgeVotes'] = [];
  let flipCount = 0;

  for (const judge of judges) {
    const forward = await judge.call({
      prompt: input.prompt,
      alpha: input.outputA,
      beta: input.outputB,
    });
    const swapped = await judge.call({
      prompt: input.prompt,
      alpha: input.outputB,
      beta: input.outputA,
    });
    const forwardMapped = mapForward(forward.winner);
    const swappedMapped = mapSwapped(swapped.winner);

    if (forwardMapped === swappedMapped) {
      judgeVotes.push({
        judgeId: judge.id,
        family: judge.family,
        forwardWinner: forwardMapped,
        swappedWinner: swappedMapped,
        resolved: forwardMapped,
      });
    } else {
      flipCount += 1;
      judgeVotes.push({
        judgeId: judge.id,
        family: judge.family,
        forwardWinner: forwardMapped,
        swappedWinner: swappedMapped,
        resolved: 'INCONCLUSIVE_POSITION_FLIP',
      });
    }
  }

  const resolvedSet = new Set(judgeVotes.map((v) => v.resolved));
  if (resolvedSet.size === 1) {
    const single = judgeVotes[0]?.resolved ?? 'INCONCLUSIVE_POSITION_FLIP';
    return { outcome: single, flipCount, judgeVotes };
  }
  if (
    resolvedSet.has('INCONCLUSIVE_POSITION_FLIP') &&
    !resolvedSet.has('WIN_A') &&
    !resolvedSet.has('WIN_B')
  ) {
    return { outcome: 'INCONCLUSIVE_POSITION_FLIP', flipCount, judgeVotes };
  }
  return { outcome: 'INCONCLUSIVE_PANEL_SPLIT', flipCount, judgeVotes };
}
