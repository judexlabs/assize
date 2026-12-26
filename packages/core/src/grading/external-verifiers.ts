export type ExternalVerifierFormat = 'sarif' | 'remand' | 'miter' | 'inquest' | 'rostra' | 'json';

export interface VerifierFinding {
  ruleId: string;
  severity: 'error' | 'warn' | 'info';
  message: string;
}

export interface ExternalVerifierSummary {
  passed: boolean;
  errorCount: number;
  warningCount: number;
  findings: VerifierFinding[];
}

function mapSeverity(level: unknown): 'error' | 'warn' | 'info' {
  if (typeof level !== 'string') {
    return 'info';
  }
  const normalized = level.toLowerCase();
  if (normalized === 'error' || normalized === 'fail' || normalized === 'critical') {
    return 'error';
  }
  if (normalized === 'warn' || normalized === 'warning') {
    return 'warn';
  }
  return 'info';
}

function parseSarif(obj: Record<string, unknown>): ExternalVerifierSummary {
  const runs = Array.isArray(obj['runs']) ? obj['runs'] : [];
  const findings: VerifierFinding[] = [];
  for (const run of runs) {
    if (!run || typeof run !== 'object') continue;
    const results = (run as Record<string, unknown>)['results'];
    if (!Array.isArray(results)) continue;
    for (const item of results) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as Record<string, unknown>;
      const msgObj = rec['message'] as Record<string, unknown> | undefined;
      const message =
        typeof msgObj?.['text'] === 'string'
          ? msgObj['text']
          : typeof rec['message'] === 'string'
            ? rec['message']
            : 'SARIF diagnostic';
      findings.push({
        ruleId: typeof rec['ruleId'] === 'string' ? rec['ruleId'] : 'unknown',
        severity: mapSeverity(rec['level']),
        message,
      });
    }
  }
  const errorCount = findings.filter((f) => f.severity === 'error').length;
  const warningCount = findings.filter((f) => f.severity === 'warn').length;
  return { passed: errorCount === 0, errorCount, warningCount, findings };
}

function parseJudexJson(obj: Record<string, unknown>): ExternalVerifierSummary {
  const rawList =
    (Array.isArray(obj['diagnostics']) && obj['diagnostics']) ||
    (Array.isArray(obj['findings']) && obj['findings']) ||
    (Array.isArray(obj['violations']) && obj['violations']) ||
    [];
  const findings: VerifierFinding[] = [];
  for (const item of rawList) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    findings.push({
      ruleId:
        typeof rec['ruleId'] === 'string'
          ? rec['ruleId']
          : typeof rec['code'] === 'string'
            ? rec['code']
            : 'unknown',
      severity: mapSeverity(rec['severity'] ?? rec['level']),
      message: typeof rec['message'] === 'string' ? rec['message'] : 'Verifier finding',
    });
  }
  const errorCount = findings.filter((f) => f.severity === 'error').length;
  const warningCount = findings.filter((f) => f.severity === 'warn').length;
  const explicitPassed = typeof obj['passed'] === 'boolean' ? obj['passed'] : errorCount === 0;
  return { passed: explicitPassed && errorCount === 0, errorCount, warningCount, findings };
}

export function parseExternalVerifierOutput(
  format: ExternalVerifierFormat,
  raw: string,
): ExternalVerifierSummary {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    return {
      passed: false,
      errorCount: 1,
      warningCount: 0,
      findings: [
        {
          ruleId: 'ASSIZE-PARSE-001',
          severity: 'error',
          message: err instanceof Error ? err.message : 'Malformed verifier JSON',
        },
      ],
    };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return {
      passed: false,
      errorCount: 1,
      warningCount: 0,
      findings: [
        {
          ruleId: 'ASSIZE-PARSE-002',
          severity: 'error',
          message: 'Verifier output must be a JSON object',
        },
      ],
    };
  }
  const record = parsed as Record<string, unknown>;
  return format === 'sarif' ? parseSarif(record) : parseJudexJson(record);
}
