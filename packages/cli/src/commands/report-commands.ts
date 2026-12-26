import fs from 'node:fs';
import path from 'node:path';
import {
  compareArms,
  formatCompact,
  formatJson,
  formatMarkdown,
  formatSarif,
  verifyAttestation,
} from '@judexlabs/assize-core';
import { AttestationEnvelopeSchema, verifyManifestSha256 } from '@judexlabs/assize-protocol';
import { readTraceBundleDir } from '../local/fs-suite.ts';
import type { CliIo } from './core-commands.ts';

function getFlag(args: string[], name: string): string | undefined {
  const idx = args.indexOf(name);
  if (idx === -1) return undefined;
  return args[idx + 1];
}

export function cmdCompare(args: string[], io: CliIo): number {
  const positional = args.filter((a) => !a.startsWith('-'));
  const flagValues = new Set(
    ['--baseline', '--format']
      .map((f) => getFlag(args, f))
      .filter((v): v is string => v !== undefined),
  );
  const bundlePaths = positional.filter((p) => !flagValues.has(p));
  const bundleAPath = bundlePaths[0];
  if (!bundleAPath) {
    io.stderr(
      'Usage: assize compare <bundleA> [bundleB] [--baseline <arm>] [--format compact|json|sarif|md]',
    );
    return 2;
  }
  const format = getFlag(args, '--format') ?? 'compact';
  const a = readTraceBundleDir(bundleAPath);
  const b = bundlePaths[1] ? readTraceBundleDir(bundlePaths[1]) : a;
  const baselineArmId = getFlag(args, '--baseline') ?? a.verdicts[0]?.armId ?? 'baseline';
  const baseVerdicts = a.verdicts.filter((v) => v.armId === baselineArmId);
  const armIds = [...new Set(b.verdicts.map((v) => v.armId))].filter((id) => id !== baselineArmId);
  const comparisons = armIds.map((armId) =>
    compareArms({
      armId,
      baselineArmId,
      armVerdicts: b.verdicts.filter((v) => v.armId === armId),
      baselineVerdicts: baseVerdicts,
      primaryObjective: 'gate_pass_rate',
      sameRunPaired: a.bundle.runId === b.bundle.runId,
      identicalHashes:
        a.bundle.taskHash === b.bundle.taskHash && a.bundle.rubricHash === b.bundle.rubricHash,
    }),
  );
  const report = {
    suiteName: a.bundle.suiteName,
    verificationTier: a.bundle.verificationTier,
    comparisons,
  };
  if (format === 'json') io.stdout(formatJson(report));
  else if (format === 'sarif') io.stdout(formatSarif(report));
  else if (format === 'md') io.stdout(formatMarkdown(report));
  else io.stdout(formatCompact(report));

  if (comparisons.some((c) => c.verdict === 'SIGNIFICANT_REGRESSION')) return 1;
  if (comparisons.some((c) => c.verdict === 'INCONCLUSIVE')) return 3;
  return 0;
}

export async function cmdVerify(args: string[], io: CliIo): Promise<number> {
  const bundleDir = args.find((a) => !a.startsWith('-'));
  if (!bundleDir) {
    io.stderr('Usage: assize verify <bundleDir> [--public-key <path>]');
    return 2;
  }
  const { manifestSha256, filesForManifest } = readTraceBundleDir(bundleDir);
  const manifestCheck = await verifyManifestSha256(manifestSha256, filesForManifest);
  if (!manifestCheck.valid) {
    io.stderr(`Manifest verification failed: ${manifestCheck.mismatches.join(', ')}`);
    return 1;
  }
  const pubKeyPath = getFlag(args, '--public-key');
  const attestationPath = path.join(path.resolve(bundleDir), 'attestation.json');
  if (pubKeyPath && fs.existsSync(attestationPath)) {
    const pubKey = fs.readFileSync(path.resolve(pubKeyPath), 'utf8').trim();
    const env = AttestationEnvelopeSchema.parse(
      JSON.parse(fs.readFileSync(attestationPath, 'utf8')),
    );
    const sigOk = await verifyAttestation(env, pubKey);
    if (!sigOk) {
      io.stderr('Ed25519 attestation signature verification failed');
      return 1;
    }
    if (env.payload.manifestSha256 !== manifestSha256) {
      io.stderr('Attestation manifestSha256 mismatch');
      return 1;
    }
  }
  io.stdout(`Verified bundle manifest ${manifestSha256}`);
  return 0;
}
