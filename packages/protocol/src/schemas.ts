import { z } from 'zod';

export const SCHEMA_VERSION = '1.0' as const;

export const ExecutionTierSchema = z.enum(['worker', 'sandbox', 'local', 'auto']);
export type ExecutionTier = z.infer<typeof ExecutionTierSchema>;

export const RunModeSchema = z.enum(['dev', 'verified']);
export type RunMode = z.infer<typeof RunModeSchema>;

export const VerificationTierSchema = z.enum([
  'CLOUD_ATTESTED',
  'CLOUD_EXECUTED_CUSTOM_ENDPOINT',
  'SELF_REPORTED_LOCAL',
  'DEV_UNVERIFIED',
]);
export type VerificationTier = z.infer<typeof VerificationTierSchema>;

export const LlmProviderSchema = z.enum([
  'openai',
  'anthropic',
  'google',
  'openrouter',
  'openai-compatible',
]);
export type LlmProvider = z.infer<typeof LlmProviderSchema>;

export const CliHarnessKindSchema = z.enum(['claude', 'codex', 'custom']);
export type CliHarnessKind = z.infer<typeof CliHarnessKindSchema>;

const NonEmptyString = z.string().trim().min(1);
const SafeId = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/);
const Sha256Hex = z.string().regex(/^[0-9a-f]{64}$/);

export const BuiltinLoopDriverSchema = z.object({
  id: SafeId,
  type: z.literal('builtin-loop'),
  provider: LlmProviderSchema,
  model: NonEmptyString,
  modelFamily: NonEmptyString.optional(),
  baseURL: z.string().url().optional(),
  temperature: z.number().min(0).max(2).optional(),
  maxOutputTokens: z.number().int().positive().max(131072).optional(),
});

export const HttpDriverSchema = z.object({
  id: SafeId,
  type: z.literal('http'),
  endpoint: z.string().url(),
  method: z.enum(['POST']).default('POST'),
  headers: z.record(z.string(), z.string()).optional(),
  modelFamily: NonEmptyString.optional(),
  baseURL: z.string().url().optional(),
});

export const CommandDriverSchema = z.object({
  id: SafeId,
  type: z.literal('command'),
  command: z.array(NonEmptyString).min(1),
  cwd: NonEmptyString.optional(),
  modelFamily: NonEmptyString.optional(),
});

export const CliHarnessDriverSchema = z.object({
  id: SafeId,
  type: z.literal('cli-harness'),
  harness: CliHarnessKindSchema,
  command: z.array(NonEmptyString).min(1).optional(),
  model: NonEmptyString.optional(),
  modelFamily: NonEmptyString.optional(),
  baseURL: z.string().url().optional(),
});

export const DriverConfigSchema = z.discriminatedUnion('type', [
  BuiltinLoopDriverSchema,
  HttpDriverSchema,
  CommandDriverSchema,
  CliHarnessDriverSchema,
]);
export type DriverConfig = z.infer<typeof DriverConfigSchema>;

export const McpServerArmConfigSchema = z.object({
  transport: z.enum(['streamable-http', 'stdio']),
  url: z.string().url().optional(),
  command: z.array(NonEmptyString).min(1).optional(),
  env: z.record(z.string(), z.string()).optional(),
});

export const ArmOverlaySchema = z.object({
  skillPath: NonEmptyString.optional(),
  docsPath: NonEmptyString.optional(),
  mcp: McpServerArmConfigSchema.optional(),
  cliPackage: NonEmptyString.optional(),
  cliBin: NonEmptyString.optional(),
  libraryPackages: z.array(NonEmptyString).optional(),
  systemPrompt: z.string().optional(),
});

