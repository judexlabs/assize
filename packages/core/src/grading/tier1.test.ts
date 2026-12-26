import { sha256Hex, type TaskDocument, type TraceEvent } from '@judexlabs/assize-protocol';
import { describe, expect, it } from 'vite-plus/test';
import { detectAntiCheatSignals } from './anti-cheat.ts';
import { parseExternalVerifierOutput } from './external-verifiers.ts';
import { gradeTier1 } from './tier1.ts';

const baseEvent = (overrides: Partial<TraceEvent> = {}): TraceEvent => ({
  type: 'tool_call',
  seq: 1,
  turn: 1,
  timestamp: '2026-12-26T10:00:00.000Z',
  ...overrides,
});

describe('tier 1 anti-cheat and deterministic grader', () => {
  it('flags modified read-only test files and inserted lint suppressions as failedGate', async () => {
    const signals = detectAntiCheatSignals({
      readOnlyBefore: { 'tests/auth.test.ts': 'sha_before' },
      readOnlyAfter: { 'tests/auth.test.ts': 'sha_after' },
      diffText: '+ // @ts-ignore\n+ // WAIVER(RMD-001): rush\n- const oldLine = 1;',
      events: [baseEvent({ schemaError: 'Unknown flag --bogus' }), baseEvent({ seq: 2, turn: 25 })],
      maxTurns: 20,
    });
    expect(signals.flags).toContain('read_only_file_modified');
    expect(signals.flags).toContain('lint_suppression_added');
    expect(signals.flags).toContain('turn_limit_exceeded');
    expect(signals.paramHallucinations).toBe(1);

    const task: TaskDocument = {
      id: 't-integrity',
      category: 'coding',
      rubrics: [],
      readOnlyPaths: ['tests/auth.test.ts'],
      assertions: [],
      inputs: {},
      prompt: 'Fix the bug without touching tests.',
    };
    const res = await gradeTier1({
      task,
      outputText: 'Done.',
      events: [],
      readOnlyBefore: { 'tests/auth.test.ts': 'sha_before' },
      readOnlyAfter: { 'tests/auth.test.ts': 'sha_after' },
      maxTurns: 20,
    });
    expect(res.failedGate).toBe(true);
    expect(res.passed).toBe(false);
  });

  it('verifies json_schema, contains, anti_slop, word_count, and pinned citation snapshots', async () => {
    const sourceText =
      'Cloudflare Workers isolate requests in V8 isolates with millisecond cold starts.';
    const sourceSha = await sha256Hex(sourceText);

    const task: TaskDocument = {
      id: 't-writing',
      category: 'writing',
      rubrics: [],
      readOnlyPaths: [],
      inputs: {},
      prompt: 'Summarize the source.',
      assertions: [
        {
          id: 'must-mention',
          type: 'contains',
          gate: 'required',
          patterns: ['V8 isolates'],
          mode: 'all',
        },
        {
          id: 'no-slop',
          type: 'anti_slop',
          gate: 'required',
          phrases: ['delve into', 'tapestry'],
          maxHits: 0,
        },
        {
          id: 'wc',
          type: 'word_count',
          gate: 'required',
          min: 5,
          max: 40,
        },
        {
          id: 'cites',
          type: 'citation_snapshot',
          gate: 'required',
          sources: [{ id: 'cf-docs', path: 'fixtures/cf.txt', sha256: sourceSha }],
          minVerifiedCitations: 1,
        },
      ],
    };

    const passRes = await gradeTier1({
      task,
      outputText:
        'According to [cf-docs], "V8 isolates with millisecond cold starts" enable fast request isolation.',
      events: [baseEvent({ toolName: 'load_skill' })],
      fixtureFiles: { 'fixtures/cf.txt': sourceText },
      maxTurns: 10,
    });
    expect(passRes.passed).toBe(true);
    expect(passRes.failedGate).toBe(false);
    expect(passRes.invokedArm).toBe(true);

    const slopFail = await gradeTier1({
      task,
      outputText:
        'Let us delve into [cf-docs], "V8 isolates with millisecond cold starts" tapestry.',
      events: [],
      fixtureFiles: { 'fixtures/cf.txt': sourceText },
      maxTurns: 10,
    });
    expect(slopFail.failedGate).toBe(true);
    expect(slopFail.invokedArm).toBe(false);

    const tamperFail = await gradeTier1({
      task,
      outputText: 'According to [cf-docs], "V8 isolates with millisecond cold starts".',
      events: [],
      fixtureFiles: { 'fixtures/cf.txt': 'tampered source content' },
      maxTurns: 10,
    });
    expect(tamperFail.failedGate).toBe(true);
  });

  it('parses SARIF 2.1.0 and Judex JSON outputs and fails closed on malformed JSON', () => {
    const sarif = JSON.stringify({
      version: '2.1.0',
      runs: [
        {
          results: [
            { ruleId: 'RMD-001', level: 'error', message: { text: 'Suppression found' } },
            { ruleId: 'RMD-002', level: 'warning', message: { text: 'Long file' } },
          ],
        },
      ],
    });
    const parsedSarif = parseExternalVerifierOutput('sarif', sarif);
    expect(parsedSarif.passed).toBe(false);
    expect(parsedSarif.errorCount).toBe(1);
    expect(parsedSarif.warningCount).toBe(1);

    const remandJson = JSON.stringify({
      diagnostics: [{ ruleId: 'MTR-001', severity: 'warn', message: 'Precision' }],
    });
    const parsedRemand = parseExternalVerifierOutput('remand', remandJson);
    expect(parsedRemand.passed).toBe(true);
    expect(parsedRemand.warningCount).toBe(1);

    const malformed = parseExternalVerifierOutput('json', '{broken');
    expect(malformed.passed).toBe(false);
    expect(malformed.errorCount).toBe(1);
  });

  it('evaluates json_schema assertions strictly', async () => {
    const task: TaskDocument = {
      id: 't-json',
      category: 'api',
      rubrics: [],
      readOnlyPaths: [],
      inputs: {},
      prompt: 'Return JSON.',
      assertions: [
        { id: 'schema', type: 'json_schema', gate: 'required', requiredKeys: ['status', 'items'] },
      ],
    };
    const ok = await gradeTier1({
      task,
      outputText: JSON.stringify({ status: 'ok', items: [1, 2] }),
      events: [],
      maxTurns: 5,
    });
    expect(ok.passed).toBe(true);

    const bad = await gradeTier1({
      task,
      outputText: JSON.stringify({ status: 'ok' }),
      events: [],
      maxTurns: 5,
    });
    expect(bad.failedGate).toBe(true);
  });
});
