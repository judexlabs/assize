CREATE TABLE `ablation_summaries` (
	`id` text PRIMARY KEY NOT NULL,
	`report_id` text NOT NULL,
	`arm_id` text NOT NULL,
	`baseline_arm_id` text NOT NULL,
	`verdict` text NOT NULL,
	`pass_at_1_delta` real NOT NULL,
	`arm_pass_pow_k` real NOT NULL,
	`inconclusive_rate` real NOT NULL,
	`negative_roi_arm` integer NOT NULL,
	`metrics_json` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `audit_events` (
	`id` text PRIMARY KEY NOT NULL,
	`actor_id` text NOT NULL,
	`action` text NOT NULL,
	`target_id` text NOT NULL,
	`metadata_json` text,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `daily_budgets` (
	`day` text PRIMARY KEY NOT NULL,
	`sandbox_minutes` real DEFAULT 0 NOT NULL,
	`ai_budget_usd` real DEFAULT 0 NOT NULL,
	`run_count` integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE `human_calibrations` (
	`id` text PRIMARY KEY NOT NULL,
	`report_id` text NOT NULL,
	`trial_id` text NOT NULL,
	`reviewer_id` text NOT NULL,
	`ai_outcome` text NOT NULL,
	`human_outcome` text NOT NULL,
	`note` text,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `public_index_entries` (
	`report_id` text PRIMARY KEY NOT NULL,
	`suite_name` text NOT NULL,
	`sut_type` text NOT NULL,
	`verification_tier` text NOT NULL,
	`headline_verdict` text NOT NULL,
	`admitted_by` text NOT NULL,
	`admitted_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `reports` (
	`id` text PRIMARY KEY NOT NULL,
	`bundle_id` text NOT NULL,
	`run_id` text NOT NULL,
	`owner_id` text NOT NULL,
	`parent_report_id` text,
	`suite_name` text NOT NULL,
	`mode` text NOT NULL,
	`verification_tier` text NOT NULL,
	`visibility` text NOT NULL,
	`manifest_sha256` text NOT NULL,
	`task_count` integer NOT NULL,
	`trials_per_task` integer NOT NULL,
	`summary_json` text NOT NULL,
	`attestation_json` text,
	`indexed` integer DEFAULT false NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `runs` (
	`id` text PRIMARY KEY NOT NULL,
	`suite_id` text NOT NULL,
	`owner_id` text NOT NULL,
	`bundle_id` text NOT NULL,
	`mode` text NOT NULL,
	`verification_tier` text NOT NULL,
	`execution_tier` text NOT NULL,
	`status` text NOT NULL,
	`halt_reason` text,
	`trials_per_task` integer NOT NULL,
	`has_custom_endpoint` integer NOT NULL,
	`billing_mode` text NOT NULL,
	`total_input_tokens` integer DEFAULT 0 NOT NULL,
	`total_output_tokens` integer DEFAULT 0 NOT NULL,
	`total_cost_usd` real DEFAULT 0 NOT NULL,
	`total_sandbox_seconds` real DEFAULT 0 NOT NULL,
	`manifest_sha256` text,
	`expires_at` text,
	`created_at` text NOT NULL,
	`completed_at` text
);
--> statement-breakpoint
CREATE TABLE `suites` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_id` text NOT NULL,
	`name` text NOT NULL,
	`suite_hash` text NOT NULL,
	`task_hash` text NOT NULL,
	`rubric_hash` text NOT NULL,
	`resolved_tier` text NOT NULL,
	`source_type` text NOT NULL,
	`source_ref` text,
	`r2_prefix` text NOT NULL,
	`task_count` integer NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `trials` (
	`id` text PRIMARY KEY NOT NULL,
	`run_id` text NOT NULL,
	`task_id` text NOT NULL,
	`driver_id` text NOT NULL,
	`arm_id` text NOT NULL,
	`repeat_index` integer NOT NULL,
	`trajectory_r2_key` text NOT NULL,
	`artifact_r2_key` text,
	`status` text NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `verdicts` (
	`id` text PRIMARY KEY NOT NULL,
	`report_id` text NOT NULL,
	`run_id` text NOT NULL,
	`trial_id` text NOT NULL,
	`task_id` text NOT NULL,
	`driver_id` text NOT NULL,
	`arm_id` text NOT NULL,
	`outcome` text NOT NULL,
	`raw_outcome` text NOT NULL,
	`failed_gate` integer NOT NULL,
	`tier1_passed` integer NOT NULL,
	`tier2_status` text NOT NULL,
	`human_override` text,
	`invoked_arm` integer NOT NULL,
	`param_hallucinations` integer DEFAULT 0 NOT NULL,
	`context_token_tax` integer DEFAULT 0 NOT NULL,
	`cost_usd` real DEFAULT 0 NOT NULL,
	`latency_ms` real DEFAULT 0 NOT NULL,
	`created_at` text NOT NULL
);