export const ArmConfigSchema = z.object({
  id: SafeId,
  type: z.enum(['baseline', 'skill', 'mcp', 'cli', 'library', 'agent']),
  label: NonEmptyString.optional(),
  skillPath: NonEmptyString.optional(),
  docsPath: NonEmptyString.optional(),
  mcp: McpServerArmConfigSchema.optional(),
  cliPackage: NonEmptyString.optional(),
  cliBin: NonEmptyString.optional(),
  libraryPackages: z.array(NonEmptyString).optional(),
  driverId: SafeId.optional(),
  baseURL: z.string().url().optional(),
  systemPrompt: z.string().optional(),
  overlays: z.array(ArmOverlaySchema).optional(),
});
export type ArmConfig = z.infer<typeof ArmConfigSchema>;

export const BudgetConfigSchema = z.object({
  maxBudgetUsd: z.number().finite().positive().max(1000).default(2),
  maxTotalTokens: z.number().int().positive().max(50_000_000).default(500_000),
  maxSandboxMinutes: z.number().finite().positive().max(600).default(15),
  maxTurnsPerTrial: z.number().int().positive().max(200).default(20),
});
export type BudgetConfig = z.infer<typeof BudgetConfigSchema>;

export const JudgeConfigSchema = z.object({
  id: SafeId,
  provider: LlmProviderSchema,
  model: NonEmptyString,
  modelFamily: NonEmptyString.optional(),
  baseURL: z.string().url().optional(),
});
export type JudgeConfig = z.infer<typeof JudgeConfigSchema>;

export const PrimaryObjectiveSchema = z.enum(['gate_pass_rate', 'pairwise_net_win_rate']);

export const AssizeSuiteSchema = z.object({
  schemaVersion: z.literal(SCHEMA_VERSION).default(SCHEMA_VERSION),
  name: SafeId,
  description: z.string().optional(),
  mode: RunModeSchema.default('dev'),
  executionTier: ExecutionTierSchema.default('auto'),
  primaryObjective: PrimaryObjectiveSchema.default('gate_pass_rate'),
  trials: z.number().int().positive().max(50).default(1),
  drivers: z.array(DriverConfigSchema).min(1),
  arms: z.array(ArmConfigSchema).min(1),
  judges: z.array(JudgeConfigSchema).optional(),
  egress: z.array(NonEmptyString).default([]),
  readOnlyPaths: z.array(NonEmptyString).default([]),
  budgets: BudgetConfigSchema.default({
    maxBudgetUsd: 2,
    maxTotalTokens: 500_000,
    maxSandboxMinutes: 15,
    maxTurnsPerTrial: 20,
  }),
  tasksDir: NonEmptyString.default('tasks'),
  rubricsDir: NonEmptyString.default('rubrics'),
});
export type AssizeSuite = z.infer<typeof AssizeSuiteSchema>;

export const Tier1AssertionSchema = z.discriminatedUnion('type', [
  z.object({
    id: SafeId,
    type: z.literal('json_schema'),
    gate: z.enum(['required', 'advisory']).default('required'),
    requiredKeys: z.array(NonEmptyString).default([]),
  }),
  z.object({
    id: SafeId,
    type: z.literal('contains'),
    gate: z.enum(['required', 'advisory']).default('required'),
    patterns: z.array(NonEmptyString).min(1),
    mode: z.enum(['all', 'any']).default('all'),
  }),
  z.object({
    id: SafeId,
    type: z.literal('anti_slop'),
    gate: z.enum(['required', 'advisory']).default('advisory'),
    phrases: z.array(NonEmptyString).min(1),
    maxHits: z.number().int().nonnegative().default(0),
  }),
  z.object({
    id: SafeId,
    type: z.literal('word_count'),
    gate: z.enum(['required', 'advisory']).default('required'),
    min: z.number().int().nonnegative().optional(),
    max: z.number().int().positive().optional(),
  }),
  z.object({
    id: SafeId,
    type: z.literal('citation_snapshot'),
    gate: z.enum(['required', 'advisory']).default('required'),
    sources: z
      .array(
        z.object({
          id: SafeId,
          path: NonEmptyString,
          sha256: Sha256Hex,
        }),
      )
      .min(1),
    minVerifiedCitations: z.number().int().positive().default(1),
  }),
  z.object({
    id: SafeId,
    type: z.literal('command'),
    gate: z.enum(['required', 'advisory']).default('required'),
    command: z.array(NonEmptyString).min(1),
    parser: z
      .enum(['exit_code', 'sarif', 'remand', 'miter', 'inquest', 'rostra', 'json'])
      .default('exit_code'),
  }),
  z.object({
    id: SafeId,
    type: z.literal('external_verifier'),
    gate: z.enum(['required', 'advisory']).default('required'),
    format: z.enum(['sarif', 'remand', 'miter', 'inquest', 'rostra', 'json']),
    outputPath: NonEmptyString,
  }),
]);
export type Tier1Assertion = z.infer<typeof Tier1AssertionSchema>;

