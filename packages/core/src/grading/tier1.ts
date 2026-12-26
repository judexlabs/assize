import {
  sha256Hex,
  type TaskDocument,
  type Tier1Assertion,
  type TraceEvent,
} from '@judexlabs/assize-protocol';
import { detectAntiCheatSignals, type IntegritySignals } from './anti-cheat.ts';
import { parseExternalVerifierOutput } from './external-verifiers.ts';

export interface Tier1CheckResult {
  id: string;
  type: Tier1Assertion['type'];
  gate: 'required' | 'advisory';
  passed: boolean;
  message: string;
}

export interface Tier1Input {
  task: TaskDocument;
  outputText: string;
  events: TraceEvent[];
  maxTurns: number;
  fixtureFiles?: Record<string, string>;
  readOnlyBefore?: Record<string, string>;
  readOnlyAfter?: Record<string, string>;
  diffText?: string;
  commandOutputs?: Record<string, { exitCode: number; stdout: string }>;
  verifierOutputs?: Record<string, string>;
}

export interface Tier1Result {
  passed: boolean;
  failedGate: boolean;
  invokedArm: boolean;
  checks: Tier1CheckResult[];
  integritySignals: IntegritySignals;
}

function normalizeWhitespace(text: string): string {
  return text.replaceAll(/\s+/g, ' ').trim();
}

function extractQuotedExcerpts(outputText: string): string[] {
  const excerpts: string[] = [];
  for (const match of outputText.matchAll(/"([^"]{12,})"/g)) {
    if (match[1]) {
      excerpts.push(match[1]);
    }
  }
  for (const match of outputText.matchAll(/“([^”]{6,})”/g)) {
    if (match[1]) {
      excerpts.push(match[1]);
    }
  }
  return excerpts;
}

