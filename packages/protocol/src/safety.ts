const SECRET_RULES: ReadonlyArray<{ rule: string; pattern: RegExp }> = [
  { rule: 'pem-private-key', pattern: /-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----/g },
  { rule: 'openai-key', pattern: /\bsk-(?:proj-)?[A-Za-z0-9_-]{20,}\b/g },
  { rule: 'anthropic-key', pattern: /\bsk-ant-[A-Za-z0-9_-]{20,}\b/g },
  { rule: 'github-token', pattern: /\b(?:ghp|gho|ghs|github_pat)_[A-Za-z0-9_]{20,}\b/g },
  { rule: 'aws-access-key', pattern: /\bAKIA[0-9A-Z]{16}\b/g },
];

const BLOCKED_HOSTNAMES = new Set(['localhost', 'metadata.google.internal', 'metadata.internal']);

function randomHex(byteCount: number): string {
  const bytes = new Uint8Array(byteCount);
  crypto.getRandomValues(bytes);
  let out = '';
  for (const b of bytes) {
    out += b.toString(16).padStart(2, '0');
  }
  return out.toUpperCase();
}

export function wrapSpotlighting(
  content: string,
  label: string,
): { content_trust: 'untrusted_external_data'; text: string } {
  const token = randomHex(8);
  const safeLabel = label.replaceAll(/[^a-zA-Z0-9_.-]/g, '_');
  const start = `<<<ASSIZE_UNTRUSTED_${safeLabel}_${token}>>>`;
  const end = `<<<END_ASSIZE_UNTRUSTED_${safeLabel}_${token}>>>`;
  return {
    content_trust: 'untrusted_external_data',
    text: `${start}\n${content}\n${end}`,
  };
}

function isBlockedIpv4(host: string): boolean {
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!match) {
    return false;
  }
  const a = Number(match[1]);
  const b = Number(match[2]);
  if (a === 0 || a === 10 || a === 127) {
    return true;
  }
  if (a === 169 && b === 254) {
    return true;
  }
  if (a === 172 && b >= 16 && b <= 31) {
    return true;
  }
  if (a === 192 && b === 168) {
    return true;
  }
  if (a === 100 && b >= 64 && b <= 127) {
    return true;
  }
  return false;
}

function isBlockedIpv6(host: string): boolean {
  const raw = host.startsWith('[') && host.endsWith(']') ? host.slice(1, -1) : host;
  if (!raw.includes(':')) {
    return false;
  }
  const lower = raw.toLowerCase();
  return (
    lower === '::1' ||
    lower === '::' ||
    lower.startsWith('fc') ||
    lower.startsWith('fd') ||
    lower.startsWith('fe80:') ||
    lower.startsWith('::ffff:127.') ||
    lower.startsWith('::ffff:10.') ||
    lower.startsWith('::ffff:169.254.') ||
    lower.startsWith('::ffff:192.168.')
  );
}

export function assertSafeExternalUrl(rawUrl: string): URL {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error(`Unsafe URL protocol: ${parsed.protocol}`);
  }
  const host = parsed.hostname.toLowerCase();
  if (
    BLOCKED_HOSTNAMES.has(host) ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    isBlockedIpv4(host) ||
    isBlockedIpv6(host)
  ) {
    throw new Error(`Blocked SSRF target host: ${host}`);
  }
  return parsed;
}

export function scanSecretPatterns(text: string): Array<{ rule: string; index: number }> {
  const findings: Array<{ rule: string; index: number }> = [];
  for (const { rule, pattern } of SECRET_RULES) {
    const matcher = new RegExp(pattern.source, pattern.flags);
    for (const match of text.matchAll(matcher)) {
      findings.push({ rule, index: match.index ?? 0 });
    }
  }
  return findings;
}
