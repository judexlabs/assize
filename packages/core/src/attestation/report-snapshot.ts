import {
  canonicalizeJson,
  ReportSnapshotSchema,
  SCHEMA_VERSION,
  sha256Hex,
  type ReportSnapshot,
  type RunMode,
  type VerificationTier,
} from '@judexlabs/assize-protocol';

export interface CreateReportSnapshotInput {
  bundleId: string;
  manifestSha256: string;
  parentReportId?: string;
  mode: RunMode;
  verificationTier: VerificationTier;
  visibility: 'private' | 'public';
  createdAt: string;
  summary: ReportSnapshot['summary'];
}

export async function createReportSnapshot(
  input: CreateReportSnapshotInput,
): Promise<ReportSnapshot> {
  const hash = await sha256Hex(
    canonicalizeJson({
      bundleId: input.bundleId,
      manifestSha256: input.manifestSha256,
      parentReportId: input.parentReportId ?? null,
      createdAt: input.createdAt,
      summary: input.summary,
    }),
  );
  return ReportSnapshotSchema.parse({
    schemaVersion: SCHEMA_VERSION,
    reportId: `rpt_${hash.slice(0, 16)}`,
    bundleId: input.bundleId,
    manifestSha256: input.manifestSha256,
    parentReportId: input.parentReportId,
    mode: input.mode,
    verificationTier: input.verificationTier,
    visibility: input.visibility,
    createdAt: input.createdAt,
    summary: input.summary,
  });
}
