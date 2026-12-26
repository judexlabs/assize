import { createFileRoute } from '@tanstack/react-router';
import { ReportView } from '@/components/report-view.tsx';

function ReportPage() {
  const { reportId } = Route.useParams();
  return (
    <ReportView
      reportId={reportId}
      suiteName="Snapshot pending load"
      verificationTier="DEV_UNVERIFIED"
      manifestSha256="0000000000000000000000000000000000000000000000000000000000000000"
      suiteHash="0000000000000000000000000000000000000000000000000000000000000000"
      matrix={[]}
      attribution={{
        invokedPass: 0,
        invokedFail: 0,
        skippedPass: 0,
        skippedFail: 0,
        contextTokenTax: 0,
        paramHallucinationRate: 0,
      }}
      baselineCostUsd={0}
      treatmentCostUsd={0}
      deltaQuality={0}
      negativeRoiArm={false}
      blindQuotes={[]}
      inconclusiveCount={0}
      cohenKappa={null}
    />
  );
}

export const Route = createFileRoute('/reports/$reportId')({
  component: ReportPage,
});
