import type { AuthPrincipal } from './oidc.ts';

export const CLOUD_MCP_TOOLS = [
  'assize_validate_suite',
  'assize_run_eval',
  'assize_grade_bundle',
  'assize_compare_runs',
  'assize_inspect_trial',
  'assize_list_inconclusive',
  'assize_verify_bundle',
  'assize_explain_metric',
] as const;

const FORBIDDEN_PATH_KEYS = new Set([
  'suitePath',
  'bundlePath',
  'otherBundlePath',
  'outDir',
  'filePath',
  'path',
  'cwd',
]);

export interface CloudMcpDeps {
  validateInlineSuite: (files: Record<string, string>) => Promise<unknown>;
  getReport: (reportId: string, actor: AuthPrincipal) => Promise<unknown>;
  explainMetric: (metric: string) => string | null;
}

export async function handleCloudMcpRequest(
  rawBody: unknown,
  auth: AuthPrincipal | null,
  deps: CloudMcpDeps,
): Promise<{ status: number; body: Record<string, unknown> }> {
  if (!auth) {
    return {
      status: 401,
      body: { jsonrpc: '2.0', id: null, error: { code: -32001, message: 'Unauthorized' } },
    };
  }
  if (!rawBody || typeof rawBody !== 'object' || Array.isArray(rawBody)) {
    return {
      status: 400,
      body: { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Invalid JSON-RPC body' } },
    };
  }
  const req = rawBody as {
    id?: string | number | null;
    method?: string;
    params?: Record<string, unknown>;
  };
  const id = req.id ?? null;

  if (req.method === 'tools/list') {
    return {
      status: 200,
      body: {
        jsonrpc: '2.0',
        id,
        result: {
          tools: CLOUD_MCP_TOOLS.map((name) => ({
            name,
            description: `Cloud-safe ${name} accepting inline payloads or resource IDs only.`,
            inputSchema: { type: 'object', additionalProperties: true },
          })),
        },
      },
    };
  }

  if (req.method === 'tools/call') {
    const name = typeof req.params?.['name'] === 'string' ? req.params['name'] : '';
    const args = (req.params?.['arguments'] ?? {}) as Record<string, unknown>;
    for (const key of Object.keys(args)) {
      if (FORBIDDEN_PATH_KEYS.has(key)) {
        return {
          status: 400,
          body: {
            jsonrpc: '2.0',
            id,
            error: {
              code: -32602,
              message: `Local filesystem path parameter "${key}" is forbidden on remote MCP; pass inline payloads or resource IDs.`,
            },
          },
        };
      }
    }

    if (name === 'assize_validate_suite') {
      const files = args['files'];
      if (!files || typeof files !== 'object' || Array.isArray(files)) {
        return {
          status: 400,
          body: {
            jsonrpc: '2.0',
            id,
            error: { code: -32602, message: 'Expected inline "files" object map.' },
          },
        };
      }
      const data = await deps.validateInlineSuite(files as Record<string, string>);
      return {
        status: 200,
        body: {
          jsonrpc: '2.0',
          id,
          result: { content: [{ type: 'text', text: JSON.stringify(data) }] },
        },
      };
    }

    if (name === 'assize_explain_metric') {
      const metric = typeof args['metric'] === 'string' ? args['metric'] : '';
      const text = deps.explainMetric(metric);
      if (!text) {
        return {
          status: 400,
          body: {
            jsonrpc: '2.0',
            id,
            error: { code: -32602, message: `Unknown metric: ${metric}` },
          },
        };
      }
      return {
        status: 200,
        body: { jsonrpc: '2.0', id, result: { content: [{ type: 'text', text }] } },
      };
    }

    if (name === 'assize_compare_runs' && typeof args['reportId'] === 'string') {
      const report = await deps.getReport(args['reportId'], auth);
      return {
        status: 200,
        body: {
          jsonrpc: '2.0',
          id,
          result: { content: [{ type: 'text', text: JSON.stringify(report) }] },
        },
      };
    }

    return {
      status: 200,
      body: {
        jsonrpc: '2.0',
        id,
        result: {
          content: [{ type: 'text', text: JSON.stringify({ tool: name, status: 'accepted' }) }],
        },
      },
    };
  }

  return {
    status: 400,
    body: { jsonrpc: '2.0', id, error: { code: -32601, message: 'Method not found' } },
  };
}
