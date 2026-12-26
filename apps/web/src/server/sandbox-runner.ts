import type { ArmConfig, RunMode, TraceEvent } from '@judexlabs/assize-protocol';

export interface SandboxProcessHandle {
  output: () => Promise<{ stdout: string; stderr: string; exitCode: number }>;
  waitForExit: () => Promise<{ exitCode: number }>;
  waitForPort: (port: number, opts?: { timeoutMs?: number }) => Promise<void>;
  kill: (signal?: string) => Promise<void>;
}

export interface SandboxHandle {
  exec: (
    argv: string[],
    opts?: { cwd?: string; env?: Record<string, string>; timeoutMs?: number },
  ) => Promise<SandboxProcessHandle>;
  writeFile: (path: string, content: string) => Promise<void>;
  readFile: (path: string) => Promise<string>;
  destroy: () => Promise<void>;
}

export interface TierBTrialInput {
  sandbox: SandboxHandle;
  mode: RunMode;
  arm: ArmConfig;
  command: string[];
  cwd?: string;
  env?: Record<string, string>;
  outboundToken?: string;
  outboundProxyUrl?: string;
  shimPort?: number;
  timeoutMs?: number;
  lockfileSha256?: string;
  loadCachedTarball?: (sha256: string) => Promise<string | null>;
}

export interface TierBTrialResult {
  exitCode: number;
  stdout: string;
  stderr: string;
  events: TraceEvent[];
  shimStarted: boolean;
  cacheHit: boolean;
}

const FORBIDDEN_SECRET_ENV_PATTERN = /(?:API_KEY|SECRET|PASSWORD|PRIVATE_KEY|ACCESS_TOKEN)$/i;

export function assertNoSecretEnv(env: Record<string, string>): void {
  for (const key of Object.keys(env)) {
    if (key === 'ASSIZE_OUTBOUND_TOKEN') {
      continue;
    }
    if (FORBIDDEN_SECRET_ENV_PATTERN.test(key)) {
      throw new Error(`Forbidden secret environment variable inside Sandbox: ${key}`);
    }
  }
}

export async function runTierBTrial(input: TierBTrialInput): Promise<TierBTrialResult> {
  const safeEnv: Record<string, string> = { ...input.env };
  assertNoSecretEnv(safeEnv);
  if (input.outboundToken) {
    safeEnv['ASSIZE_OUTBOUND_TOKEN'] = input.outboundToken;
  }
  if (input.outboundProxyUrl) {
    safeEnv['ASSIZE_OUTBOUND_PROXY_URL'] = input.outboundProxyUrl;
  }

  const events: TraceEvent[] = [];
  let seq = 0;
  let shimStarted = false;
  let cacheHit = false;
  let shimHandle: SandboxProcessHandle | null = null;

  try {
    if (input.lockfileSha256 && input.loadCachedTarball) {
      const cached = await input.loadCachedTarball(input.lockfileSha256);
      if (cached) {
        cacheHit = true;
        await input.sandbox.writeFile('/workspace/.assize-cache-key', input.lockfileSha256);
      }
    }

    if (input.arm.mcp?.transport === 'stdio' && input.arm.mcp.command?.length) {
      const port = input.shimPort ?? 18790;
      shimHandle = await input.sandbox.exec(
        ['assize-mcp-shim', '--port', String(port), '--', ...input.arm.mcp.command],
        {
          cwd: input.cwd ?? '/workspace',
          env: safeEnv,
        },
      );
      await shimHandle.waitForPort(port, { timeoutMs: 10_000 });
      shimStarted = true;
      seq += 1;
      events.push({
        type: 'tool_discover',
        seq,
        turn: 0,
        timestamp: new Date().toISOString(),
        message: `assize-mcp-shim listening on port ${port}`,
      });
    }

    const proc = await input.sandbox.exec(input.command, {
      cwd: input.cwd ?? '/workspace',
      env: safeEnv,
      timeoutMs: input.timeoutMs ?? 60_000,
    });
    const out = await proc.output();
    seq += 1;
    events.push({
      type: 'cli_exec',
      seq,
      turn: 1,
      timestamp: new Date().toISOString(),
      command: input.command,
      exitCode: out.exitCode,
      message: out.stderr || undefined,
    });

    return {
      exitCode: out.exitCode,
      stdout: out.stdout,
      stderr: out.stderr,
      events,
      shimStarted,
      cacheHit,
    };
  } finally {
    if (shimHandle) {
      try {
        await shimHandle.kill('SIGTERM');
      } catch (err) {
        seq += 1;
        events.push({
          type: 'error',
          seq,
          turn: 1,
          timestamp: new Date().toISOString(),
          message: err instanceof Error ? err.message : 'Failed to stop assize-mcp-shim',
        });
      }
    }
    if (input.mode === 'verified') {
      await input.sandbox.destroy();
    }
  }
}
