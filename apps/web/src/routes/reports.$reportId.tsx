import { createFileRoute } from '@tanstack/react-router';
import { ReportView } from '@/components/report-view.tsx';
import { loadReportById } from '@/server/web-loaders.ts';

function ReportPage() {
  const data = Route.useLoaderData();
  if (data.status === 'not_found') {
    return (
      <div className="max-w-xl rounded-lg border border-border bg-surface p-6 text-sm text-ink-muted">
        <h1 className="text-base font-semibold text-ink">Report not found</h1>
        <p className="mt-2">
          No immutable report snapshot matches this ID. Return to the{' '}
          <a href="/catalog" className="text-ink underline underline-offset-4">
            verified catalog
          </a>
          .
        </p>
      </div>
    );
  }
  if (data.status === 'forbidden') {
    return (
      <div className="max-w-xl rounded-lg border border-border bg-surface p-6 text-sm text-ink-muted">
        <h1 className="text-base font-semibold text-ink">Private report</h1>
        <p className="mt-2">
          This snapshot is private.{' '}
          <a href="/api/auth/login" className="text-ink underline underline-offset-4">
            Sign in as the owner
          </a>{' '}
          to view it.
        </p>
      </div>
    );
  }
  return <ReportView {...data.report} />;
}

export const Route = createFileRoute('/reports/$reportId')({
  loader: ({ params }) => loadReportById({ data: { reportId: params.reportId } }),
  component: ReportPage,
});
