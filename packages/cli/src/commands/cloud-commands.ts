import { applyHumanOverride } from '@judexlabs/assize-core';
import { loadAuthConfig, saveAuthConfig } from '../local/auth-store.ts';
import { readTraceBundleDir, writeVerdictsFile } from '../local/fs-suite.ts';
import type { CliIo } from './core-commands.ts';

function getFlag(args: string[], name: string): string | undefined {
  const idx = args.indexOf(name);
  if (idx === -1) return undefined;
  return args[idx + 1];
}

export function cmdLogin(args: string[], io: CliIo): number {
  const issuer = getFlag(args, '--issuer');
  const apiUrl = getFlag(args, '--api-url') ?? 'https://assize.judexlabs.com';
  const apiKey = getFlag(args, '--api-key');
  if (!issuer && !apiKey) {
    io.stderr('Usage: assize login (--issuer <url> | --api-key <key>) [--api-url <url>]');
    return 2;
  }
  const saved = saveAuthConfig({ issuer, apiUrl, apiKey });
  io.stdout(`Saved Assize credentials (apiUrl=${saved.apiUrl})`);
  return 0;
}

export function cmdReview(args: string[], io: CliIo): number {
  const bundleDir = args.find((a) => !a.startsWith('-'));
  if (!bundleDir) {
    io.stderr('Usage: assize review <bundleDir> [--override <trialId>=PASS|FAIL]');
    return 2;
  }
  const overrideFlag = getFlag(args, '--override');
  const { verdicts } = readTraceBundleDir(bundleDir);
  if (overrideFlag) {
    const [trialId, decision] = overrideFlag.split('=');
    if (!trialId || (decision !== 'PASS' && decision !== 'FAIL')) {
      io.stderr('Invalid --override value; expected <trialId>=PASS|FAIL');
      return 2;
    }
    const updated = verdicts.map((v) =>
      v.trialId === trialId ? applyHumanOverride(v, decision) : v,
    );
    writeVerdictsFile(bundleDir, updated);
    io.stdout(`Applied human override ${decision} to ${trialId}`);
    return updated.some((v) => v.outcome === 'INCONCLUSIVE') ? 3 : 0;
  }

  const pending = verdicts.filter((v) => v.outcome === 'INCONCLUSIVE');
  io.stdout(JSON.stringify({ pendingCount: pending.length, pending }, null, 2));
  return pending.length > 0 ? 3 : 0;
}

export async function cmdUpload(args: string[], io: CliIo): Promise<number> {
  const bundleDir = args.find((a) => !a.startsWith('-'));
  if (!bundleDir) {
    io.stderr('Usage: assize upload <bundleDir> [--visibility private|public]');
    return 2;
  }
  const auth = loadAuthConfig();
  if (!auth?.apiUrl || !auth.apiKey) {
    io.stderr('Not authenticated. Run `assize login` first.');
    return 2;
  }
  const visibility = getFlag(args, '--visibility') === 'public' ? 'public' : 'private';
  const { bundle, manifestSha256, verdicts } = readTraceBundleDir(bundleDir);
  const endpoint = `${auth.apiUrl.replace(/\/$/, '')}/api/bundles/upload`;
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${auth.apiKey}`,
    },
    body: JSON.stringify({
      visibility,
      bundle,
      manifestSha256,
      verdicts,
      verificationTier: 'SELF_REPORTED_LOCAL',
    }),
  });
  if (!response.ok) {
    io.stderr(`Upload failed with HTTP ${response.status}`);
    return 2;
  }
  const result = (await response.json()) as { reportId?: string };
  io.stdout(`Uploaded SELF_REPORTED_LOCAL bundle (reportId=${result.reportId ?? 'unknown'})`);
  return 0;
}