export const TaskDocumentSchema = z.object({
  id: SafeId,
  category: NonEmptyString.default('general'),
  workspace: NonEmptyString.optional(),
  rubrics: z.array(SafeId).default([]),
  readOnlyPaths: z.array(NonEmptyString).default([]),
  assertions: z.array(Tier1AssertionSchema).default([]),
  inputs: z.record(z.string(), z.unknown()).default({}),
  prompt: NonEmptyString,
  context: z.string().optional(),
  groundTruth: z.string().optional(),
});
export type TaskDocument = z.infer<typeof TaskDocumentSchema>;

export const RubricItemSchema = z.object({
  id: SafeId,
  criterion: NonEmptyString,
  required: z.boolean().default(true),
  guidance: z.string().optional(),
});
export type RubricItem = z.infer<typeof RubricItemSchema>;

export const RubricDocumentSchema = z.object({
  id: SafeId,
  mode: z.enum(['binary_quoted', 'pairwise_blind']).default('binary_quoted'),
  description: z.string().optional(),
  items: z.array(RubricItemSchema).min(1),
});
export type RubricDocument = z.infer<typeof RubricDocumentSchema>;

export const TraceEventTypeSchema = z.enum([
  'turn_start',
  'llm_call',
  'tool_discover',
  'tool_call',
  'tool_result',
  'cli_exec',
  'file_diff',
  'budget_tick',
  'error',
]);
export type TraceEventType = z.infer<typeof TraceEventTypeSchema>;

export const TraceEventSchema = z.object({
  type: TraceEventTypeSchema,
  seq: z.number().int().nonnegative(),
  turn: z.number().int().nonnegative(),
  timestamp: z.string().datetime(),
  toolName: z.string().optional(),
  args: z.unknown().optional(),
  result: z.unknown().optional(),
  command: z.array(z.string()).optional(),
  exitCode: z.number().int().optional(),
  schemaError: z.string().optional(),
  bytes: z.number().int().nonnegative().optional(),
  latencyMs: z.number().nonnegative().optional(),
  inputTokens: z.number().int().nonnegative().optional(),
  outputTokens: z.number().int().nonnegative().optional(),
  costUsd: z.number().nonnegative().optional(),
  message: z.string().optional(),
});
export type TraceEvent = z.infer<typeof TraceEventSchema>;

export const TraceBundleSchema = z.object({
  schemaVersion: z.literal(SCHEMA_VERSION).default(SCHEMA_VERSION),
  bundleId: SafeId,
  runId: SafeId,
  suiteName: SafeId,
  suiteHash: Sha256Hex,
  taskHash: Sha256Hex,
  rubricHash: Sha256Hex,
  mode: RunModeSchema,
  verificationTier: VerificationTierSchema,
  executionTier: z.enum(['worker', 'sandbox', 'local']),
  status: z.enum(['COMPLETED', 'BUDGET_HALTED', 'FAILED']),
  haltReason: z.string().optional(),
  manifestSha256: Sha256Hex,
  createdAt: z.string().datetime(),
  trials: z.array(
    z.object({
      trialId: SafeId,
      taskId: SafeId,
      driverId: SafeId,
      armId: SafeId,
      repeatIndex: z.number().int().nonnegative(),
      trajectoryPath: NonEmptyString,
      artifactPath: NonEmptyString.optional(),
    }),
  ),
  totals: z.object({
    inputTokens: z.number().int().nonnegative(),
    outputTokens: z.number().int().nonnegative(),
    costUsd: z.number().nonnegative(),
    sandboxSeconds: z.number().nonnegative(),
  }),
});
export type TraceBundle = z.infer<typeof TraceBundleSchema>;

