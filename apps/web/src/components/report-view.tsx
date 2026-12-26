import type { AblationVerdict, VerificationTier } from '@judexlabs/assize-protocol';
import { useState } from 'react';

type SutFilter = 'All' | 'Agent' | 'Skill' | 'MCP' | 'CLI' | 'Library';

interface MatrixRow {
  driverId: string;
  armId: string;
  passAt1: number;
  passPowK: number;
  ciLow: number;
  ciHigh: number;
  significanceLabel: string;
  verdict: AblationVerdict;
  negativeRoiArm?: boolean;
}

interface AttributionSummary {
  invokedPass: number;
  invokedFail: number;
  skippedPass: number;
  skippedFail: number;
  contextTokenTax: number;
  paramHallucinationRate: number;
}

interface BlindQuoteDiff {
  criterionId: string;
  baselineQuote: string;
  treatmentQuote: string;
  winner: 'baseline' | 'treatment' | 'tie';
}

interface ReportViewProps {
  reportId: string;
  suiteName: string;
  verificationTier: VerificationTier;
  manifestSha256: string;
  suiteHash: string;
  matrix: MatrixRow[];
  attribution: AttributionSummary;
  baselineCostUsd: number;
  treatmentCostUsd: number;
  deltaQuality: number;
  negativeRoiArm: boolean;
  blindQuotes: BlindQuoteDiff[];
  inconclusiveCount: number;
  cohenKappa: number | null;
}

interface RunLauncherProps {
  initialBaseUrl?: string;
}

interface CatalogEntry {
  reportId: string;
  suiteName: string;
  sutType: Exclude<SutFilter, 'All'>;
  verificationTier: VerificationTier;
  verdict: AblationVerdict;
  taskCount: number;
  trialsPerTask: number;
}

interface CatalogIndexProps {
  entries: CatalogEntry[];
}

const TIER_META: Record<VerificationTier, { label: string; toneClass: string }> = {
  CLOUD_ATTESTED: {
    label: 'CLOUD-ATTESTED',
    toneClass: 'border-pass/40 bg-pass/10 text-pass',
  },
  CLOUD_EXECUTED_CUSTOM_ENDPOINT: {
    label: 'CUSTOM ENDPOINT',
    toneClass: 'border-warn/40 bg-warn/10 text-warn',
  },
  SELF_REPORTED_LOCAL: {
    label: 'SELF-REPORTED',
    toneClass: 'border-border bg-surface-elevated text-ink',
  },
  DEV_UNVERIFIED: {
    label: 'DEV · UNVERIFIED',
    toneClass: 'border-border bg-surface text-ink-muted',
  },
};

const SUT_FILTERS: SutFilter[] = ['All', 'Agent', 'Skill', 'MCP', 'CLI', 'Library'];

function formatPct(value: number): string {
  return `${(value * 100).toFixed(1)}%`;
}

export function VerificationBadge({ tier }: { tier: VerificationTier }) {
  const meta = TIER_META[tier];
  return (
    <span
      className={`inline-flex items-center rounded border px-2 py-0.5 font-mono text-xs font-medium tracking-tight ${meta.toneClass}`}
    >
      {meta.label}
    </span>
  );
}

