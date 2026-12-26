import { generateEd25519KeyPair } from '@judexlabs/assize-core';
import type { AssizeSuite, TaskDocument } from '@judexlabs/assize-protocol';
import { describe, expect, it } from 'vite-plus/test';
import { runDailyMaintenance } from './cron.ts';
import { intersectPlatformEgress } from './egress.ts';
import { assertNoSecretEnv, runTierBTrial, type SandboxHandle } from './sandbox-runner.ts';
import { executeEvalRun } from './workflow.ts';

describe('Tier A/B runners, egress policy, workflow, and cron', () => {
  it('intersects egress against platform allowlist and rejects arbitrary/SSRF targets', () => {
    const res = intersectPlatformEgress([
      'registry.npmjs.org',
      'https://api.openai.com/v1',
      'evil.example.com',
      'http://169.254.169.254/latest/meta-data/',
    ]);
    expect(res.allowed).toEqual(['registry.npmjs.org', 'api.openai.com']);
    expect(res.blocked).toEqual(['evil.example.com', 'http://169.254.169.254/latest/meta-data/']);
  });

  it('forbids secret env vars in Sandbox, boots assize-mcp-shim, and destroys verified containers', async () => {
    expect(() => assertNoSecretEnv({ OPENAI_API_KEY: 'nope' })).toThrow(/Forbidden secret/);

    const calls: string[] = [];
    let destroyed = false;
    const fakeSandbox: SandboxHandle = {
      exec: (argv) => {
        calls.push(argv.join(' '));
        return Promise.resolve({
          output: () => Promise.resolve({ stdout: 'ok', stderr: '', exitCode: 0 }),
          waitForExit: () => Promise.resolve({ exitCode: 0 }),
          waitForPort: (port) => {
            calls.push(`waitForPort:${port}`);
            return Promise.resolve();
          },
          kill: () => {
            calls.push('kill');
            return Promise.resolve();
          },
        });
      },
      writeFile: () => Promise.resolve(),
      readFile: () => Promise.resolve(''),
      destroy: () => {
        destroyed = true;
        return Promise.resolve();
      },
    };

    const res = await runTierBTrial({
      sandbox: fakeSandbox,
      mode: 'verified',
      arm: {
        id: 'stdio-mcp',
        type: 'mcp',
        mcp: { transport: 'stdio', command: ['node', 'server.js'] },
      },
      command: ['/bin/bash', '-lc', 'echo ok'],
      outboundToken: 'run1.t1.9999.sig',
    });

    expect(res.shimStarted).toBe(true);
    expect(res.exitCode).toBe(0);
    expect(destroyed).toBe(true);
    expect(calls.some((c) => c.startsWith('assize-mcp-shim --port'))).toBe(true);
    expect(calls).toContain('waitForPort:18790');
  });

  it('halts cleanly on billing 402, downgrades custom baseURL, and always wipes key vault', async () => {
    const keys = await generateEd25519KeyPair();
    let wiped = false;
    const suite: AssizeSuite = {
      schemaVersion: '1.0',
      name: 'cloud-test',
      mode: 'verified',
      executionTier: 'worker',
      primaryObjective: 'gate_pass_rate',
      trials: 1,
      drivers: [
        {
          id: 'd1',
          type: 'builtin-loop',
          provider: 'openai-compatible',
          model: 'm1',
          baseURL: 'https://custom.example.com/v1',
        },
      ],
      arms: [{ id: 'baseline', type: 'baseline' }],
      egress: [],
      readOnlyPaths: [],
      budgets: {
        maxBudgetUsd: 10,
        maxTotalTokens: 100_000,
        maxSandboxMinutes: 5,
        maxTurnsPerTrial: 5,
      },
      tasksDir: 'tasks',
      rubricsDir: 'rubrics',
    };
    const tasks: TaskDocument[] = [
      {
        id: 't1',
        category: 'c',
        rubrics: [],
        readOnlyPaths: [],
        assertions: [],
        inputs: {},
        prompt: 'p1',
      },
      {
        id: 't2',
        category: 'c',
        rubrics: [],
        readOnlyPaths: [],
        assertions: [],
        inputs: {},
        prompt: 'p2',
      },
    ];

    const result = await executeEvalRun(
      {
        runId: 'run-1',
        bundleId: 'bnd-1',
        ownerId: 'u1',
        suite,
        tasks,
        suiteHash: 'a'.repeat(64),
        taskHash: 'b'.repeat(64),
        rubricHash: 'c'.repeat(64),
        resolvedTier: 'worker',
        billingMode: 'credits',
        privateKeyPkcs8Base64: keys.privateKeyPkcs8Base64,
        keyId: 'k1',
      },
      {
        executeTrial: () =>
          Promise.resolve({
            status: 'COMPLETED',
            outputText: 'done',
            events: [],
            inputTokens: 10,
            outputTokens: 10,
            costUsd: 0.05,
            contextTokenTax: 0,
          }),
        deductCredits: () =>
          Promise.resolve({
            ok: false,
            insufficientCredits: true,
            status: 402,
            message: 'INSUFFICIENT_CREDITS',
          }),
        wipeKeyVault: () => {
          wiped = true;
          return Promise.resolve();
        },
      },
    );

    expect(wiped).toBe(true);
    expect(result.bundle.status).toBe('BUDGET_HALTED');
    expect(result.bundle.haltReason).toBe('INSUFFICIENT_CREDITS');
    expect(result.bundle.verificationTier).toBe('CLOUD_EXECUTED_CUSTOM_ENDPOINT');
    expect(result.bundle.trials).toHaveLength(1);
    expect(result.attestation?.payload.verificationTier).toBe('CLOUD_EXECUTED_CUSTOM_ENDPOINT');
  });

  it('prunes expired dev and unindexed verified bundles while keeping indexed bundles', async () => {
    const deleted: string[] = [];
    const res = await runDailyMaintenance(
      {
        listBundles: () =>
          Promise.resolve([
            {
              bundleId: 'dev-old',
              mode: 'dev',
              indexed: false,
              createdAt: '2026-11-01T00:00:00.000Z',
            },
            {
              bundleId: 'dev-fresh',
              mode: 'dev',
              indexed: false,
              createdAt: '2026-12-20T00:00:00.000Z',
            },
            {
              bundleId: 'ver-old',
              mode: 'verified',
              indexed: false,
              createdAt: '2025-11-01T00:00:00.000Z',
            },
            {
              bundleId: 'ver-indexed',
              mode: 'verified',
              indexed: true,
              createdAt: '2024-01-01T00:00:00.000Z',
            },
          ]),
        deleteBundle: (id) => {
          deleted.push(id);
          return Promise.resolve();
        },
        pruneStaleState: () => Promise.resolve(3),
      },
      '2026-12-26T00:00:00.000Z',
    );
    expect(deleted).toEqual(['dev-old', 'ver-old']);
    expect(res.prunedStateRows).toBe(3);
  });
});
