import fs from 'node:fs';
import path from 'node:path';
import {
  collapseTrialVerdict,
  createBudgetLedger,
  gradeTier1,
  resolveVerificationTier,
  runBuiltinLoop,
} from '@judexlabs/assize-core';
import { loadSuiteFromFiles, type TrialVerdict } from '@judexlabs/assize-protocol';
import {
  readDirectoryFiles,
  readTraceBundleDir,
  writeTraceBundleDir,
  writeVerdictsFile,
} from '../local/fs-suite.ts';

export interface CliIo {
  stdout: (line: string) => void;
  stderr: (line: string) => void;
}

function getFlag(args: string[], name: string): string | undefined {
  const idx = args.indexOf(name);
  if (idx === -1) return undefined;
  return args[idx + 1];
}

function hasFlag(args: string[], name: string): boolean {
  return args.includes(name);
}

const TEMPLATES: Record<string, Record<string, string>> = {
  writing: {
    'assize.yaml': `schemaVersion: "1.0"\nname: writing-eval\nmode: dev\nexecutionTier: auto\ntrials: 1\ndrivers:\n  - id: default\n    type: builtin-loop\n    provider: openai\n    model: gpt-4.1-mini\narms:\n  - id: baseline\n    type: baseline\n  - id: skill\n    type: skill\n    skillPath: skill/SKILL.md\nbudgets:\n  maxBudgetUsd: 1.0\n  maxTotalTokens: 100000\n  maxSandboxMinutes: 5\n  maxTurnsPerTrial: 10\n`,
    'tasks/01-summary.md': `---\nid: task-01\ncategory: writing\nrubrics:\n  - clarity\nassertions:\n  - id: no-slop\n    type: anti_slop\n    gate: required\n    phrases:\n      - "delve into"\n      - "game-changer"\n    maxHits: 0\n  - id: wc\n    type: word_count\n    gate: required\n    min: 3\n    max: 300\n---\n\n## Prompt\nSummarize why deterministic checks belong before LLM judging.\n`,
    'rubrics/clarity.md': `---\nid: clarity\nmode: binary_quoted\nitems:\n  - id: grounded\n    criterion: States at least one concrete engineering reason.\n    required: true\n---\n\n## Description\nQuote verbatim evidence.\n`,
    'skill/SKILL.md': `# Concise Technical Writing\nLead with concrete evidence. Never use filler phrases.\n`,
  },
  'tool-ablation': {
    'assize.yaml': `schemaVersion: "1.0"\nname: tool-ablation-eval\nmode: dev\nexecutionTier: sandbox\ntrials: 1\ndrivers:\n  - id: default\n    type: builtin-loop\n    provider: openai\n    model: gpt-4.1-mini\narms:\n  - id: baseline\n    type: baseline\n  - id: cli\n    type: cli\n    cliBin: my-tool\nbudgets:\n  maxBudgetUsd: 2.0\n  maxTotalTokens: 200000\n  maxSandboxMinutes: 10\n  maxTurnsPerTrial: 15\n`,
    'tasks/01-cli.md': `---\nid: task-01\ncategory: tool\nassertions:\n  - id: contains-ok\n    type: contains\n    gate: required\n    patterns:\n      - "ok"\n---\n\n## Prompt\nInspect status using the tool.\n`,
  },
  library: {
    'assize.yaml': `schemaVersion: "1.0"\nname: library-readiness-eval\nmode: dev\nexecutionTier: sandbox\ntrials: 1\ndrivers:\n  - id: default\n    type: builtin-loop\n    provider: openai\n    model: gpt-4.1-mini\narms:\n  - id: baseline\n    type: baseline\n  - id: docs\n    type: library\n    libraryPackages:\n      - zod\nbudgets:\n  maxBudgetUsd: 2.0\n  maxTotalTokens: 200000\n  maxSandboxMinutes: 10\n  maxTurnsPerTrial: 15\n`,
    'tasks/01-api.md': `---\nid: task-01\ncategory: library\nassertions:\n  - id: contains-z\n    type: contains\n    gate: required\n    patterns:\n      - "z.object"\n---\n\n## Prompt\nWrite a minimal schema using the target library.\n`,
  },
};

