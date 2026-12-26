import type { LlmProvider } from '@judexlabs/assize-protocol';
import { useState } from 'react';

interface RunLauncherProps {
  initialBaseUrl?: string;
}

const PROVIDERS: Array<{ id: LlmProvider; label: string; defaultModel: string }> = [
  { id: 'openai', label: 'OpenAI', defaultModel: 'gpt-4.1-mini' },
  { id: 'anthropic', label: 'Anthropic', defaultModel: 'claude-sonnet-4-6' },
  { id: 'google', label: 'Google', defaultModel: 'gemini-2.5-flash' },
];

function buildQuickSuiteYaml(provider: LlmProvider, model: string): string {
  return [
    'schemaVersion: "1.0"',
    'name: quick-writing-smoke',
    'mode: dev',
    'executionTier: worker',
    'trials: 1',
    'drivers:',
    '  - id: primary',
    '    type: builtin-loop',
    `    provider: ${provider}`,
    `    model: ${model}`,
    'arms:',
    '  - id: baseline',
    '    type: baseline',
    '  - id: concise-skill',
    '    type: skill',
    '    skillPath: skill/SKILL.md',
    'budgets:',
    '  maxBudgetUsd: 0.5',
    '  maxTotalTokens: 50000',
    '  maxSandboxMinutes: 5',
    '  maxTurnsPerTrial: 4',
  ].join('\n');
}

const DEFAULT_TASK_MD = `---
id: smoke-01
category: writing
assertions:
  - id: no-slop
    type: anti_slop
    gate: required
    phrases:
      - "delve into"
      - "game-changer"
    maxHits: 0
  - id: word-limit
    type: word_count
    gate: required
    min: 10
    max: 160
---

## Prompt
Explain in 2-3 direct sentences why deterministic hard gates run before LLM judging.
`;

const DEFAULT_SKILL_MD = `# Concise Engineering Prose
Answer in short active sentences with concrete technical reasons and zero filler phrases.
`;

