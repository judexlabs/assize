import { loadSuiteFromFiles } from '@judexlabs/assize-protocol';
import { describe, expect, it } from 'vite-plus/test';
import {
  defineRubric,
  defineSuite,
  defineTask,
  serializeRubricMarkdown,
  serializeSuiteYaml,
  serializeTaskMarkdown,
} from './index.ts';

describe('assize sdk round-trip', () => {
  it('serializes validated suite, task, and rubric definitions that load cleanly', async () => {
    const suite = defineSuite({
      schemaVersion: '1.0',
      name: 'sdk-roundtrip',
      drivers: [
        {
          id: 'd1',
          type: 'builtin-loop',
          provider: 'anthropic',
          model: 'claude-sonnet-4-5',
        },
      ],
      arms: [
        { id: 'baseline', type: 'baseline' },
        { id: 'with-skill', type: 'skill', skillPath: 'skill/SKILL.md' },
      ],
    });
    const task = defineTask({
      id: 't-1',
      category: 'writing',
      rubrics: ['r-1'],
      assertions: [
        {
          id: 'wc',
          type: 'word_count',
          gate: 'required',
          min: 5,
          max: 200,
        },
      ],
      prompt: 'Summarize the trade-offs of static vs runtime verification.',
    });
    const rubric = defineRubric({
      id: 'r-1',
      mode: 'binary_quoted',
      items: [
        {
          id: 'grounded',
          criterion: 'Names at least one concrete trade-off.',
          required: true,
        },
      ],
    });

    const loaded = await loadSuiteFromFiles({
      'assize.yaml': serializeSuiteYaml(suite),
      'tasks/t-1.md': serializeTaskMarkdown(task),
      'rubrics/r-1.md': serializeRubricMarkdown(rubric),
      'skill/SKILL.md': '# Writing Skill\nBe precise.\n',
    });

    if (!loaded.ok) {
      throw new Error(`Expected round-trip load success, got: ${JSON.stringify(loaded.errors)}`);
    }
    expect(loaded.suite.name).toBe('sdk-roundtrip');
    expect(loaded.tasks[0]?.id).toBe('t-1');
    expect(loaded.rubrics[0]?.id).toBe('r-1');
    expect(loaded.resolvedTier).toBe('worker');
  });
});