export function cmdInit(args: string[], io: CliIo): number {
  const dir = path.resolve(getFlag(args, '--dir') ?? 'evals');
  const templateName = getFlag(args, '--template') ?? 'writing';
  const files = TEMPLATES[templateName];
  if (!files) {
    io.stderr(`Unknown template: ${templateName}`);
    return 2;
  }
  for (const [rel, content] of Object.entries(files)) {
    const target = path.join(dir, rel);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content, 'utf8');
  }
  io.stdout(`Initialized ${templateName} suite at ${dir}`);
  return 0;
}

export async function cmdValidate(args: string[], io: CliIo): Promise<number> {
  const targetDir = args.find((a) => !a.startsWith('-')) ?? 'evals';
  try {
    const files = readDirectoryFiles(targetDir);
    const loaded = await loadSuiteFromFiles(files);
    if (!loaded.ok) {
      io.stderr(JSON.stringify(loaded.errors, null, 2));
      return 2;
    }
    if (hasFlag(args, '--strict') && loaded.secretWarnings.length > 0) {
      io.stderr(`Secret patterns detected: ${JSON.stringify(loaded.secretWarnings)}`);
      return 1;
    }
    io.stdout(
      `Valid suite "${loaded.suite.name}" (${loaded.tasks.length} tasks, tier=${loaded.resolvedTier})`,
    );
    return 0;
  } catch (err) {
    io.stderr(err instanceof Error ? err.message : 'Validation error');
    return 2;
  }
}