export function RunLauncherView(props: RunLauncherProps) {
  const [billingMode, setBillingMode] = useState<'byok' | 'credits'>('byok');
  const [suiteMode, setSuiteMode] = useState<'preset' | 'custom'>('preset');
  const [provider, setProvider] = useState<LlmProvider>('openai');
  const [model, setModel] = useState('gpt-4.1-mini');
  const [byokApiKey, setByokApiKey] = useState('');
  const [customBaseUrl, setCustomBaseUrl] = useState(props.initialBaseUrl ?? '');
  const [customYaml, setCustomYaml] = useState(buildQuickSuiteYaml('openai', 'gpt-4.1-mini'));
  const [customTask, setCustomTask] = useState(DEFAULT_TASK_MD);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [runInfo, setRunInfo] = useState<{
    runId: string;
    status: string;
    reportId: string | null;
    verificationTier: string;
  } | null>(null);

  const hasCustomEndpoint = customBaseUrl.trim().length > 0;

  async function pollRunStatus(runId: string, initialTier: string) {
    for (let attempt = 0; attempt < 30; attempt += 1) {
      await new Promise((resolve) => {
        setTimeout(resolve, 2000);
      });
      const res = await fetch(`/api/runs/${encodeURIComponent(runId)}`);
      if (!res.ok) break;
      const data = (await res.json()) as {
        runStatus?: string;
        reportId?: string | null;
        haltReason?: string | null;
        verificationTier?: string;
      };
      setRunInfo({
        runId,
        status: data.runStatus ?? 'RUNNING',
        reportId: data.reportId ?? null,
        verificationTier: data.verificationTier ?? initialTier,
      });
      if (
        data.runStatus === 'COMPLETED' ||
        data.runStatus === 'BUDGET_HALTED' ||
        data.runStatus === 'FAILED'
      ) {
        if (data.runStatus === 'FAILED' && data.haltReason) {
          setError(`Run failed: ${data.haltReason}`);
        }
        return;
      }
    }
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const yaml =
        suiteMode === 'preset'
          ? buildQuickSuiteYaml(provider, model.trim() || 'gpt-4.1-mini')
          : customYaml;
      const suiteFiles: Record<string, string> = {
        'assize.yaml': yaml,
        'tasks/01.md': suiteMode === 'preset' ? DEFAULT_TASK_MD : customTask,
        'skill/SKILL.md': DEFAULT_SKILL_MD,
      };
      const res = await fetch('/api/runs', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          suiteFiles,
          billingMode,
          byokApiKey: billingMode === 'byok' ? byokApiKey.trim() : undefined,
          baseURL: hasCustomEndpoint ? customBaseUrl.trim() : undefined,
        }),
      });
      const body = (await res.json()) as {
        error?: string;
        runId?: string;
        status?: string;
        verificationTier?: string;
      };
      if (!res.ok || !body.runId) {
        setError(body.error ?? `Submission failed (${res.status}).`);
        return;
      }
      const tier = body.verificationTier ?? 'DEV_UNVERIFIED';
      setRunInfo({
        runId: body.runId,
        status: body.status ?? 'QUEUED',
        reportId: null,
        verificationTier: tier,
      });
      await pollRunStatus(body.runId, tier);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Network error.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="max-w-2xl space-y-6">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-ink">Launch Cloud Eval Run</h1>
        <p className="mt-1 text-sm text-ink-muted">
          Configure billing, provider credentials, and hard budgets before dispatching a suite to
          Cloudflare Workflows.
        </p>
      </div>

      <form
        onSubmit={(event) => {
          void handleSubmit(event);
        }}
        className="space-y-5 rounded-lg border border-border bg-surface p-5"
      >
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium text-ink">Suite Source</legend>
          <div
            role="group"
            aria-label="Suite source"
            className="inline-flex rounded-md border border-border bg-canvas p-1"
          >
            <button
              type="button"
              aria-pressed={suiteMode === 'preset'}
              onClick={() => setSuiteMode('preset')}
              className={`rounded px-3 py-1.5 text-xs font-medium ${
                suiteMode === 'preset' ? 'bg-ink text-canvas' : 'text-ink-muted hover:text-ink'
              }`}
            >
              Quick Writing Smoke (1 task)
            </button>
            <button
              type="button"
              aria-pressed={suiteMode === 'custom'}
              onClick={() => setSuiteMode('custom')}
              className={`rounded px-3 py-1.5 text-xs font-medium ${
                suiteMode === 'custom' ? 'bg-ink text-canvas' : 'text-ink-muted hover:text-ink'
              }`}
            >
              Custom YAML / Task
            </button>
          </div>
        </fieldset>

        {suiteMode === 'preset' ? (
          <div className="space-y-3">
            <fieldset className="space-y-2">
              <legend className="text-xs font-medium text-ink">Provider</legend>
              <div role="group" aria-label="LLM provider" className="inline-flex flex-wrap gap-1.5">
                {PROVIDERS.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    aria-pressed={provider === item.id}
                    onClick={() => {
                      setProvider(item.id);
                      setModel(item.defaultModel);
                    }}
                    className={`rounded border px-3 py-1 text-xs font-medium ${
                      provider === item.id
                        ? 'border-ink bg-ink text-canvas'
                        : 'border-border bg-canvas text-ink-muted hover:text-ink'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </fieldset>
            <label className="block space-y-1 text-xs font-medium text-ink">
              <span>Model</span>
              <input
                type="text"
                name="model"
                value={model}
                onChange={(event) => setModel(event.currentTarget.value)}
                required
                className="w-full rounded border border-border bg-canvas px-3 py-2 font-mono text-sm text-ink"
              />
            </label>
          </div>
        ) : (
          <div className="space-y-3">
            <label className="block space-y-1 text-xs font-medium text-ink">
              <span>assize.yaml</span>
              <textarea
                name="customYaml"
                rows={8}
                value={customYaml}
                onChange={(event) => setCustomYaml(event.currentTarget.value)}
                className="w-full rounded border border-border bg-canvas p-3 font-mono text-xs text-ink"
              />
            </label>
            <label className="block space-y-1 text-xs font-medium text-ink">
              <span>tasks/01.md</span>
              <textarea
                name="customTask"
                rows={6}
                value={customTask}
                onChange={(event) => setCustomTask(event.currentTarget.value)}
                className="w-full rounded border border-border bg-canvas p-3 font-mono text-xs text-ink"
              />
            </label>
          </div>
        )}

        <fieldset className="space-y-2">
          <legend className="text-sm font-medium text-ink">Billing Track</legend>
          <div
            role="group"
            aria-label="Billing mode"
            className="inline-flex rounded-md border border-border bg-canvas p-1"
          >
            <button
              type="button"
              aria-pressed={billingMode === 'byok'}
              onClick={() => setBillingMode('byok')}
              className={`rounded px-3 py-1.5 text-xs font-medium ${
                billingMode === 'byok' ? 'bg-ink text-canvas' : 'text-ink-muted hover:text-ink'
              }`}
            >
              BYOK (Zero Markup)
            </button>
            <button
              type="button"
              aria-pressed={billingMode === 'credits'}
              onClick={() => setBillingMode('credits')}
              className={`rounded px-3 py-1.5 text-xs font-medium ${
                billingMode === 'credits' ? 'bg-ink text-canvas' : 'text-ink-muted hover:text-ink'
              }`}
            >
              Managed Credits
            </button>
          </div>
          <p className="text-xs text-ink-muted">
            {billingMode === 'byok'
              ? 'Provider keys stay encrypted in an ephemeral Durable Object vault and are wiped on completion.'
              : 'Managed runs deduct integer credits (1 credit = $0.001 USD) with idempotent per-trial settlement.'}
          </p>
        </fieldset>

        {billingMode === 'byok' ? (
          <label className="block space-y-1 text-xs font-medium text-ink">
            <span>Provider API Key</span>
            <input
              type="password"
              name="byokApiKey"
              value={byokApiKey}
              onChange={(event) => setByokApiKey(event.currentTarget.value)}
              placeholder="sk-..."
              autoComplete="off"
              className="w-full rounded border border-border bg-canvas px-3 py-2 font-mono text-sm text-ink"
            />
          </label>
        ) : null}

        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block space-y-1 text-xs font-medium text-ink">
            <span>maxBudgetUsd</span>
            <input
              type="number"
              name="maxBudgetUsd"
              defaultValue={2}
              min={0.05}
              step={0.05}
              required
              className="w-full rounded border border-border bg-canvas px-3 py-2 font-mono text-sm text-ink"
            />
          </label>
          <label className="block space-y-1 text-xs font-medium text-ink">
            <span>maxTotalTokens</span>
            <input
              type="number"
              name="maxTotalTokens"
              defaultValue={500000}
              min={1000}
              step={1000}
              required
              className="w-full rounded border border-border bg-canvas px-3 py-2 font-mono text-sm text-ink"
            />
          </label>
          <label className="block space-y-1 text-xs font-medium text-ink">
            <span>maxSandboxMinutes</span>
            <input
              type="number"
              name="maxSandboxMinutes"
              defaultValue={15}
              min={1}
              step={1}
              required
              className="w-full rounded border border-border bg-canvas px-3 py-2 font-mono text-sm text-ink"
            />
          </label>
          <label className="block space-y-1 text-xs font-medium text-ink">
            <span>maxTurnsPerTrial</span>
            <input
              type="number"
              name="maxTurnsPerTrial"
              defaultValue={20}
              min={1}
              step={1}
              required
              className="w-full rounded border border-border bg-canvas px-3 py-2 font-mono text-sm text-ink"
            />
          </label>
        </div>

        <label className="block space-y-1 text-xs font-medium text-ink">
          <span>Custom baseURL (optional)</span>
          <input
            type="url"
            name="baseURL"
            value={customBaseUrl}
            onChange={(event) => setCustomBaseUrl(event.currentTarget.value)}
            placeholder="https://api.openai.com/v1"
            className="w-full rounded border border-border bg-canvas px-3 py-2 font-mono text-sm text-ink"
          />
        </label>

        {hasCustomEndpoint ? (
          <div
            role="alert"
            className="rounded border border-warn/40 bg-warn/10 p-3 text-xs text-warn"
          >
            Custom endpoint detected: runs using an unverified baseURL are automatically downgraded
            to <strong className="font-mono">CLOUD_EXECUTED_CUSTOM_ENDPOINT</strong> and are
            ineligible for admission to the curated <code>/catalog</code> index.
          </div>
        ) : null}

        {error ? (
          <div
            role="alert"
            className="rounded border border-danger/40 bg-danger/10 p-3 text-xs text-danger"
          >
            {error}
          </div>
        ) : null}

        {runInfo ? (
          <div className="rounded border border-border bg-canvas p-3 text-xs">
            <p className="font-mono text-ink">
              Run {runInfo.runId} · {runInfo.status} · {runInfo.verificationTier}
            </p>
            {runInfo.reportId ? (
              <a
                href={`/reports/${runInfo.reportId}`}
                className="mt-2 inline-block font-medium text-ink underline underline-offset-4"
              >
                Open immutable report {runInfo.reportId} →
              </a>
            ) : null}
          </div>
        ) : null}

        <button
          type="submit"
          disabled={submitting}
          className="rounded-md bg-ink px-4 py-2 text-sm font-medium text-canvas hover:opacity-90 disabled:opacity-50"
        >
          {submitting ? 'Running…' : 'Validate & Submit Run'}
        </button>
      </form>
    </div>
  );
}
