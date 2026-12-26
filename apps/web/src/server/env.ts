import type {
  D1Database,
  DurableObjectNamespace,
  Fetcher,
  R2Bucket,
  Workflow,
} from '@cloudflare/workers-types';

export interface AssizeEnv {
  DB: D1Database;
  ASSIZE_BUNDLES_BUCKET: R2Bucket;
  EVAL_WORKFLOW: Workflow;
  EPHEMERAL_KEY_VAULT: DurableObjectNamespace;
  SANDBOX: DurableObjectNamespace;
  BILLING_SERVICE?: Fetcher;
  OIDC_ISSUER_URL?: string;
  OIDC_CLIENT_ID?: string;
  OIDC_CLIENT_SECRET?: string;
  BILLING_API_URL?: string;
  BILLING_SERVICE_TOKEN?: string;
  SESSION_SECRET?: string;
  APP_URL?: string;
  OPENAI_API_KEY?: string;
  ANTHROPIC_API_KEY?: string;
  GOOGLE_API_KEY?: string;
  BYOK_KEK?: string;
  ATTESTATION_PRIVATE_KEY?: string;
  ATTESTATION_PUBLIC_KEY?: string;
  ATTESTATION_KEY_ID?: string;
  INDEX_CURATOR_TOKEN?: string;
  TURNSTILE_SECRET_KEY?: string;
  ENABLE_CLOUD_RUNS?: string;
  ENABLE_SANDBOX_RUNS?: string;
  MAX_DAILY_SANDBOX_MINUTES?: string;
  MAX_DAILY_AI_BUDGET_USD?: string;
  ENABLE_SIGNUPS?: string;
  MAINTENANCE_READ_ONLY?: string;
}
