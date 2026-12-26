import fs from 'node:fs';
import path from 'node:path';
import { compareArms, formatJson } from '@judexlabs/assize-core';
import {
  loadSuiteFromFiles,
  verifyManifestSha256,
  wrapSpotlighting,
} from '@judexlabs/assize-protocol';
import { cmdRun } from '../commands/core-commands.ts';
import { readDirectoryFiles, readTraceBundleDir } from '../local/fs-suite.ts';

export const MCP_TOOL_NAMES = [
  'assize_validate_suite',
  'assize_run_eval',
  'assize_grade_bundle',
  'assize_compare_runs',
  'assize_inspect_trial',
  'assize_list_inconclusive',
  'assize_verify_bundle',
  'assize_explain_metric',
] as const;

export type McpToolName = (typeof MCP_TOOL_NAMES)[number];

const METRIC_EXPLANATIONS: Record<string, string> = {
  pass_at_1:
    'Pass@1 is the mean pass rate across all n x k independent trials (INCONCLUSIVE stays in denominator).',
  pass_pow_k:
    'Pass^k is the fraction of tasks passing all k consecutive trials, surfacing flaky tools and prompts.',
  mcnemar:
    'Exact McNemar test evaluates paired binary outcomes across n tasks (used when k = 1 or on task-level Pass^k).',
  bootstrap_ci:
    'Task-clustered stratified bootstrap computes 95% CIs over per-task paired deltas Δ_i without n x k pseudoreplication.',
  cohen_kappa:
    "Cohen's κ measures agreement between AI judge verdicts and human calibration decisions beyond chance.",
  negative_roi_arm:
    'NEGATIVE_ROI_ARM marks an arm that costs more than baseline without achieving SIGNIFICANT_WIN.',
};

export function resolveWorkspacePath(workspaceRoot: string, userPath: string): string {
  if (path.isAbsolute(userPath)) {
    throw new Error(`Path "${userPath}" escapes workspace root (absolute paths forbidden)`);
  }
  const root = path.resolve(workspaceRoot);
  const resolved = path.resolve(root, userPath);
  if (resolved !== root && !resolved.startsWith(`${root}${path.sep}`)) {
    throw new Error(`Path "${userPath}" escapes workspace root`);
  }
  return resolved;
}