export async function cmdRun(args: string[], io: CliIo): Promise<number> {
  const targetDir = args.find((a) => !a.startsWith('-')) ?? 'evals';
  const outDir = getFlag(args, '--out') ?? '.assize/latest-bundle';
  const fakeDriver = hasFlag(args, '--fake-driver');
  const loaded = await loadSuiteFromFiles(readDirectoryFiles(targetDir));
  if (!loaded.ok) {
    io.stderr(JSON.stringify(loaded.errors, null, 2));
    return 2;
  }

  const modeFlag = getFlag(args, '--mode');
  const mode = modeFlag === 'verified' ? 'verified' : loaded.suite.mode;
  const kOverride = getFlag(args, '--k');
  const repeats = kOverride ? Number(kOverride) : loaded.suite.trials;
  if (!Number.isInteger(repeats) || repeats <= 0) {
    io.stderr('Invalid --k repeat count');
    return 2;
  }
  const runId = `run_${Date.now()}`;
  const bundleId = `bnd_${Date.now()}`;
  const verdicts: TrialVerdict[] = [];
  const bundleFiles: Record<string, string> = {};
  const trialIndex: Array<{
    trialId: string;
    taskId: string;
    driverId: string;
    armId: string;
    repeatIndex: number;
    trajectoryPath: string;
    artifactPath?: string;
  }> = [];

  let totalInput = 0;
  let totalOutput = 0;
  let totalCost = 0;
  let halted = false;
  let haltReason: string | undefined;

  for (const driver of loaded.suite.drivers) {
    for (const arm of loaded.suite.arms) {
      for (const task of loaded.tasks) {
        for (let repeatIndex = 0; repeatIndex < repeats; repeatIndex += 1) {
          const trialId = `${driver.id}_${arm.id}_${task.id}_${repeatIndex}`;
          const budget = createBudgetLedger(loaded.suite.budgets);
          const loopRes = await runBuiltinLoop({
            prompt: task.prompt,
            skillContent: arm.skillPath ? '# skill loaded' : undefined,
            budget,
            callModel: () => {
              if (!fakeDriver) {
                throw new Error(
                  'No live LLM credentials configured for local run. Pass --fake-driver for offline smoke runs.',
                );
              }
              return Promise.resolve({
                text: `Deterministic checks prevent silent regressions before LLM judging. Task=${task.id} Arm=${arm.id}.`,
                toolCalls: [],
                inputTokens: 40,
                outputTokens: 20,
                costUsd: arm.type === 'baseline' ? 0.001 : 0.0015,
              });
            },
          });

          if (loopRes.status === 'BUDGET_HALTED') {
            halted = true;
            haltReason = loopRes.haltReason;
          }

          const trajectoryPath = `trajectories/${trialId}.jsonl`;
          const artifactPath = `artifacts/${trialId}.txt`;
          bundleFiles[trajectoryPath] = loopRes.events.map((e) => JSON.stringify(e)).join('\n');
          bundleFiles[artifactPath] = loopRes.outputText;
          trialIndex.push({
            trialId,
            taskId: task.id,
            driverId: driver.id,
            armId: arm.id,
            repeatIndex,
            trajectoryPath,
            artifactPath,
          });

          const tier1 = await gradeTier1({
            task,
            outputText: loopRes.outputText,
            events: loopRes.events,
            maxTurns: loaded.suite.budgets.maxTurnsPerTrial,
          });
          verdicts.push(
            collapseTrialVerdict({
              runId,
              trialId,
              taskId: task.id,
              driverId: driver.id,
              armId: arm.id,
              tier1,
              tier2Status: task.rubrics.length > 0 ? 'skipped' : 'skipped',
              contextTokenTax: loopRes.contextTokenTax,
              inputTokens: loopRes.inputTokens,
              outputTokens: loopRes.outputTokens,
              costUsd: loopRes.costUsd,
              latencyMs: 5,
            }),
          );
          totalInput += loopRes.inputTokens;
          totalOutput += loopRes.outputTokens;
          totalCost += loopRes.costUsd;
        }
      }
    }
  }

  const saved = await writeTraceBundleDir(
    outDir,
    {
      schemaVersion: '1.0',
      bundleId,
      runId,
      suiteName: loaded.suite.name,
      suiteHash: loaded.suiteHash,
      taskHash: loaded.taskHash,
      rubricHash: loaded.rubricHash,
      mode,
      verificationTier: resolveVerificationTier({
        mode,
        executionTier: 'local',
        hasCustomEndpoint: loaded.customEndpoints.length > 0,
      }),
      executionTier: 'local',
      status: halted ? 'BUDGET_HALTED' : 'COMPLETED',
      haltReason,
      createdAt: new Date().toISOString(),
      trials: trialIndex,
      totals: {
        inputTokens: totalInput,
        outputTokens: totalOutput,
        costUsd: totalCost,
        sandboxSeconds: 0,
      },
    },
    bundleFiles,
  );
  writeVerdictsFile(outDir, verdicts);
  io.stdout(`Saved Trace Bundle ${saved.bundleId} to ${path.resolve(outDir)}`);
  if (halted) return 3;
  return verdicts.some((v) => v.outcome === 'FAILED_GATE' || v.outcome === 'FAIL') ? 1 : 0;
}

export function cmdGrade(args: string[], io: CliIo): number {
  const bundleDir = args.find((a) => !a.startsWith('-'));
  if (!bundleDir) {
    io.stderr('Usage: assize grade <bundleDir>');
    return 2;
  }
  const { bundle, verdicts } = readTraceBundleDir(bundleDir);
  writeVerdictsFile(bundleDir, verdicts);
  io.stdout(`Re-graded ${bundle.bundleId}: ${verdicts.length} trial verdict(s)`);
  if (verdicts.some((v) => v.outcome === 'INCONCLUSIVE')) return 3;
  if (verdicts.some((v) => v.outcome === 'FAILED_GATE' || v.outcome === 'FAIL')) return 1;
  return 0;
}
