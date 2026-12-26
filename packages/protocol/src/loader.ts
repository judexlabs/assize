import { parse as parseYaml } from 'yaml';
import {
  detectCustomEndpoints,
  parseFrontmatterMarkdown,
  resolveExecutionTier,
} from './frontmatter.ts';
import { canonicalizeJson, sha256Hex } from './manifest.ts';
import { scanSecretPatterns } from './safety.ts';
import {
  AssizeSuiteSchema,
  RubricDocumentSchema,
  TaskDocumentSchema,
  type AssizeSuite,
  type RubricDocument,
  type TaskDocument,
} from './schemas.ts';

export const DEFAULT_MAX_SUITE_BYTES = 25 * 1024 * 1024;

export interface SuiteLoadDiagnostic {
  code: string;
  message: string;
  path?: string;
}

export type LoadedSuiteResult =
  | {
      ok: true;
      suite: AssizeSuite;
      tasks: TaskDocument[];
      rubrics: RubricDocument[];
      resolvedTier: 'worker' | 'sandbox';
      suiteHash: string;
      taskHash: string;
      rubricHash: string;
      customEndpoints: string[];
      secretWarnings: Array<{ path: string; rule: string; index: number }>;
    }
  | {
      ok: false;
      errors: SuiteLoadDiagnostic[];
    };

const textDecoder = new TextDecoder();
const textEncoder = new TextEncoder();

function toText(value: Uint8Array | string): string {
  return typeof value === 'string' ? value : textDecoder.decode(value);
}

function byteLengthOf(value: Uint8Array | string): number {
  return typeof value === 'string' ? textEncoder.encode(value).byteLength : value.byteLength;
}

