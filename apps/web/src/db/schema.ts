import { integer, real, sqliteTable, text } from 'drizzle-orm/sqlite-core';

export const suites = sqliteTable('suites', {
  id: text('id').primaryKey(),
  ownerId: text('owner_id').notNull(),
  name: text('name').notNull(),
  suiteHash: text('suite_hash').notNull(),
  taskHash: text('task_hash').notNull(),
  rubricHash: text('rubric_hash').notNull(),
  resolvedTier: text('resolved_tier').notNull(),
  sourceType: text('source_type').notNull(),
  sourceRef: text('source_ref'),
  r2Prefix: text('r2_prefix').notNull(),
  taskCount: integer('task_count').notNull(),
  createdAt: text('created_at').notNull(),
});

export const runs = sqliteTable('runs', {
  id: text('id').primaryKey(),
  suiteId: text('suite_id').notNull(),
  ownerId: text('owner_id').notNull(),
  bundleId: text('bundle_id').notNull(),
  mode: text('mode').notNull(),
  verificationTier: text('verification_tier').notNull(),
  executionTier: text('execution_tier').notNull(),
  status: text('status').notNull(),
  haltReason: text('halt_reason'),
  trialsPerTask: integer('trials_per_task').notNull(),
  hasCustomEndpoint: integer('has_custom_endpoint', { mode: 'boolean' }).notNull(),
  billingMode: text('billing_mode').notNull(),
  totalInputTokens: integer('total_input_tokens').notNull().default(0),
  totalOutputTokens: integer('total_output_tokens').notNull().default(0),
  totalCostUsd: real('total_cost_usd').notNull().default(0),
  totalSandboxSeconds: real('total_sandbox_seconds').notNull().default(0),
  manifestSha256: text('manifest_sha256'),
  expiresAt: text('expires_at'),
  createdAt: text('created_at').notNull(),
  completedAt: text('completed_at'),
});

export const trials = sqliteTable('trials', {
  id: text('id').primaryKey(),
  runId: text('run_id').notNull(),
  taskId: text('task_id').notNull(),
  driverId: text('driver_id').notNull(),
  armId: text('arm_id').notNull(),
  repeatIndex: integer('repeat_index').notNull(),
  trajectoryR2Key: text('trajectory_r2_key').notNull(),
  artifactR2Key: text('artifact_r2_key'),
  status: text('status').notNull(),
  createdAt: text('created_at').notNull(),
});

export const verdicts = sqliteTable('verdicts', {
  id: text('id').primaryKey(),
  reportId: text('report_id').notNull(),
  runId: text('run_id').notNull(),
  trialId: text('trial_id').notNull(),
  taskId: text('task_id').notNull(),
  driverId: text('driver_id').notNull(),
  armId: text('arm_id').notNull(),
  outcome: text('outcome').notNull(),
  rawOutcome: text('raw_outcome').notNull(),
  failedGate: integer('failed_gate', { mode: 'boolean' }).notNull(),
  tier1Passed: integer('tier1_passed', { mode: 'boolean' }).notNull(),
  tier2Status: text('tier2_status').notNull(),
  humanOverride: text('human_override'),
  invokedArm: integer('invoked_arm', { mode: 'boolean' }).notNull(),
  paramHallucinations: integer('param_hallucinations').notNull().default(0),
  contextTokenTax: integer('context_token_tax').notNull().default(0),
  costUsd: real('cost_usd').notNull().default(0),
  latencyMs: real('latency_ms').notNull().default(0),
  createdAt: text('created_at').notNull(),
});

export const reports = sqliteTable('reports', {
  id: text('id').primaryKey(),
  bundleId: text('bundle_id').notNull(),
  runId: text('run_id').notNull(),
  ownerId: text('owner_id').notNull(),
  parentReportId: text('parent_report_id'),
  suiteName: text('suite_name').notNull(),
  mode: text('mode').notNull(),
  verificationTier: text('verification_tier').notNull(),
  visibility: text('visibility').notNull(),
  manifestSha256: text('manifest_sha256').notNull(),
  taskCount: integer('task_count').notNull(),
  trialsPerTask: integer('trials_per_task').notNull(),
  summaryJson: text('summary_json').notNull(),
  attestationJson: text('attestation_json'),
  indexed: integer('indexed', { mode: 'boolean' }).notNull().default(false),
  createdAt: text('created_at').notNull(),
});

export const ablationSummaries = sqliteTable('ablation_summaries', {
  id: text('id').primaryKey(),
  reportId: text('report_id').notNull(),
  armId: text('arm_id').notNull(),
  baselineArmId: text('baseline_arm_id').notNull(),
  verdict: text('verdict').notNull(),
  passAt1Delta: real('pass_at_1_delta').notNull(),
  armPassPowK: real('arm_pass_pow_k').notNull(),
  inconclusiveRate: real('inconclusive_rate').notNull(),
  negativeRoiArm: integer('negative_roi_arm', { mode: 'boolean' }).notNull(),
  metricsJson: text('metrics_json').notNull(),
});

export const humanCalibrations = sqliteTable('human_calibrations', {
  id: text('id').primaryKey(),
  reportId: text('report_id').notNull(),
  trialId: text('trial_id').notNull(),
  reviewerId: text('reviewer_id').notNull(),
  aiOutcome: text('ai_outcome').notNull(),
  humanOutcome: text('human_outcome').notNull(),
  note: text('note'),
  createdAt: text('created_at').notNull(),
});

export const publicIndexEntries = sqliteTable('public_index_entries', {
  reportId: text('report_id').primaryKey(),
  suiteName: text('suite_name').notNull(),
  sutType: text('sut_type').notNull(),
  verificationTier: text('verification_tier').notNull(),
  headlineVerdict: text('headline_verdict').notNull(),
  admittedBy: text('admitted_by').notNull(),
  admittedAt: text('admitted_at').notNull(),
});

export const dailyBudgets = sqliteTable('daily_budgets', {
  day: text('day').primaryKey(),
  sandboxMinutes: real('sandbox_minutes').notNull().default(0),
  aiBudgetUsd: real('ai_budget_usd').notNull().default(0),
  runCount: integer('run_count').notNull().default(0),
});

export const auditEvents = sqliteTable('audit_events', {
  id: text('id').primaryKey(),
  actorId: text('actor_id').notNull(),
  action: text('action').notNull(),
  targetId: text('target_id').notNull(),
  metadataJson: text('metadata_json'),
  createdAt: text('created_at').notNull(),
});
