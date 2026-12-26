import type { AttestationPayload } from '@judexlabs/assize-protocol';
import { describe, expect, it } from 'vite-plus/test';
import {
  buildWellKnownKeysDocument,
  generateEd25519KeyPair,
  resolveVerificationTier,
  signAttestation,
  verifyAttestation,
} from './ed25519.ts';
import { createReportSnapshot } from './report-snapshot.ts';

describe('Ed25519 attestation and report snapshots', () => {
  it('signs and verifies canonical attestation payloads and rejects tampering', async () => {
    const { publicKeySpkiBase64, privateKeyPkcs8Base64 } = await generateEd25519KeyPair();
    const payload: AttestationPayload = {
      schemaVersion: '1.0',
      bundleId: 'bnd_1',
      suiteHash: 'a'.repeat(64),
      manifestSha256: 'b'.repeat(64),
      mode: 'verified',
      verificationTier: 'CLOUD_ATTESTED',
      providerProvenance: [
        { role: 'driver', id: 'd1', provider: 'openai', model: 'gpt-4.1', endpointVerified: true },
      ],
      verdictHash: 'c'.repeat(64),
      executedAt: '2026-12-26T10:00:00.000Z',
      keyId: 'k1',
    };

    const envelope = await signAttestation(payload, privateKeyPkcs8Base64);
    expect(await verifyAttestation(envelope, publicKeySpkiBase64)).toBe(true);

    const tampered = {
      ...envelope,
      payload: { ...envelope.payload, mode: 'dev' as const },
    };
    expect(await verifyAttestation(tampered, publicKeySpkiBase64)).toBe(false);

    const jwks = buildWellKnownKeysDocument([
      { keyId: 'k1', publicKeySpkiBase64, status: 'active' },
    ]);
    expect(jwks.keys[0]?.algorithm).toBe('Ed25519');
  });

  it('downgrades custom baseURL runs away from CLOUD_ATTESTED', () => {
    expect(
      resolveVerificationTier({
        mode: 'dev',
        executionTier: 'worker',
        hasCustomEndpoint: false,
      }),
    ).toBe('DEV_UNVERIFIED');
    expect(
      resolveVerificationTier({
        mode: 'verified',
        executionTier: 'local',
        hasCustomEndpoint: false,
      }),
    ).toBe('SELF_REPORTED_LOCAL');
    expect(
      resolveVerificationTier({
        mode: 'verified',
        executionTier: 'sandbox',
        hasCustomEndpoint: true,
      }),
    ).toBe('CLOUD_EXECUTED_CUSTOM_ENDPOINT');
    expect(
      resolveVerificationTier({
        mode: 'verified',
        executionTier: 'sandbox',
        hasCustomEndpoint: false,
      }),
    ).toBe('CLOUD_ATTESTED');
  });

  it('mints immutable report snapshots with distinct IDs when re-graded or overridden', async () => {
    const r1 = await createReportSnapshot({
      bundleId: 'bnd_1',
      manifestSha256: 'b'.repeat(64),
      mode: 'verified',
      verificationTier: 'CLOUD_ATTESTED',
      visibility: 'public',
      createdAt: '2026-12-26T10:00:00.000Z',
      summary: { armComparisons: [], inconclusiveCount: 1 },
    });
    const r2 = await createReportSnapshot({
      bundleId: 'bnd_1',
      manifestSha256: 'b'.repeat(64),
      parentReportId: r1.reportId,
      mode: 'verified',
      verificationTier: 'CLOUD_ATTESTED',
      visibility: 'public',
      createdAt: '2026-12-26T10:05:00.000Z',
      summary: { armComparisons: [], inconclusiveCount: 0, judgeHumanKappa: 0.9 },
    });
    expect(r2.reportId).not.toBe(r1.reportId);
    expect(r2.parentReportId).toBe(r1.reportId);
  });
});
