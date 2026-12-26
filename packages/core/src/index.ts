export { detectAntiCheatSignals } from './grading/anti-cheat.ts';
export type { AntiCheatInput, IntegritySignals } from './grading/anti-cheat.ts';

export { parseExternalVerifierOutput } from './grading/external-verifiers.ts';
export type {
  ExternalVerifierFormat,
  ExternalVerifierSummary,
  VerifierFinding,
} from './grading/external-verifiers.ts';

export { gradeTier1 } from './grading/tier1.ts';
export type { Tier1CheckResult, Tier1Input, Tier1Result } from './grading/tier1.ts';

export { evaluateBinaryRubric, normalizeQuoteSpace } from './grading/tier2-rubric.ts';
export type {
  BinaryJudgeCaller,
  BinaryJudgeItemResponse,
  BinaryRubricResult,
  GradedRubricItem,
} from './grading/tier2-rubric.ts';

export {
  evaluateBlindPairwise,
  inferModelFamily,
  validateJudgePolicy,
} from './grading/tier2-pairwise.ts';
export type { JudgePolicyResult, PairwiseJudge, PairwiseResult } from './grading/tier2-pairwise.ts';

export { applyHumanOverride, computeCohenKappa } from './grading/tier3-calibration.ts';
export type { KappaResult } from './grading/tier3-calibration.ts';

export { collapseTrialVerdict } from './grading/aggregate.ts';
export type { CollapseTrialInput } from './grading/aggregate.ts';
