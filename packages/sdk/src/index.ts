import {
  AssizeSuiteSchema,
  RubricDocumentSchema,
  TaskDocumentSchema,
  type AssizeSuite,
  type RubricDocument,
  type TaskDocument,
} from '@judexlabs/assize-protocol';
import { stringify as stringifyYaml } from 'yaml';
import type { z } from 'zod';

export function defineSuite(input: z.input<typeof AssizeSuiteSchema>): AssizeSuite {
  return AssizeSuiteSchema.parse(input);
}

export function defineTask(input: z.input<typeof TaskDocumentSchema>): TaskDocument {
  return TaskDocumentSchema.parse(input);
}

export function defineRubric(input: z.input<typeof RubricDocumentSchema>): RubricDocument {
  return RubricDocumentSchema.parse(input);
}

export function serializeSuiteYaml(suite: AssizeSuite): string {
  return stringifyYaml(AssizeSuiteSchema.parse(suite));
}

export function serializeTaskMarkdown(task: TaskDocument): string {
  const validated = TaskDocumentSchema.parse(task);
  const frontmatter: Record<string, unknown> = {
    id: validated.id,
    category: validated.category,
  };
  if (validated.workspace) {
    frontmatter['workspace'] = validated.workspace;
  }
  if (validated.rubrics.length > 0) {
    frontmatter['rubrics'] = validated.rubrics;
  }
  if (validated.readOnlyPaths.length > 0) {
    frontmatter['readOnlyPaths'] = validated.readOnlyPaths;
  }
  if (validated.assertions.length > 0) {
    frontmatter['assertions'] = validated.assertions;
  }
  if (Object.keys(validated.inputs).length > 0) {
    frontmatter['inputs'] = validated.inputs;
  }

  const sections = [`## Prompt\n${validated.prompt}`];
  if (validated.context) {
    sections.push(`## Context\n${validated.context}`);
  }
  if (validated.groundTruth) {
    sections.push(`## Ground Truth\n${validated.groundTruth}`);
  }
  return `---\n${stringifyYaml(frontmatter)}---\n\n${sections.join('\n\n')}\n`;
}

export function serializeRubricMarkdown(rubric: RubricDocument): string {
  const validated = RubricDocumentSchema.parse(rubric);
  const frontmatter: Record<string, unknown> = {
    id: validated.id,
    mode: validated.mode,
    items: validated.items,
  };
  const body = validated.description ? `\n\n## Description\n${validated.description}\n` : '\n';
  return `---\n${stringifyYaml(frontmatter)}---${body}`;
}
