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

export { computePassMetrics, computeRoiMetrics, computeToolAttribution } from './stats/metrics.ts';
export type { PassMetrics, RoiMetrics, ToolAttributionSummary } from './stats/metrics.ts';

export { exactMcNemarTest, taskClusteredBootstrapCI } from './stats/significance.ts';
export type { BootstrapCIResult, McNemarResult } from './stats/significance.ts';

export { compareArms } from './stats/compare.ts';
export type { ArmComparisonResult, CompareArmsInput } from './stats/compare.ts';

export {
  buildWellKnownKeysDocument,
  generateEd25519KeyPair,
  resolveVerificationTier,
  signAttestation,
  verifyAttestation,
} from './attestation/ed25519.ts';
export type { WellKnownKeysDocument } from './attestation/ed25519.ts';

export { createReportSnapshot } from './attestation/report-snapshot.ts';
export type { CreateReportSnapshotInput } from './attestation/report-snapshot.ts';

export { formatCompact, formatJson, formatMarkdown, formatSarif } from './formatters/reports.ts';
export type { ReportFormatInput } from './formatters/reports.ts';

export { renderBadgeSvg } from './formatters/badge-svg.ts';

export { createBudgetLedger } from './runtime/budget.ts';
export type { BudgetLedger, BudgetSnapshot } from './runtime/budget.ts';

export { createHttpMcpTransport, createMcpTelemetryProxy } from './runtime/mcp-proxy.ts';
export type {
  McpJsonRpcTransport,
  McpProxyStats,
  McpTelemetryProxy,
  McpToolDescriptor,
} from './runtime/mcp-proxy.ts';

export { parseCliHarnessEvents, runBuiltinLoop, runHttpDriver } from './runtime/drivers.ts';
export type {
  BuiltinLoopInput,
  BuiltinModelTurnResponse,
  DriverRunResult,
} from './runtime/drivers.ts';
