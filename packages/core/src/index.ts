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
