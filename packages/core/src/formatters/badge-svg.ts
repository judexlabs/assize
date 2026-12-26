import type { AblationVerdict, VerificationTier } from '@judexlabs/assize-protocol';

function tierLabel(tier: VerificationTier): { text: string; bg: string } {
  switch (tier) {
    case 'CLOUD_ATTESTED':
      return { text: 'CLOUD-ATTESTED', bg: '#18181b' };
    case 'CLOUD_EXECUTED_CUSTOM_ENDPOINT':
      return { text: 'CUSTOM ENDPOINT', bg: '#52525b' };
    case 'SELF_REPORTED_LOCAL':
      return { text: 'SELF-REPORTED', bg: '#3f3f46' };
    case 'DEV_UNVERIFIED':
      return { text: 'DEV · UNVERIFIED', bg: '#71717a' };
  }
}

function verdictColor(verdict: AblationVerdict, tier: VerificationTier): string {
  if (tier !== 'CLOUD_ATTESTED' && verdict === 'SIGNIFICANT_WIN') {
    return '#52525b';
  }
  switch (verdict) {
    case 'SIGNIFICANT_WIN':
      return '#166534';
    case 'SIGNIFICANT_REGRESSION':
      return '#991b1b';
    case 'INCONCLUSIVE':
      return '#854d0e';
  }
}

function escapeXml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

export function renderBadgeSvg(input: {
  verificationTier: VerificationTier;
  verdict: AblationVerdict;
  label?: string;
  passPowK?: number;
}): string {
  const left = tierLabel(input.verificationTier);
  const rightBase = input.label ?? input.verdict;
  const rightText =
    input.passPowK !== undefined
      ? `${rightBase} · ${(input.passPowK * 100).toFixed(0)}%`
      : rightBase;
  const leftWidth = Math.max(108, left.text.length * 7 + 20);
  const rightWidth = Math.max(112, rightText.length * 7 + 20);
  const totalWidth = leftWidth + rightWidth;
  const rightBg = verdictColor(input.verdict, input.verificationTier);

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${totalWidth}" height="24" viewBox="0 0 ${totalWidth} 24" role="img" aria-label="${escapeXml(left.text)}: ${escapeXml(rightText)}">`,
    `<title>${escapeXml(left.text)}: ${escapeXml(rightText)}</title>`,
    `<rect width="${leftWidth}" height="24" rx="3" fill="${left.bg}"/>`,
    `<rect x="${leftWidth}" width="${rightWidth}" height="24" rx="3" fill="${rightBg}"/>`,
    `<rect x="${leftWidth}" width="4" height="24" fill="${rightBg}"/>`,
    `<text x="${leftWidth / 2}" y="16" text-anchor="middle" fill="#f4f4f5" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" font-size="10" font-weight="600">${escapeXml(left.text)}</text>`,
    `<text x="${leftWidth + rightWidth / 2}" y="16" text-anchor="middle" fill="#ffffff" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" font-size="10" font-weight="600">${escapeXml(rightText)}</text>`,
    '</svg>',
  ].join('');
}