export const TrialOutcomeKindSchema = z.enum(['PASS', 'FAIL', 'FAILED_GATE', 'INCONCLUSIVE']);
export type TrialOutcomeKind = z.infer<typeof TrialOutcomeKindSchema>;

export const TrialVerdictSchema = z.object({
  runId: SafeId,
  trialId: SafeId,
  taskId: SafeId,
  driverId: SafeId,
  armId: SafeId,
  outcome: TrialOutcomeKindSchema,
  rawOutcome: TrialOutcomeKindSchema,
  failedGate: z.boolean(),
  tier1Passed: z.boolean(),
  tier2Status: z.enum(['passed', 'failed', 'inconclusive', 'skipped']),
  humanOverride: z.enum(['PASS', 'FAIL']).optional(),
  invokedArm: z.boolean(),
  paramHallucinations: z.number().int().nonnegative().default(0),
  contextTokenTax: z.number().int().nonnegative().default(0),
  inputTokens: z.number().int().nonnegative(),
  outputTokens: z.number().int().nonnegative(),
  costUsd: z.number().nonnegative(),
  latencyMs: z.number().nonnegative(),
  integrityFlags: z.array(z.string()).default([]),
  inconclusiveReason: z.string().optional(),
});
export type TrialVerdict = z.infer<typeof TrialVerdictSchema>;

export const AblationVerdictSchema = z.enum([
  'SIGNIFICANT_WIN',
  'SIGNIFICANT_REGRESSION',
  'INCONCLUSIVE',
]);
export type AblationVerdict = z.infer<typeof AblationVerdictSchema>;

export const ProviderProvenanceSchema = z.object({
  role: z.enum(['driver', 'judge', 'arm']),
  id: SafeId,
  provider: NonEmptyString,
  model: NonEmptyString.optional(),
  modelFamily: NonEmptyString.optional(),
  modelFamilySource: z.enum(['INFERRED', 'DECLARED_BY_AUTHOR', 'UNKNOWN']).optional(),
  endpointVerified: z.boolean(),
});
export type ProviderProvenance = z.infer<typeof ProviderProvenanceSchema>;

export const AttestationPayloadSchema = z.object({
  schemaVersion: z.literal(SCHEMA_VERSION).default(SCHEMA_VERSION),
  bundleId: SafeId,
  suiteHash: Sha256Hex,
  manifestSha256: Sha256Hex,
  mode: RunModeSchema,
  verificationTier: VerificationTierSchema,
  providerProvenance: z.array(ProviderProvenanceSchema),
  verdictHash: Sha256Hex,
  executedAt: z.string().datetime(),
  keyId: SafeId,
});
export type AttestationPayload = z.infer<typeof AttestationPayloadSchema>;

export const AttestationEnvelopeSchema = z.object({
  algorithm: z.literal('Ed25519'),
  keyId: SafeId,
  signatureBase64: NonEmptyString,
  payload: AttestationPayloadSchema,
});
export type AttestationEnvelope = z.infer<typeof AttestationEnvelopeSchema>;

export const ReportSnapshotSchema = z.object({
  schemaVersion: z.literal(SCHEMA_VERSION).default(SCHEMA_VERSION),
  reportId: SafeId,
  bundleId: SafeId,
  manifestSha256: Sha256Hex,
  parentReportId: SafeId.optional(),
  mode: RunModeSchema,
  verificationTier: VerificationTierSchema,
  visibility: z.enum(['private', 'public']).default('private'),
  createdAt: z.string().datetime(),
  summary: z.object({
    armComparisons: z.array(z.record(z.string(), z.unknown())),
    inconclusiveCount: z.number().int().nonnegative(),
    judgeHumanKappa: z.number().min(-1).max(1).nullable().optional(),
  }),
});
export type ReportSnapshot = z.infer<typeof ReportSnapshotSchema>;