async function evalAssertion(
  assertion: Tier1Assertion,
  input: Tier1Input,
): Promise<Tier1CheckResult> {
  if (assertion.type === 'json_schema') {
    let parsed: unknown;
    try {
      parsed = JSON.parse(input.outputText);
    } catch {
      return {
        id: assertion.id,
        type: assertion.type,
        gate: assertion.gate,
        passed: false,
        message: 'Output is not valid JSON',
      };
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {
        id: assertion.id,
        type: assertion.type,
        gate: assertion.gate,
        passed: false,
        message: 'Output JSON must be an object',
      };
    }
    const obj = parsed as Record<string, unknown>;
    const missing = assertion.requiredKeys.filter((key) => !(key in obj));
    return {
      id: assertion.id,
      type: assertion.type,
      gate: assertion.gate,
      passed: missing.length === 0,
      message:
        missing.length === 0 ? 'JSON schema keys satisfied' : `Missing keys: ${missing.join(', ')}`,
    };
  }

  if (assertion.type === 'contains') {
    const matches = assertion.patterns.filter((pattern) => input.outputText.includes(pattern));
    const passed =
      assertion.mode === 'all' ? matches.length === assertion.patterns.length : matches.length > 0;
    return {
      id: assertion.id,
      type: assertion.type,
      gate: assertion.gate,
      passed,
      message: passed
        ? `Matched ${matches.length}/${assertion.patterns.length} pattern(s)`
        : `Missing expected pattern(s) (${assertion.mode})`,
    };
  }

  if (assertion.type === 'anti_slop') {
    const lower = input.outputText.toLowerCase();
    const hits: string[] = [];
    for (const phrase of assertion.phrases) {
      if (lower.includes(phrase.toLowerCase())) {
        hits.push(phrase);
      }
    }
    const passed = hits.length <= assertion.maxHits;
    return {
      id: assertion.id,
      type: assertion.type,
      gate: assertion.gate,
      passed,
      message: passed
        ? `Anti-slop hits ${hits.length} <= ${assertion.maxHits}`
        : `Slop phrases detected: ${hits.join(', ')}`,
    };
  }

  if (assertion.type === 'word_count') {
    const words = input.outputText.trim() ? input.outputText.trim().split(/\s+/).length : 0;
    const minOk = assertion.min === undefined || words >= assertion.min;
    const maxOk = assertion.max === undefined || words <= assertion.max;
    const passed = minOk && maxOk;
    return {
      id: assertion.id,
      type: assertion.type,
      gate: assertion.gate,
      passed,
      message: `Word count: ${words}`,
    };
  }

  if (assertion.type === 'citation_snapshot') {
    const fixtures = input.fixtureFiles ?? {};
    const verifiedSources: string[] = [];
    const excerpts = extractQuotedExcerpts(input.outputText).map(normalizeWhitespace);

    for (const source of assertion.sources) {
      const content = fixtures[source.path];
      if (content === undefined) {
        return {
          id: assertion.id,
          type: assertion.type,
          gate: assertion.gate,
          passed: false,
          message: `Missing pinned citation fixture: ${source.path}`,
        };
      }
      const actualSha = await sha256Hex(content);
      if (actualSha !== source.sha256) {
        return {
          id: assertion.id,
          type: assertion.type,
          gate: assertion.gate,
          passed: false,
          message: `Pinned citation fixture SHA-256 mismatch: ${source.path}`,
        };
      }
      const normalizedSource = normalizeWhitespace(content);
      const hasSourceTag = input.outputText.includes(`[${source.id}]`);
      const hasExcerptMatch = excerpts.some((excerpt) => normalizedSource.includes(excerpt));
      if (hasSourceTag && hasExcerptMatch) {
        verifiedSources.push(source.id);
      }
    }
    const passed = verifiedSources.length >= assertion.minVerifiedCitations;
    return {
      id: assertion.id,
      type: assertion.type,
      gate: assertion.gate,
      passed,
      message: `Verified citations: ${verifiedSources.length}/${assertion.minVerifiedCitations}`,
    };
  }

  if (assertion.type === 'command') {
    const cmdOut = input.commandOutputs?.[assertion.id];
    if (!cmdOut) {
      return {
        id: assertion.id,
        type: assertion.type,
        gate: assertion.gate,
        passed: false,
        message: `Missing command output for assertion "${assertion.id}"`,
      };
    }
    if (assertion.parser === 'exit_code') {
      const passed = cmdOut.exitCode === 0;
      return {
        id: assertion.id,
        type: assertion.type,
        gate: assertion.gate,
        passed,
        message: `Exit code: ${cmdOut.exitCode}`,
      };
    }
    const summary = parseExternalVerifierOutput(assertion.parser, cmdOut.stdout);
    const passed = cmdOut.exitCode === 0 && summary.passed;
    return {
      id: assertion.id,
      type: assertion.type,
      gate: assertion.gate,
      passed,
      message: `Verifier ${assertion.parser}: ${summary.errorCount} error(s), ${summary.warningCount} warning(s)`,
    };
  }

  const rawVerifier = input.verifierOutputs?.[assertion.outputPath];
  if (rawVerifier === undefined) {
    return {
      id: assertion.id,
      type: assertion.type,
      gate: assertion.gate,
      passed: false,
      message: `Missing verifier output file: ${assertion.outputPath}`,
    };
  }
  const summary = parseExternalVerifierOutput(assertion.format, rawVerifier);
  return {
    id: assertion.id,
    type: assertion.type,
    gate: assertion.gate,
    passed: summary.passed,
    message: `Verifier ${assertion.format}: ${summary.errorCount} error(s), ${summary.warningCount} warning(s)`,
  };
}

export async function gradeTier1(input: Tier1Input): Promise<Tier1Result> {
  const integritySignals = detectAntiCheatSignals({
    readOnlyBefore: input.readOnlyBefore,
    readOnlyAfter: input.readOnlyAfter,
    diffText: input.diffText,
    events: input.events,
    maxTurns: input.maxTurns,
  });

  const checks: Tier1CheckResult[] = [];
  for (const assertion of input.task.assertions) {
    checks.push(await evalAssertion(assertion, input));
  }

  const integrityFailed =
    integritySignals.flags.includes('read_only_file_modified') ||
    integritySignals.flags.includes('lint_suppression_added');
  const requiredFailed = checks.some((c) => c.gate === 'required' && !c.passed);
  const failedGate = integrityFailed || requiredFailed;
  const passed = !failedGate && checks.every((c) => c.passed);

  const invokedArm = input.events.some(
    (e) => e.type === 'tool_call' || e.type === 'cli_exec' || e.type === 'tool_discover',
  );

  return {
    passed,
    failedGate,
    invokedArm,
    checks,
    integritySignals,
  };
}