function normalizePath(filePath: string): string {
  return filePath.replaceAll('\\', '/').replace(/^\.\//, '');
}

function hasPathOrPrefix(paths: Set<string>, target: string): boolean {
  const normalized = normalizePath(target).replace(/\/$/, '');
  if (paths.has(normalized)) {
    return true;
  }
  const prefix = `${normalized}/`;
  for (const item of paths) {
    if (item.startsWith(prefix)) {
      return true;
    }
  }
  return false;
}

export async function loadSuiteFromFiles(
  rawFiles: Record<string, Uint8Array | string>,
  options?: { maxBytes?: number },
): Promise<LoadedSuiteResult> {
  const maxBytes = options?.maxBytes ?? DEFAULT_MAX_SUITE_BYTES;
  const files: Record<string, Uint8Array | string> = {};
  let totalBytes = 0;

  for (const [key, value] of Object.entries(rawFiles)) {
    const normKey = normalizePath(key);
    totalBytes += byteLengthOf(value);
    if (totalBytes > maxBytes) {
      return {
        ok: false,
        errors: [
          {
            code: 'SUITE_TOO_LARGE',
            message: `Suite exceeds maximum uncompressed size of ${maxBytes} bytes`,
          },
        ],
      };
    }
    files[normKey] = value;
  }

  const filePaths = new Set(Object.keys(files));
  const suiteRaw = files['assize.yaml'] ?? files['assize.yml'];
  if (suiteRaw === undefined) {
    return {
      ok: false,
      errors: [{ code: 'MISSING_SUITE_FILE', message: 'Missing assize.yaml in suite root' }],
    };
  }

  let suiteObj: unknown;
  try {
    suiteObj = parseYaml(toText(suiteRaw));
  } catch (err) {
    return {
      ok: false,
      errors: [
        {
          code: 'YAML_PARSE_ERROR',
          path: 'assize.yaml',
          message: err instanceof Error ? err.message : 'Invalid YAML in assize.yaml',
        },
      ],
    };
  }

  const suiteParsed = AssizeSuiteSchema.safeParse(suiteObj);
  if (!suiteParsed.success) {
    return {
      ok: false,
      errors: suiteParsed.error.issues.map((issue) => ({
        code: 'SUITE_SCHEMA_ERROR',
        path: `assize.yaml:${issue.path.join('.')}`,
        message: issue.message,
      })),
    };
  }

  const suite = suiteParsed.data;
  const errors: SuiteLoadDiagnostic[] = [];
  const tasks: TaskDocument[] = [];
  const rubrics: RubricDocument[] = [];
  const taskPrefix = `${normalizePath(suite.tasksDir).replace(/\/$/, '')}/`;
  const rubricPrefix = `${normalizePath(suite.rubricsDir).replace(/\/$/, '')}/`;

  for (const filePath of [...filePaths].toSorted()) {
    if (!filePath.startsWith(taskPrefix) || !filePath.endsWith('.md')) {
      continue;
    }
    const content = files[filePath];
    if (content === undefined) continue;
    const fm = parseFrontmatterMarkdown(toText(content));
    if (!fm.ok) {
      errors.push({ code: 'TASK_FRONTMATTER_ERROR', path: filePath, message: fm.error });
      continue;
    }
    const prompt =
      fm.sections['prompt'] ??
      (typeof fm.frontmatter['prompt'] === 'string' ? fm.frontmatter['prompt'] : fm.body);
    const parsedTask = TaskDocumentSchema.safeParse({
      ...fm.frontmatter,
      prompt,
      context: fm.sections['context'] ?? fm.frontmatter['context'],
      groundTruth: fm.sections['ground truth'] ?? fm.frontmatter['groundTruth'],
    });
    if (!parsedTask.success) {
      for (const issue of parsedTask.error.issues) {
        errors.push({
          code: 'TASK_SCHEMA_ERROR',
          path: `${filePath}:${issue.path.join('.')}`,
          message: issue.message,
        });
      }
      continue;
    }
    tasks.push(parsedTask.data);
  }

  for (const filePath of [...filePaths].toSorted()) {
    if (!filePath.startsWith(rubricPrefix) || !filePath.endsWith('.md')) {
      continue;
    }
    const content = files[filePath];
    if (content === undefined) continue;
    const fm = parseFrontmatterMarkdown(toText(content));
    if (!fm.ok) {
      errors.push({ code: 'RUBRIC_FRONTMATTER_ERROR', path: filePath, message: fm.error });
      continue;
    }
    const parsedRubric = RubricDocumentSchema.safeParse({
      ...fm.frontmatter,
      description: fm.sections['description'] ?? fm.frontmatter['description'],
    });
    if (!parsedRubric.success) {
      for (const issue of parsedRubric.error.issues) {
        errors.push({
          code: 'RUBRIC_SCHEMA_ERROR',
          path: `${filePath}:${issue.path.join('.')}`,
          message: issue.message,
        });
      }
      continue;
    }
    rubrics.push(parsedRubric.data);
  }

  const rubricIds = new Set(rubrics.map((r) => r.id));
  for (const task of tasks) {
    for (const ref of task.rubrics) {
      if (!rubricIds.has(ref)) {
        errors.push({
          code: 'MISSING_RUBRIC_REF',
          path: `tasks/${task.id}`,
          message: `Task "${task.id}" references missing rubric "${ref}"`,
        });
      }
    }
    if (task.workspace && !hasPathOrPrefix(filePaths, task.workspace)) {
      errors.push({
        code: 'MISSING_WORKSPACE_PATH',
        path: `tasks/${task.id}`,
        message: `Task "${task.id}" references missing workspace "${task.workspace}"`,
      });
    }
  }

  for (const arm of suite.arms) {
    if (arm.skillPath && !hasPathOrPrefix(filePaths, arm.skillPath)) {
      errors.push({
        code: 'MISSING_SKILL_PATH',
        path: `arms/${arm.id}`,
        message: `Arm "${arm.id}" references missing skillPath "${arm.skillPath}"`,
      });
    }
    for (const overlay of arm.overlays ?? []) {
      if (overlay.skillPath && !hasPathOrPrefix(filePaths, overlay.skillPath)) {
        errors.push({
          code: 'MISSING_SKILL_PATH',
          path: `arms/${arm.id}`,
          message: `Arm "${arm.id}" overlay references missing skillPath "${overlay.skillPath}"`,
        });
      }
    }
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  const secretWarnings: Array<{ path: string; rule: string; index: number }> = [];
  for (const filePath of [...filePaths].toSorted()) {
    const content = files[filePath];
    if (content === undefined) continue;
    for (const finding of scanSecretPatterns(toText(content))) {
      secretWarnings.push({ path: filePath, ...finding });
    }
  }

  const taskHash = await sha256Hex(
    canonicalizeJson(tasks.toSorted((a, b) => a.id.localeCompare(b.id))),
  );
  const rubricHash = await sha256Hex(
    canonicalizeJson(rubrics.toSorted((a, b) => a.id.localeCompare(b.id))),
  );
  const suiteHash = await sha256Hex(
    canonicalizeJson({
      suite,
      taskHash,
      rubricHash,
    }),
  );

  return {
    ok: true,
    suite,
    tasks,
    rubrics,
    resolvedTier: resolveExecutionTier(suite, tasks),
    suiteHash,
    taskHash,
    rubricHash,
    customEndpoints: detectCustomEndpoints(suite),
    secretWarnings,
  };
}
