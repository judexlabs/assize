import { describe, expect, it } from 'vite-plus/test';
import {
  detectCustomEndpoints,
  loadSuiteFromFiles,
  parseFrontmatterMarkdown,
  resolveExecutionTier,
  type LoadedSuiteResult,
} from './index.ts';

function expectLoaded(result: LoadedSuiteResult) {
  if (!result.ok) {
    throw new Error(`Expected suite load success, got: ${JSON.stringify(result.errors)}`);
  }
  return result;
}

function expectLoadErrors(result: LoadedSuiteResult) {
  if (result.ok) {
    throw new Error('Expected suite load failure, got ok=true');
  }
  return result.errors;
}

const VALID_SUITE_YAML = `
schemaVersion: "1.0"
name: writing-demo
mode: dev
executionTier: auto
trials: 1
drivers:
  - id: openai-loop
    type: builtin-loop
    provider: openai
    model: gpt-4.1-mini
arms:
  - id: baseline
    type: baseline
  - id: skill-arm
    type: skill
    skillPath: skill/SKILL.md
budgets:
  maxBudgetUsd: 1.5
  maxTotalTokens: 100000
  maxSandboxMinutes: 5
  maxTurnsPerTrial: 10
`;

const VALID_TASK_MD = `---
id: task-1
category: writing
rubrics:
  - clarity-rubric
assertions:
  - id: no-slop
    type: anti_slop
    gate: required
    phrases:
      - "delve into"
    maxHits: 0
---

## Prompt
Write a concise technical summary.

## Context
Source notes here.
`;

const VALID_RUBRIC_MD = `---
id: clarity-rubric
mode: binary_quoted
items:
  - id: concrete-evidence
    criterion: Claims cite specific evidence.
    required: true
---

## Notes
Evaluate strictly.
`;

describe('declarative suite loader', () => {
  it('loads a valid worker-tier suite deterministically', async () => {
    const files = {
      'assize.yaml': VALID_SUITE_YAML,
      'tasks/01.md': VALID_TASK_MD,
      'rubrics/clarity.md': VALID_RUBRIC_MD,
      'skill/SKILL.md': '# Concise Writing\nAvoid filler.\n',
    };
    const res = expectLoaded(await loadSuiteFromFiles(files));
    expect(res.resolvedTier).toBe('worker');
    expect(res.tasks).toHaveLength(1);
    expect(res.rubrics).toHaveLength(1);
    expect(res.suiteHash).toMatch(/^[0-9a-f]{64}$/);
    expect(res.customEndpoints).toEqual([]);
    expect(res.secretWarnings).toEqual([]);

    const res2 = expectLoaded(await loadSuiteFromFiles(files));
    expect(res2.suiteHash).toBe(res.suiteHash);
  });

  it('returns structured errors on malformed YAML or frontmatter', async () => {
    expect(parseFrontmatterMarkdown('no frontmatter here').ok).toBe(false);
    const errors = expectLoadErrors(
      await loadSuiteFromFiles({
        'assize.yaml': 'name: [unclosed',
      }),
    );
    expect(errors[0]?.code).toBe('YAML_PARSE_ERROR');
  });

  it('returns structured errors on missing rubric/skill refs and invalid budgets', async () => {
    const missingErrors = expectLoadErrors(
      await loadSuiteFromFiles({
        'assize.yaml': VALID_SUITE_YAML,
        'tasks/01.md': VALID_TASK_MD,
      }),
    );
    const codes = missingErrors.map((e) => e.code);
    expect(codes).toContain('MISSING_RUBRIC_REF');
    expect(codes).toContain('MISSING_SKILL_PATH');

    const budgetErrors = expectLoadErrors(
      await loadSuiteFromFiles({
        'assize.yaml': VALID_SUITE_YAML.replace('maxBudgetUsd: 1.5', 'maxBudgetUsd: -2'),
        'tasks/01.md': VALID_TASK_MD,
        'rubrics/clarity.md': VALID_RUBRIC_MD,
        'skill/SKILL.md': '# Skill',
      }),
    );
    expect(budgetErrors[0]?.code).toBe('SUITE_SCHEMA_ERROR');
  });

  it('rejects suites exceeding the 25 MB uncompressed cap', async () => {
    const errors = expectLoadErrors(
      await loadSuiteFromFiles(
        {
          'assize.yaml': VALID_SUITE_YAML,
          'tasks/01.md': VALID_TASK_MD,
          'rubrics/clarity.md': VALID_RUBRIC_MD,
          'skill/SKILL.md': 'x'.repeat(2048),
        },
        { maxBytes: 1024 },
      ),
    );
    expect(errors[0]?.code).toBe('SUITE_TOO_LARGE');
  });

  it('upgrades auto tier to sandbox when CLI, workspace, stdio MCP, or command graders are present', async () => {
    const loaded = expectLoaded(
      await loadSuiteFromFiles({
        'assize.yaml': VALID_SUITE_YAML,
        'tasks/01.md': VALID_TASK_MD,
        'rubrics/clarity.md': VALID_RUBRIC_MD,
        'skill/SKILL.md': '# Skill',
      }),
    );

    expect(
      resolveExecutionTier(
        {
          ...loaded.suite,
          arms: [{ id: 'cli', type: 'cli', cliBin: 'remand' }],
        },
        loaded.tasks,
      ),
    ).toBe('sandbox');

    expect(
      resolveExecutionTier(loaded.suite, [{ ...loaded.tasks[0]!, workspace: 'workspaces/app' }]),
    ).toBe('sandbox');

    expect(
      resolveExecutionTier(
        {
          ...loaded.suite,
          arms: [
            {
              id: 'stdio-mcp',
              type: 'mcp',
              mcp: { transport: 'stdio', command: ['node', 'server.js'] },
            },
          ],
        },
        loaded.tasks,
      ),
    ).toBe('sandbox');
  });

  it('detects custom baseURL overrides across drivers, arms, and judges', async () => {
    const withCustom = expectLoaded(
      await loadSuiteFromFiles({
        'assize.yaml': `
schemaVersion: "1.0"
name: custom-url
drivers:
  - id: d1
    type: builtin-loop
    provider: openai-compatible
    model: local-model
    baseURL: https://my-proxy.example.com/v1
arms:
  - id: baseline
    type: baseline
judges:
  - id: j1
    provider: openai-compatible
    model: judge-model
    baseURL: https://judge-proxy.example.com/v1
`,
        'tasks/01.md': VALID_TASK_MD.replace('rubrics:\n  - clarity-rubric\n', ''),
      }),
    );
    const endpoints = detectCustomEndpoints(withCustom.suite);
    expect(endpoints).toContain('https://my-proxy.example.com/v1');
    expect(endpoints).toContain('https://judge-proxy.example.com/v1');
  });
});
