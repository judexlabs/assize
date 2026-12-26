import { spawn } from 'node:child_process';
import { parseCliHarnessEvents, type DriverRunResult } from '@judexlabs/assize-core';
import type { CliHarnessKind } from '@judexlabs/assize-protocol';

export async function runLocalSubprocess(options: {
  argv: string[];
  cwd?: string;
  stdin?: string;
  timeoutMs?: number;
  env?: Record<string, string>;
}): Promise<{ exitCode: number; stdout: string; stderr: string }> {
  const cmd = options.argv[0];
  if (!cmd) {
    throw new Error('runLocalSubprocess requires a non-empty argv array');
  }
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, options.argv.slice(1), {
      cwd: options.cwd,
      env: { ...process.env, ...options.env },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill('SIGTERM');
    }, options.timeoutMs ?? 60_000);

    child.stdout.on('data', (chunk: Buffer) => {
      stdout += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8');
    });
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ exitCode: code ?? 1, stdout, stderr });
    });

    if (options.stdin !== undefined) {
      child.stdin.write(options.stdin);
    }
    child.stdin.end();
  });
}

export async function runLocalCliHarness(options: {
  harness: CliHarnessKind;
  command: string[];
  cwd?: string;
  prompt: string;
  timeoutMs?: number;
}): Promise<DriverRunResult> {
  const res = await runLocalSubprocess({
    argv: options.command,
    cwd: options.cwd,
    stdin: options.prompt,
    timeoutMs: options.timeoutMs,
  });
  const parsed = parseCliHarnessEvents(options.harness, res.stdout);
  return {
    status: res.exitCode === 0 ? 'COMPLETED' : 'FAILED',
    outputText: parsed.outputText || res.stdout.trim(),
    events: parsed.events,
    inputTokens: parsed.inputTokens,
    outputTokens: parsed.outputTokens,
    costUsd: 0,
    contextTokenTax: 0,
  };
}
