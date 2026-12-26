import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vite-plus/test';
import { runCli } from '../cli.ts';
import { executeMcpTool, resolveWorkspacePath } from './tools.ts';

describe('local stdio MCP tools and workspace jail', () => {
  it('blocks path traversal outside workspace root', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'assize-jail-'));
    try {
      expect(() => resolveWorkspacePath(tmp, '../outside.txt')).toThrow(/escapes workspace/);
      expect(() => resolveWorkspacePath(tmp, '/etc/passwd')).toThrow(/escapes workspace/);
      expect(resolveWorkspacePath(tmp, 'evals/assize.yaml')).toBe(
        path.join(path.resolve(tmp), 'evals/assize.yaml'),
      );
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('executes all 8 MCP tools and wraps untrusted trial content with Spotlighting', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'assize-mcp-'));
    try {
      const suiteDir = path.join(tmp, 'evals');
      const bundleDir = path.join(tmp, 'bundle');
      await runCli(['init', '--dir', suiteDir, '--template', 'writing'], {
        stdout: () => {},
        stderr: () => {},
      });

      const valRes = await executeMcpTool(tmp, 'assize_validate_suite', { suitePath: 'evals' });
      expect(valRes.ok).toBe(true);

      const runRes = await executeMcpTool(tmp, 'assize_run_eval', {
        suitePath: 'evals',
        outDir: 'bundle',
        fakeDriver: true,
      });
      expect(runRes.ok).toBe(true);
      expect(fs.existsSync(path.join(bundleDir, 'bundle.json'))).toBe(true);

      const gradeRes = await executeMcpTool(tmp, 'assize_grade_bundle', { bundlePath: 'bundle' });
      expect(gradeRes.ok).toBe(true);

      const cmpRes = await executeMcpTool(tmp, 'assize_compare_runs', { bundlePath: 'bundle' });
      expect(cmpRes.ok).toBe(true);

      const bundle = JSON.parse(fs.readFileSync(path.join(bundleDir, 'bundle.json'), 'utf8')) as {
        trials: Array<{ trialId: string }>;
      };
      const trialId = bundle.trials[0]?.trialId ?? '';
      const inspectRes = await executeMcpTool(tmp, 'assize_inspect_trial', {
        bundlePath: 'bundle',
        trialId,
      });
      expect(inspectRes.ok).toBe(true);
      expect(JSON.stringify(inspectRes)).toContain('ASSIZE_UNTRUSTED_');
      expect(JSON.stringify(inspectRes)).toContain('untrusted_external_data');

      const incRes = await executeMcpTool(tmp, 'assize_list_inconclusive', {
        bundlePath: 'bundle',
      });
      expect(incRes.ok).toBe(true);

      const verifyRes = await executeMcpTool(tmp, 'assize_verify_bundle', { bundlePath: 'bundle' });
      expect(verifyRes.ok).toBe(true);

      const explainRes = await executeMcpTool(tmp, 'assize_explain_metric', {
        metric: 'pass_pow_k',
      });
      expect(explainRes.ok).toBe(true);
      expect(JSON.stringify(explainRes)).toContain('Pass^k');
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
