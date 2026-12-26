import { assertSafeExternalUrl } from '@judexlabs/assize-protocol';

export const DEFAULT_PLATFORM_EGRESS_ALLOWLIST = [
  'registry.npmjs.org',
  'pypi.org',
  'files.pythonhosted.org',
  'crates.io',
  'github.com',
  'api.openai.com',
  'api.anthropic.com',
  'generativelanguage.googleapis.com',
  'openrouter.ai',
] as const;

export interface EgressIntersectionResult {
  allowed: string[];
  blocked: string[];
}

function normalizeHost(entry: string): string | null {
  const candidate = entry.includes('://') ? entry : `https://${entry}`;
  try {
    const safeUrl = assertSafeExternalUrl(candidate);
    return safeUrl.hostname.toLowerCase();
  } catch {
    return null;
  }
}

export function intersectPlatformEgress(
  requested: string[],
  platformAllowlist: ReadonlyArray<string> = DEFAULT_PLATFORM_EGRESS_ALLOWLIST,
): EgressIntersectionResult {
  const platformSet = new Set(platformAllowlist.map((h) => h.toLowerCase()));
  const allowed: string[] = [];
  const blocked: string[] = [];

  for (const item of requested) {
    const host = normalizeHost(item);
    if (!host || !platformSet.has(host)) {
      blocked.push(item);
    } else if (!allowed.includes(host)) {
      allowed.push(host);
    }
  }

  return { allowed, blocked };
}