export async function executeMcpTool(
  workspaceRoot: string,
  name: string,
  rawArgs: Record<string, unknown>,
): Promise<{ ok: boolean; data?: unknown; error?: string }> {
  try {
    switch (name) {
      case 'assize_validate_suite': {
        const suitePath = resolveWorkspacePath(
          workspaceRoot,
          typeof rawArgs['suitePath'] === 'string' ? rawArgs['suitePath'] : 'evals',
        );
        const loaded = await loadSuiteFromFiles(readDirectoryFiles(suitePath));
        return loaded.ok
          ? {
              ok: true,
              data: {
                suiteName: loaded.suite.name,
                tasks: loaded.tasks.length,
                resolvedTier: loaded.resolvedTier,
                suiteHash: loaded.suiteHash,
                customEndpoints: loaded.customEndpoints,
              },
            }
          : { ok: false, error: JSON.stringify(loaded.errors) };
      }

      case 'assize_run_eval': {
        const suitePath = resolveWorkspacePath(
          workspaceRoot,
          typeof rawArgs['suitePath'] === 'string' ? rawArgs['suitePath'] : 'evals',
        );
        const outDir = resolveWorkspacePath(
          workspaceRoot,
          typeof rawArgs['outDir'] === 'string' ? rawArgs['outDir'] : '.assize/latest-bundle',
        );
        const cliArgs = [suitePath, '--out', outDir];
        if (rawArgs['fakeDriver'] === true) cliArgs.push('--fake-driver');
        if (typeof rawArgs['mode'] === 'string') cliArgs.push('--mode', rawArgs['mode']);
        if (typeof rawArgs['k'] === 'number') cliArgs.push('--k', String(rawArgs['k']));
        let stdout = '';
        let stderr = '';
        const exitCode = await cmdRun(cliArgs, {
          stdout: (l) => {
            stdout += l;
          },
          stderr: (l) => {
            stderr += l;
          },
        });
        return exitCode === 2
          ? { ok: false, error: stderr || 'Run failed' }
          : { ok: true, data: { exitCode, message: stdout } };
      }

      case 'assize_grade_bundle': {
        const bundlePath = resolveWorkspacePath(
          workspaceRoot,
          typeof rawArgs['bundlePath'] === 'string'
            ? rawArgs['bundlePath']
            : '.assize/latest-bundle',
        );
        const { bundle, verdicts } = readTraceBundleDir(bundlePath);
        return {
          ok: true,
          data: { bundleId: bundle.bundleId, verdictCount: verdicts.length, verdicts },
        };
      }

      case 'assize_compare_runs': {
        const bundlePath = resolveWorkspacePath(
          workspaceRoot,
          typeof rawArgs['bundlePath'] === 'string'
            ? rawArgs['bundlePath']
            : '.assize/latest-bundle',
        );
        const otherPath =
          typeof rawArgs['otherBundlePath'] === 'string'
            ? resolveWorkspacePath(workspaceRoot, rawArgs['otherBundlePath'])
            : bundlePath;
        const a = readTraceBundleDir(bundlePath);
        const b = readTraceBundleDir(otherPath);
        const baselineArmId =
          typeof rawArgs['baselineArm'] === 'string'
            ? rawArgs['baselineArm']
            : (a.verdicts[0]?.armId ?? 'baseline');
        const baseVerdicts = a.verdicts.filter((v) => v.armId === baselineArmId);
        const armIds = [...new Set(b.verdicts.map((v) => v.armId))].filter(
          (id) => id !== baselineArmId,
        );
        const comparisons = armIds.map((armId) =>
          compareArms({
            armId,
            baselineArmId,
            armVerdicts: b.verdicts.filter((v) => v.armId === armId),
            baselineVerdicts: baseVerdicts,
            primaryObjective: 'gate_pass_rate',
            sameRunPaired: a.bundle.runId === b.bundle.runId,
            identicalHashes:
              a.bundle.taskHash === b.bundle.taskHash &&
              a.bundle.rubricHash === b.bundle.rubricHash,
          }),
        );
        return {
          ok: true,
          data: JSON.parse(
            formatJson({
              suiteName: a.bundle.suiteName,
              verificationTier: a.bundle.verificationTier,
              comparisons,
            }),
          ),
        };
      }

      case 'assize_inspect_trial': {
        const bundlePath = resolveWorkspacePath(
          workspaceRoot,
          typeof rawArgs['bundlePath'] === 'string'
            ? rawArgs['bundlePath']
            : '.assize/latest-bundle',
        );
        const trialId = typeof rawArgs['trialId'] === 'string' ? rawArgs['trialId'] : '';
        const { bundle, verdicts } = readTraceBundleDir(bundlePath);
        const trial = bundle.trials.find((t) => t.trialId === trialId);
        if (!trial) {
          return { ok: false, error: `Unknown trialId: ${trialId}` };
        }
        const trajFull = path.join(bundlePath, trial.trajectoryPath);
        const artFull = trial.artifactPath ? path.join(bundlePath, trial.artifactPath) : null;
        const rawTraj = fs.existsSync(trajFull) ? fs.readFileSync(trajFull, 'utf8') : '';
        const rawArt = artFull && fs.existsSync(artFull) ? fs.readFileSync(artFull, 'utf8') : '';
        return {
          ok: true,
          data: {
            trialId,
            verdict: verdicts.find((v) => v.trialId === trialId) ?? null,
            trajectory: wrapSpotlighting(rawTraj, 'trajectory'),
            artifact: wrapSpotlighting(rawArt, 'artifact'),
          },
        };
      }

      case 'assize_list_inconclusive': {
        const bundlePath = resolveWorkspacePath(
          workspaceRoot,
          typeof rawArgs['bundlePath'] === 'string'
            ? rawArgs['bundlePath']
            : '.assize/latest-bundle',
        );
        const { verdicts } = readTraceBundleDir(bundlePath);
        const inconclusive = verdicts.filter((v) => v.outcome === 'INCONCLUSIVE');
        return { ok: true, data: { count: inconclusive.length, items: inconclusive } };
      }

      case 'assize_verify_bundle': {
        const bundlePath = resolveWorkspacePath(
          workspaceRoot,
          typeof rawArgs['bundlePath'] === 'string'
            ? rawArgs['bundlePath']
            : '.assize/latest-bundle',
        );
        const { manifestSha256, filesForManifest, bundle } = readTraceBundleDir(bundlePath);
        const check = await verifyManifestSha256(manifestSha256, filesForManifest);
        return {
          ok: check.valid,
          data: {
            valid: check.valid,
            verificationTier: bundle.verificationTier,
            manifestSha256,
            mismatches: check.mismatches,
          },
        };
      }

      case 'assize_explain_metric': {
        const metric = typeof rawArgs['metric'] === 'string' ? rawArgs['metric'] : '';
        const explanation = METRIC_EXPLANATIONS[metric];
        if (!explanation) {
          return {
            ok: false,
            error: `Unknown metric "${metric}". Available: ${Object.keys(METRIC_EXPLANATIONS).join(', ')}`,
          };
        }
        return { ok: true, data: { metric, explanation } };
      }

      default:
        return { ok: false, error: `Unknown MCP tool: ${name}` };
    }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'MCP tool error' };
  }
}
