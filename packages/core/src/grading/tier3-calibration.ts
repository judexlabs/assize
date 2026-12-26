import type { TrialVerdict } from '@judexlabs/assize-protocol';

export interface KappaResult {
  kappa: number | null;
  agreementRate: number;
  total: number;
  disagreements: number;
}

export function computeCohenKappa(
  pairs: Array<{ judge: 'PASS' | 'FAIL'; human: 'PASS' | 'FAIL' }>,
): KappaResult {
  const total = pairs.length;
  if (total === 0) {
    return { kappa: null, agreementRate: 0, total: 0, disagreements: 0 };
  }

  let a = 0;
  let b = 0;
  let c = 0;
  let d = 0;
  for (const pair of pairs) {
    if (pair.judge === 'PASS' && pair.human === 'PASS') a += 1;
    else if (pair.judge === 'PASS' && pair.human === 'FAIL') b += 1;
    else if (pair.judge === 'FAIL' && pair.human === 'PASS') c += 1;
    else d += 1;
  }

  const disagreements = b + c;
  const po = (a + d) / total;
  const pYes = ((a + b) / total) * ((a + c) / total);
  const pNo = ((c + d) / total) * ((b + d) / total);
  const pe = pYes + pNo;
  const denom = 1 - pe;
  const kappa = denom === 0 ? (po === 1 ? 1 : 0) : (po - pe) / denom;

  return {
    kappa,
    agreementRate: po,
    total,
    disagreements,
  };
}

export function applyHumanOverride(verdict: TrialVerdict, override: 'PASS' | 'FAIL'): TrialVerdict {
  return {
    ...verdict,
    humanOverride: override,
    outcome: override,
  };
}