export function ReportView(props: ReportViewProps) {
  const badgeSnippet = `![Assize ${props.suiteName}](https://assize.judexlabs.com/api/badge/${props.reportId}.svg)`;

  return (
    <div className="space-y-8">
      <section className="rounded-lg border border-border bg-surface p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-ink">{props.suiteName}</h1>
            <p className="mt-1 font-mono text-xs text-ink-muted">Report ID: {props.reportId}</p>
          </div>
          <VerificationBadge tier={props.verificationTier} />
        </div>
        <dl className="mt-4 grid gap-3 border-t border-border pt-4 text-xs sm:grid-cols-2">
          <div>
            <dt className="text-ink-muted">Manifest SHA-256</dt>
            <dd className="mt-0.5 break-all font-mono text-ink">{props.manifestSha256}</dd>
          </div>
          <div>
            <dt className="text-ink-muted">Suite Hash</dt>
            <dd className="mt-0.5 break-all font-mono text-ink">{props.suiteHash}</dd>
          </div>
        </dl>
      </section>

      <section className="space-y-3">
        <h2 id="ablation-matrix-heading" className="text-base font-semibold text-ink">
          Driver × Arm Ablation Matrix
        </h2>
        <div
          tabIndex={0}
          role="region"
          aria-labelledby="ablation-matrix-heading"
          className="table-wrapper rounded-lg border border-border bg-canvas"
        >
          <table className="min-w-[680px] text-left text-sm">
            <thead className="bg-surface text-xs font-medium text-ink-muted">
              <tr>
                <th scope="col" className="border-b border-border px-4 py-2.5">
                  Driver
                </th>
                <th scope="col" className="border-b border-border px-4 py-2.5">
                  Arm
                </th>
                <th scope="col" className="border-b border-border px-4 py-2.5">
                  Pass@1
                </th>
                <th scope="col" className="border-b border-border px-4 py-2.5">
                  Pass^k
                </th>
                <th scope="col" className="border-b border-border px-4 py-2.5">
                  95% CI
                </th>
                <th scope="col" className="border-b border-border px-4 py-2.5">
                  Significance
                </th>
                <th scope="col" className="border-b border-border px-4 py-2.5">
                  Verdict
                </th>
              </tr>
            </thead>
            <tbody className="tabular-nums">
              {props.matrix.map((row) => (
                <tr key={`${row.driverId}:${row.armId}`} className="border-b border-border">
                  <th
                    scope="row"
                    className="border-b border-border px-4 py-2.5 font-mono text-xs font-medium text-ink"
                  >
                    {row.driverId}
                  </th>
                  <td className="border-b border-border px-4 py-2.5 font-mono text-xs text-ink">
                    {row.armId}
                  </td>
                  <td className="border-b border-border px-4 py-2.5 text-ink">
                    {formatPct(row.passAt1)}
                  </td>
                  <td className="border-b border-border px-4 py-2.5 text-ink">
                    {formatPct(row.passPowK)}
                  </td>
                  <td className="border-b border-border px-4 py-2.5 font-mono text-xs text-ink-muted">
                    [{formatPct(row.ciLow)}, {formatPct(row.ciHigh)}]
                  </td>
                  <td className="border-b border-border px-4 py-2.5 text-xs text-ink-muted">
                    {row.significanceLabel}
                  </td>
                  <td className="border-b border-border px-4 py-2.5 font-mono text-xs text-ink">
                    <span>{row.verdict}</span>
                    {row.negativeRoiArm ? (
                      <span className="ml-2 rounded border border-danger/40 bg-danger/10 px-1.5 py-0.5 text-danger">
                        NEGATIVE_ROI_ARM
                      </span>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="grid gap-4 md:grid-cols-2">
        <div className="rounded-lg border border-border bg-surface p-5">
          <h2 className="text-base font-semibold text-ink">Tool Attribution (4-Quadrant)</h2>
          <dl className="mt-3 grid grid-cols-2 gap-3 text-sm tabular-nums">
            <div className="rounded border border-border bg-canvas p-3">
              <dt className="text-xs text-ink-muted">Invoked + Pass</dt>
              <dd className="mt-1 font-mono text-lg text-ink">{props.attribution.invokedPass}</dd>
            </div>
            <div className="rounded border border-border bg-canvas p-3">
              <dt className="text-xs text-ink-muted">Invoked + Fail</dt>
              <dd className="mt-1 font-mono text-lg text-ink">{props.attribution.invokedFail}</dd>
            </div>
            <div className="rounded border border-border bg-canvas p-3">
              <dt className="text-xs text-ink-muted">Skipped + Pass</dt>
              <dd className="mt-1 font-mono text-lg text-ink">{props.attribution.skippedPass}</dd>
            </div>
            <div className="rounded border border-border bg-canvas p-3">
              <dt className="text-xs text-ink-muted">Skipped + Fail</dt>
              <dd className="mt-1 font-mono text-lg text-ink">{props.attribution.skippedFail}</dd>
            </div>
          </dl>
          <div className="mt-3 flex flex-wrap justify-between gap-2 border-t border-border pt-3 text-xs text-ink-muted tabular-nums">
            <span>
              contextTokenTax:{' '}
              <strong className="text-ink">{props.attribution.contextTokenTax}</strong>
            </span>
            <span>
              paramHallucinationRate:{' '}
              <strong className="text-ink">
                {formatPct(props.attribution.paramHallucinationRate)}
              </strong>
            </span>
          </div>
        </div>

        <div className="rounded-lg border border-border bg-surface p-5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-base font-semibold text-ink">Cost &amp; ROI Summary</h2>
            {props.negativeRoiArm ? (
              <span className="rounded border border-danger/40 bg-danger/10 px-2 py-0.5 font-mono text-xs text-danger">
                NEGATIVE_ROI_ARM
              </span>
            ) : null}
          </div>
          <dl className="mt-3 space-y-2 text-sm tabular-nums">
            <div className="flex justify-between">
              <dt className="text-ink-muted">Baseline cost</dt>
              <dd className="font-mono text-ink">${props.baselineCostUsd.toFixed(4)}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-ink-muted">Treatment cost</dt>
              <dd className="font-mono text-ink">${props.treatmentCostUsd.toFixed(4)}</dd>
            </div>
            <div className="flex justify-between border-t border-border pt-2">
              <dt className="text-ink-muted">Delta quality</dt>
              <dd className="font-mono text-ink">{formatPct(props.deltaQuality)}</dd>
            </div>
          </dl>
        </div>
      </section>

      <section className="rounded-lg border border-border bg-surface p-5">
        <h2 className="text-base font-semibold text-ink">Blind Pairwise A/B Quote Diff</h2>
        {props.blindQuotes.length === 0 ? (
          <p className="mt-2 text-sm text-ink-muted">
            No pairwise quote comparisons attached to this snapshot.
          </p>
        ) : (
          <div className="mt-3 space-y-3">
            {props.blindQuotes.map((diff) => (
              <div key={diff.criterionId} className="rounded border border-border bg-canvas p-3">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-mono text-ink">{diff.criterionId}</span>
                  <span className="font-mono text-ink-muted">winner: {diff.winner}</span>
                </div>
                <div className="mt-2 grid gap-3 text-xs sm:grid-cols-2">
                  <blockquote className="border-l-2 border-border pl-3 text-ink-muted">
                    {diff.baselineQuote}
                  </blockquote>
                  <blockquote className="border-l-2 border-ink pl-3 text-ink">
                    {diff.treatmentQuote}
                  </blockquote>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="grid gap-4 md:grid-cols-2">
        <div className="rounded-lg border border-border bg-surface p-5">
          <h2 className="text-base font-semibold text-ink">Tier 3 Human Calibration</h2>
          <dl className="mt-3 space-y-2 text-sm tabular-nums">
            <div className="flex justify-between">
              <dt className="text-ink-muted">INCONCLUSIVE escalations</dt>
              <dd className="font-mono text-ink">{props.inconclusiveCount}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-ink-muted">Cohen&apos;s κ agreement</dt>
              <dd className="font-mono text-ink">
                {props.cohenKappa === null ? 'Pending calibration' : props.cohenKappa.toFixed(3)}
              </dd>
            </div>
          </dl>
        </div>

        <div className="rounded-lg border border-border bg-surface p-5">
          <h2 className="text-base font-semibold text-ink">README SVG Badge</h2>
          <p className="mt-1 text-xs text-ink-muted">
            Verification tier is locked to the immutable snapshot.
          </p>
          <pre className="mt-3 overflow-x-auto rounded border border-border bg-canvas p-3 font-mono text-xs text-ink">
            {badgeSnippet}
          </pre>
        </div>
      </section>
    </div>
  );
}

export function RunLauncherView(props: RunLauncherProps) {
  const [billingMode, setBillingMode] = useState<'byok' | 'credits'>('byok');
  const [customBaseUrl, setCustomBaseUrl] = useState(props.initialBaseUrl ?? '');
  const hasCustomEndpoint = customBaseUrl.trim().length > 0;

  return (
    <div className="max-w-2xl space-y-6">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-ink">Launch Cloud Eval Run</h1>
        <p className="mt-1 text-sm text-ink-muted">
          Configure billing and mandatory hard budgets before submitting a suite to Workflows and
          Sandbox 1.0.
        </p>
      </div>

      <form className="space-y-5 rounded-lg border border-border bg-surface p-5">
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

        <button
          type="submit"
          className="rounded-md bg-ink px-4 py-2 text-sm font-medium text-canvas hover:opacity-90"
        >
          Validate &amp; Submit Run
        </button>
      </form>
    </div>
  );
}

export function CatalogIndexView(props: CatalogIndexProps) {
  const [filter, setFilter] = useState<SutFilter>('All');
  const visible =
    filter === 'All' ? props.entries : props.entries.filter((entry) => entry.sutType === filter);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-ink">Verified Ablation Index</h1>
          <p className="mt-1 text-sm text-ink-muted">
            Curated public snapshots admitted only when CLOUD_ATTESTED, verified mode, n ≥ 10 tasks,
            and k ≥ 3 consecutive trials.
          </p>
        </div>
        <div role="group" aria-label="Filter by SUT type" className="flex flex-wrap gap-1.5">
          {SUT_FILTERS.map((item) => (
            <button
              key={item}
              type="button"
              aria-pressed={filter === item}
              onClick={() => setFilter(item)}
              className={`rounded border px-2.5 py-1 text-xs font-medium ${
                filter === item
                  ? 'border-ink bg-ink text-canvas'
                  : 'border-border bg-surface text-ink-muted hover:text-ink'
              }`}
            >
              {item}
            </button>
          ))}
        </div>
      </div>

      {visible.length === 0 ? (
        <div className="rounded-lg border border-border bg-surface p-6 text-sm text-ink-muted">
          No admitted CLOUD-ATTESTED reports match the <strong>{filter}</strong> filter yet. Run a
          verified suite and submit it for curation to populate this catalog.
        </div>
      ) : (
        <ul className="grid gap-3">
          {visible.map((entry) => (
            <li
              key={entry.reportId}
              className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-surface p-4"
            >
              <div>
                <a
                  href={`/reports/${entry.reportId}`}
                  className="font-mono text-sm font-medium text-ink underline-offset-4 hover:underline"
                >
                  {entry.suiteName}
                </a>
                <p className="mt-1 text-xs text-ink-muted tabular-nums">
                  {entry.sutType} · {entry.taskCount} tasks · k={entry.trialsPerTask}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <span className="font-mono text-xs text-ink">{entry.verdict}</span>
                <VerificationBadge tier={entry.verificationTier} />
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
