import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vite-plus/test';
import {
  CatalogIndexView,
  ReportView,
  RunLauncherView,
  VerificationBadge,
} from './report-view.tsx';

describe('Assize web UI components', () => {
  it('renders exact labels for all four verification tiers', () => {
    expect(renderToStaticMarkup(<VerificationBadge tier="CLOUD_ATTESTED" />)).toContain(
      'CLOUD-ATTESTED',
    );
    expect(
      renderToStaticMarkup(<VerificationBadge tier="CLOUD_EXECUTED_CUSTOM_ENDPOINT" />),
    ).toContain('CUSTOM ENDPOINT');
    expect(renderToStaticMarkup(<VerificationBadge tier="SELF_REPORTED_LOCAL" />)).toContain(
      'SELF-REPORTED',
    );
    expect(renderToStaticMarkup(<VerificationBadge tier="DEV_UNVERIFIED" />)).toContain(
      'DEV · UNVERIFIED',
    );
  });

  it('renders NEGATIVE_ROI_ARM, Cohen kappa, custom endpoint warning, and zero native select tags', () => {
    const reportHtml = renderToStaticMarkup(
      <ReportView
        reportId="rpt_demo"
        suiteName="writing-anti-slop-skill"
        verificationTier="CLOUD_ATTESTED"
        manifestSha256={'a'.repeat(64)}
        suiteHash={'b'.repeat(64)}
        matrix={[
          {
            driverId: 'gpt-4.1-mini',
            armId: 'anti-slop-skill',
            passAt1: 0.75,
            passPowK: 0.5,
            ciLow: 0.3,
            ciHigh: 0.9,
            significanceLabel: 'Bootstrap 95% CI',
            verdict: 'INCONCLUSIVE',
            negativeRoiArm: true,
          },
        ]}
        attribution={{
          invokedPass: 9,
          invokedFail: 3,
          skippedPass: 1,
          skippedFail: 2,
          contextTokenTax: 320,
          paramHallucinationRate: 0.05,
        }}
        baselineCostUsd={0.04}
        treatmentCostUsd={0.09}
        deltaQuality={0}
        negativeRoiArm
        blindQuotes={[
          {
            criterionId: 'grounded-citations',
            baselineQuote: 'Many teams benefit greatly.',
            treatmentQuote: 'Source [src-01] shows 0 regressions.',
            winner: 'treatment',
          },
        ]}
        inconclusiveCount={2}
        cohenKappa={0.812}
      />,
    );

    const launcherHtml = renderToStaticMarkup(
      <RunLauncherView initialBaseUrl="https://proxy.example.com/v1" />,
    );
    const catalogHtml = renderToStaticMarkup(
      <CatalogIndexView
        entries={[
          {
            reportId: 'rpt_demo',
            suiteName: 'writing-anti-slop-skill',
            sutType: 'Skill',
            verificationTier: 'CLOUD_ATTESTED',
            verdict: 'SIGNIFICANT_WIN',
            taskCount: 12,
            trialsPerTask: 3,
          },
        ]}
      />,
    );

    expect(reportHtml).toContain('NEGATIVE_ROI_ARM');
    expect(reportHtml).toContain('Cohen&#x27;s κ');
    expect(reportHtml).toContain('0.812');
    expect(reportHtml).toContain('contextTokenTax');
    expect(reportHtml).toContain('paramHallucinationRate');
    expect(launcherHtml).toContain('CLOUD_EXECUTED_CUSTOM_ENDPOINT');
    expect(launcherHtml).toContain('Quick Writing Smoke');
    expect(launcherHtml).toContain('Provider API Key');
    expect(catalogHtml).toContain('CLOUD-ATTESTED');
    expect(reportHtml).not.toContain('<select');
    expect(launcherHtml).not.toContain('<select');
    expect(catalogHtml).not.toContain('<select');
  });
});
