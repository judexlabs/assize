import { createFileRoute } from '@tanstack/react-router';

function OverviewPage() {
  return (
    <div className="space-y-10">
      <section className="max-w-3xl space-y-4">
        <h1 className="text-3xl font-semibold tracking-tight text-ink sm:text-4xl">
          Measure what your Agent, Skill, MCP, CLI, or SDK actually adds.
        </h1>
        <p className="text-base text-ink-muted">
          Assize runs controlled <code>(Driver × SUT)</code> ablations against pinned Repo-as-Code
          suites, producing immutable SHA-256 trace bundles, statistical confidence intervals, and
          explicit cost-versus-quality verdicts.
        </p>
        <div className="flex flex-wrap gap-3 pt-2">
          <a
            href="/catalog"
            className="rounded-md bg-ink px-4 py-2 text-sm font-medium text-canvas hover:opacity-90"
          >
            Browse Verified Catalog
          </a>
          <a
            href="/runs/new"
            className="rounded-md border border-border bg-surface px-4 py-2 text-sm font-medium text-ink hover:bg-surface-elevated"
          >
            Launch Cloud Run
          </a>
        </div>
      </section>

      <section className="grid gap-4 md:grid-cols-3">
        <article className="rounded-lg border border-border bg-surface p-5">
          <h2 className="font-mono text-xs font-semibold uppercase tracking-wide text-ink-muted">
            Tier 1 · Deterministic
          </h2>
          <p className="mt-2 text-sm text-ink">
            Hard gates veto failures first: JSON schemas, command verifiers, pinned citation SHA-256
            digests, and read-only path anti-cheat checks.
          </p>
        </article>
        <article className="rounded-lg border border-border bg-surface p-5">
          <h2 className="font-mono text-xs font-semibold uppercase tracking-wide text-ink-muted">
            Tier 2 · Anti-Sycophancy
          </h2>
          <p className="mt-2 text-sm text-ink">
            No bare 1–10 scores. Evaluates verbatim-quoted binary rubrics and position-swapped blind
            pairwise A/B comparisons with cross-family judges.
          </p>
        </article>
        <article className="rounded-lg border border-border bg-surface p-5">
          <h2 className="font-mono text-xs font-semibold uppercase tracking-wide text-ink-muted">
            Tier 3 · Human Calibration
          </h2>
          <p className="mt-2 text-sm text-ink">
            Position-flipped ties and contested verdicts escalate as <code>INCONCLUSIVE</code> in
            the denominator, tracking judge-to-human <code>Cohen&apos;s κ</code>.
          </p>
        </article>
      </section>

      <section className="rounded-lg border border-border bg-surface p-5">
        <h2 className="text-base font-semibold text-ink">Five Evaluated SUT Types</h2>
        <p className="mt-2 text-sm text-ink-muted">
          Repo-as-Code suites support <strong>Agent</strong> (writing, research, business, coding),{' '}
          <strong>Skill</strong>, <strong>MCP</strong>, <strong>CLI</strong>, and{' '}
          <strong>Library &amp; SDK</strong> ablations—auto-routed to Workers (Tier A) or isolated
          Sandbox 1.0 containers (Tier B).
        </p>
      </section>
    </div>
  );
}

export const Route = createFileRoute('/')({
  component: OverviewPage,
});
