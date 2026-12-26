import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadSuiteFromFiles, scanSecretPatterns } from '../packages/protocol/dist/index.js';

const SKIP_DIRS = new Set(['.git', 'node_modules', 'dist', '.tanstack', '.wrangler', '.worktrees']);
const BINARY_EXT = /\.(woff2?|png|jpe?g|webp|ico|gif)$/i;
const EXPECTED_VERSION = '0.1.0';

function buildForbiddenTokens() {
  return [
    ['cu', 'ria'].join(''),
    ['id.', 'judexlabs.com'].join(''),
    ['inquest-', 'private'].join(''),
    ['/', 'Users', '/'].join(''),
    ['/', 'home', '/'].join(''),
  ];
}

function collectFiles(rootDir, currentDir = rootDir, out = []) {
  for (const entry of fs.readdirSync(currentDir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const full = path.join(currentDir, entry.name);
    const rel = path.relative(rootDir, full).replaceAll('\\', '/');
    if (rel === 'docs/superpowers' || rel.startsWith('docs/superpowers/')) continue;
    if (entry.isDirectory()) {
      collectFiles(rootDir, full, out);
    } else if (entry.isFile() && !BINARY_EXT.test(entry.name)) {
      out.push({ full, rel });
    }
  }
  return out;
}

function readSuiteFiles(dir) {
  const files = {};
  const walk = (curr) => {
    for (const entry of fs.readdirSync(curr, { withFileTypes: true })) {
      const full = path.join(curr, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.isFile()) {
        const rel = path.relative(dir, full).replaceAll('\\', '/');
        files[rel] = fs.readFileSync(full, 'utf8');
      }
    }
  };
  walk(dir);
  return files;
}

export async function runHygieneChecks(repoRoot) {
  const errors = [];
  const forbidden = buildForbiddenTokens();
  const relDepToken = ['file:', '..', '/'].join('');
  const files = collectFiles(repoRoot);

  for (const file of files) {
    const content = fs.readFileSync(file.full, 'utf8');
    const lower = content.toLowerCase();
    for (const token of forbidden) {
      if (lower.includes(token.toLowerCase())) {
        errors.push(`Forbidden token "${token}" in ${file.rel}`);
      }
    }
    if (
      (file.rel.endsWith('package.json') || file.rel === 'pnpm-workspace.yaml') &&
      content.includes(relDepToken)
    ) {
      errors.push(`Forbidden relative parent dependency in ${file.rel}`);
    }
    if (!file.rel.endsWith('pnpm-lock.yaml')) {
      for (const hit of scanSecretPatterns(content)) {
        errors.push(`Secret pattern "${hit.rule}" in ${file.rel}`);
      }
    }
    if (/^packages\/(protocol|sdk|core)\/src\//.test(file.rel) && /['"]node:/.test(content)) {
      errors.push(`Forbidden node:* import in neutral package ${file.rel}`);
    }
  }

  const versionPaths = [
    'package.json',
    'packages/protocol/package.json',
    'packages/sdk/package.json',
    'packages/core/package.json',
    'packages/cli/package.json',
    'apps/web/package.json',
    'plugins/assize/.claude-plugin/plugin.json',
    'plugins/assize/.codex-plugin/plugin.json',
    'plugins/assize/.antigravity-plugin/plugin.json',
  ];
  for (const relPath of versionPaths) {
    const full = path.join(repoRoot, relPath);
    if (!fs.existsSync(full)) {
      errors.push(`Missing manifest ${relPath}`);
      continue;
    }
    const pkg = JSON.parse(fs.readFileSync(full, 'utf8'));
    if (pkg.version !== EXPECTED_VERSION) {
      errors.push(`Expected version ${EXPECTED_VERSION} in ${relPath}, got ${pkg.version}`);
    }
  }

  const rulesPath = path.join(repoRoot, 'plugins/assize/rules/AGENTS.md');
  if (!fs.existsSync(rulesPath)) {
    errors.push('Missing plugins/assize/rules/AGENTS.md');
  } else {
    const lines = fs.readFileSync(rulesPath, 'utf8').trimEnd().split('\n');
    if (lines.length > 12) {
      errors.push(`plugins/assize/rules/AGENTS.md has ${lines.length} lines (max 12)`);
    }
  }

  const expectedSuites = [
    { name: 'writing-anti-slop-skill', tier: 'worker' },
    { name: 'cli-vs-mcp-tool-ablation', tier: 'sandbox' },
    { name: 'library-agent-readiness', tier: 'sandbox' },
  ];
  for (const expected of expectedSuites) {
    const suiteDir = path.join(repoRoot, 'suites', expected.name);
    if (!fs.existsSync(suiteDir)) {
      errors.push(`Missing suite directory suites/${expected.name}`);
      continue;
    }
    const suiteFiles = readSuiteFiles(suiteDir);
    const loaded = await loadSuiteFromFiles(suiteFiles);
    if (!loaded.ok) {
      errors.push(`Suite ${expected.name} failed validation: ${JSON.stringify(loaded.errors)}`);
      continue;
    }
    if (loaded.tasks.length < 12) {
      errors.push(`Suite ${expected.name} has ${loaded.tasks.length} tasks (expected >= 12)`);
    }
    if (loaded.resolvedTier !== expected.tier) {
      errors.push(
        `Suite ${expected.name} resolved tier ${loaded.resolvedTier} (expected ${expected.tier})`,
      );
    }
    for (const task of loaded.tasks) {
      for (const assertion of task.assertions) {
        if (assertion.type !== 'citation_snapshot') continue;
        for (const source of assertion.sources) {
          const fixtureText = suiteFiles[source.path];
          if (fixtureText === undefined) {
            errors.push(`Missing fixture ${source.path} in ${expected.name}/${task.id}`);
            continue;
          }
          const actualSha = crypto.createHash('sha256').update(fixtureText, 'utf8').digest('hex');
          if (actualSha !== source.sha256) {
            errors.push(`SHA-256 mismatch for ${source.path} in ${expected.name}/${task.id}`);
          }
        }
      }
    }
  }

  return { ok: errors.length === 0, errors };
}

const isDirectRun =
  process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isDirectRun) {
  const result = await runHygieneChecks(process.cwd());
  if (!result.ok) {
    for (const err of result.errors) {
      console.error(`FAIL: ${err}`);
    }
    process.exit(1);
  }
  console.log('PASS: All Assize hygiene, version, manifest, and suite checks passed.');
}
