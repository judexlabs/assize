import { spawn } from 'node:child_process';
import http from 'node:http';
import readline from 'node:readline';

export interface McpShimOptions {
  argv: string[];
  cwd?: string;
  env?: Record<string, string>;
  port?: number;
  host?: string;
}

export interface McpShimHandle {
  baseUrl: string;
  port: number;
  getTelemetry: () => { calls: number; errors: number; bytesReturned: number };
  close: () => Promise<void>;
}

interface PendingRequest {
  resolve: (value: string) => void;
  reject: (err: Error) => void;
  timer: NodeJS.Timeout;
}

export async function startMcpShim(options: McpShimOptions): Promise<McpShimHandle> {
  const cmd = options.argv[0];
  if (!cmd) {
    throw new Error('startMcpShim requires a non-empty argv array');
  }
  const child = spawn(cmd, options.argv.slice(1), {
    cwd: options.cwd,
    env: { ...process.env, ...options.env },
    stdio: ['pipe', 'pipe', 'pipe'],
  });

  const pending = new Map<string, PendingRequest>();
  const telemetry = { calls: 0, errors: 0, bytesReturned: 0 };
  let nextSeq = 0;

  const rl = readline.createInterface({ input: child.stdout });
  rl.on('line', (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    telemetry.bytesReturned += Buffer.byteLength(trimmed, 'utf8');
    let idKey: string | null = null;
    try {
      const parsed = JSON.parse(trimmed) as { id?: string | number };
      if (parsed.id !== undefined) {
        idKey = String(parsed.id);
      }
    } catch {
      return;
    }
    if (!idKey) return;
    const entry = pending.get(idKey);
    if (!entry) return;
    clearTimeout(entry.timer);
    pending.delete(idKey);
    entry.resolve(trimmed);
  });

  const rejectAll = (err: Error) => {
    for (const entry of pending.values()) {
      clearTimeout(entry.timer);
      entry.reject(err);
    }
    pending.clear();
  };

  child.on('exit', (code) => {
    rejectAll(new Error(`stdio MCP child exited with code ${code ?? 'null'}`));
  });
  child.on('error', (err) => {
    rejectAll(err);
  });

  const server = http.createServer((req, res) => {
    const url = req.url ?? '/';
    if (req.method === 'GET' && url === '/health') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
      return;
    }
    if (req.method === 'GET' && url === '/telemetry') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(telemetry));
      return;
    }
    if (req.method === 'POST' && url === '/rpc') {
      let body = '';
      req.on('data', (chunk: Buffer) => {
        body += chunk.toString('utf8');
      });
      req.on('end', () => {
        let parsed: Record<string, unknown>;
        try {
          parsed = JSON.parse(body) as Record<string, unknown>;
        } catch {
          telemetry.errors += 1;
          res.writeHead(400, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ error: 'Invalid JSON body' }));
          return;
        }
        nextSeq += 1;
        const rawId = parsed['id'];
        const rpcId =
          typeof rawId === 'string' || typeof rawId === 'number' ? String(rawId) : String(nextSeq);
        const outbound = JSON.stringify({
          ...parsed,
          id: typeof rawId === 'string' || typeof rawId === 'number' ? rawId : nextSeq,
        });
        telemetry.calls += 1;

        const timer = setTimeout(() => {
          pending.delete(rpcId);
          telemetry.errors += 1;
          res.writeHead(504, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ error: 'stdio MCP timeout' }));
        }, 30_000);

        pending.set(rpcId, {
          timer,
          resolve: (replyLine) => {
            res.writeHead(200, { 'content-type': 'application/json' });
            res.end(replyLine);
          },
          reject: (err) => {
            telemetry.errors += 1;
            res.writeHead(502, { 'content-type': 'application/json' });
            res.end(JSON.stringify({ error: err.message }));
          },
        });
        child.stdin.write(`${outbound}\n`);
      });
      return;
    }
    res.writeHead(404, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: 'Not found' }));
  });

  const host = options.host ?? '127.0.0.1';
  const port = options.port ?? 0;
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => resolve());
  });
  const address = server.address();
  const actualPort = typeof address === 'object' && address ? address.port : port;

  return {
    baseUrl: `http://${host}:${actualPort}`,
    port: actualPort,
    getTelemetry: () => ({ ...telemetry }),
    close: async () => {
      rejectAll(new Error('Shim closing'));
      rl.close();
      child.kill('SIGTERM');
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
      });
    },
  };
}
