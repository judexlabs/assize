import { parse as parseYaml } from 'yaml';
import type { AssizeSuite, TaskDocument } from './schemas.ts';

export type FrontmatterParseResult =
  | {
      ok: true;
      frontmatter: Record<string, unknown>;
      sections: Record<string, string>;
      body: string;
    }
  | { ok: false; error: string };

function extractSections(body: string): Record<string, string> {
  const sections: Record<string, string> = {};
  const lines = body.replaceAll('\r\n', '\n').split('\n');
  let currentHeading: string | null = null;
  let buffer: string[] = [];

  const flush = () => {
    if (currentHeading !== null) {
      sections[currentHeading] = buffer.join('\n').trim();
    }
  };

  for (const line of lines) {
    const headingMatch = /^##\s+(.+?)\s*$/.exec(line);
    if (headingMatch?.[1]) {
      flush();
      currentHeading = headingMatch[1].trim().toLowerCase();
      buffer = [];
    } else if (currentHeading !== null) {
      buffer.push(line);
    }
  }
  flush();
  return sections;
}

export function parseFrontmatterMarkdown(raw: string): FrontmatterParseResult {
  const normalized = raw.replaceAll('\r\n', '\n');
  if (!normalized.startsWith('---\n')) {
    return { ok: false, error: 'Missing opening YAML frontmatter delimiter (---)' };
  }
  const endIndex = normalized.indexOf('\n---', 4);
  if (endIndex === -1) {
    return { ok: false, error: 'Missing closing YAML frontmatter delimiter (---)' };
  }
  const afterClose = normalized.slice(endIndex + 4);
  if (afterClose.length > 0 && !afterClose.startsWith('\n')) {
    return { ok: false, error: 'Invalid closing YAML frontmatter delimiter' };
  }
  const yamlSource = normalized.slice(4, endIndex);
  let parsed: unknown;
  try {
    parsed = parseYaml(yamlSource);
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Failed to parse YAML frontmatter',
    };
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, error: 'YAML frontmatter must be a mapping object' };
  }
  const body = afterClose.startsWith('\n') ? afterClose.slice(1).trim() : '';
  return {
    ok: true,
    frontmatter: parsed as Record<string, unknown>,
    sections: extractSections(body),
    body,
  };
}

export function resolveExecutionTier(
  suite: AssizeSuite,
  tasks: TaskDocument[],
): 'worker' | 'sandbox' {
  if (suite.executionTier === 'worker') {
    return 'worker';
  }
  if (suite.executionTier === 'sandbox') {
    return 'sandbox';
  }
  const needsSandboxDriver = suite.drivers.some(
    (d) => d.type === 'command' || d.type === 'cli-harness',
  );
  if (needsSandboxDriver) {
    return 'sandbox';
  }
  const needsSandboxArm = suite.arms.some((arm) => {
    if (arm.type === 'cli' || arm.type === 'library') {
      return true;
    }
    if (arm.mcp?.transport === 'stdio') {
      return true;
    }
    return (arm.overlays ?? []).some(
      (overlay) =>
        Boolean(overlay.cliPackage) ||
        Boolean(overlay.cliBin) ||
        Boolean(overlay.libraryPackages?.length) ||
        overlay.mcp?.transport === 'stdio',
    );
  });
  if (needsSandboxArm) {
    return 'sandbox';
  }
  const needsSandboxTask = tasks.some(
    (task) =>
      Boolean(task.workspace) || task.assertions.some((assertion) => assertion.type === 'command'),
  );
  return needsSandboxTask ? 'sandbox' : 'worker';
}

export function detectCustomEndpoints(suite: AssizeSuite): string[] {
  const urls = new Set<string>();
  for (const driver of suite.drivers) {
    if ('baseURL' in driver && driver.baseURL) {
      urls.add(driver.baseURL);
    }
  }
  for (const arm of suite.arms) {
    if (arm.baseURL) {
      urls.add(arm.baseURL);
    }
  }
  for (const judge of suite.judges ?? []) {
    if (judge.baseURL) {
      urls.add(judge.baseURL);
    }
  }
  return [...urls].toSorted();
}
