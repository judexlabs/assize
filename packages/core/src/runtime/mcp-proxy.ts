import { assertSafeExternalUrl, type TraceEvent } from '@judexlabs/assize-protocol';

export interface McpJsonRpcTransport {
  request: (method: string, params?: Record<string, unknown>) => Promise<unknown>;
}

export interface McpToolDescriptor {
  name: string;
  description?: string;
  inputSchema?: {
    type?: string;
    required?: string[];
    properties?: Record<string, unknown>;
  };
}

export interface McpProxyStats {
  discoveries: number;
  calls: number;
  schemaErrors: number;
  bytesReturned: number;
  totalLatencyMs: number;
}

export interface McpTelemetryProxy {
  listTools: () => Promise<McpToolDescriptor[]>;
  callTool: (
    name: string,
    args: Record<string, unknown>,
    turn?: number,
  ) => Promise<{ ok: boolean; result?: unknown; schemaError?: string }>;
  getStats: () => McpProxyStats;
}

const textEncoder = new TextEncoder();

function jsonByteLength(value: unknown): number {
  return textEncoder.encode(JSON.stringify(value ?? null)).byteLength;
}

export function createHttpMcpTransport(
  url: string,
  fetchImpl: typeof fetch = fetch,
  headers?: Record<string, string>,
): McpJsonRpcTransport {
  let reqId = 0;
  return {
    request: async (method, params) => {
      const safeUrl = assertSafeExternalUrl(url);
      reqId += 1;
      const response = await fetchImpl(safeUrl.toString(), {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...headers,
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: reqId, method, params: params ?? {} }),
      });
      if (!response.ok) {
        throw new Error(`MCP HTTP transport failed with status ${response.status}`);
      }
      const payload = (await response.json()) as {
        result?: unknown;
        error?: { message?: string };
      };
      if (payload.error) {
        throw new Error(payload.error.message ?? 'MCP JSON-RPC error');
      }
      return payload.result;
    },
  };
}

export function createMcpTelemetryProxy(
  transport: McpJsonRpcTransport,
  onEvent: (event: TraceEvent) => void,
): McpTelemetryProxy {
  let seq = 0;
  let toolsCache: Map<string, McpToolDescriptor> | null = null;
  const stats: McpProxyStats = {
    discoveries: 0,
    calls: 0,
    schemaErrors: 0,
    bytesReturned: 0,
    totalLatencyMs: 0,
  };

  const emit = (partial: Omit<TraceEvent, 'seq' | 'timestamp'>) => {
    seq += 1;
    onEvent({
      ...partial,
      seq,
      timestamp: new Date().toISOString(),
    });
  };

  const listTools = async (): Promise<McpToolDescriptor[]> => {
    const start = performance.now();
    const raw = (await transport.request('tools/list')) as { tools?: McpToolDescriptor[] };
    const latencyMs = Math.max(0, performance.now() - start);
    const tools = Array.isArray(raw?.tools) ? raw.tools : [];
    const bytes = jsonByteLength(tools);
    toolsCache = new Map(tools.map((t) => [t.name, t]));
    stats.discoveries += 1;
    stats.bytesReturned += bytes;
    stats.totalLatencyMs += latencyMs;
    emit({ type: 'tool_discover', turn: 0, bytes, latencyMs, result: tools.map((t) => t.name) });
    return tools;
  };

  const callTool = async (
    name: string,
    args: Record<string, unknown>,
    turn = 1,
  ): Promise<{ ok: boolean; result?: unknown; schemaError?: string }> => {
    if (!toolsCache) {
      await listTools();
    }
    stats.calls += 1;
    const descriptor = toolsCache?.get(name);
    if (!descriptor) {
      const schemaError = `Unknown MCP tool: ${name}`;
      stats.schemaErrors += 1;
      emit({ type: 'tool_call', turn, toolName: name, args, schemaError });
      return { ok: false, schemaError };
    }
    const required = descriptor.inputSchema?.required ?? [];
    const missing = required.filter((key) => !(key in args) || args[key] === undefined);
    if (missing.length > 0) {
      const schemaError = `Missing required argument(s) for ${name}: ${missing.join(', ')}`;
      stats.schemaErrors += 1;
      emit({ type: 'tool_call', turn, toolName: name, args, schemaError });
      return { ok: false, schemaError };
    }

    emit({ type: 'tool_call', turn, toolName: name, args });
    const start = performance.now();
    const result = await transport.request('tools/call', { name, arguments: args });
    const latencyMs = Math.max(0, performance.now() - start);
    const bytes = jsonByteLength(result);
    stats.bytesReturned += bytes;
    stats.totalLatencyMs += latencyMs;
    emit({ type: 'tool_result', turn, toolName: name, result, bytes, latencyMs });
    return { ok: true, result };
  };

  return {
    listTools,
    callTool,
    getStats: () => ({ ...stats }),
  };
}
