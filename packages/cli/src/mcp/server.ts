import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { executeMcpTool, MCP_TOOL_NAMES } from './tools.ts';

const TOOL_DESCRIPTIONS: Record<(typeof MCP_TOOL_NAMES)[number], string> = {
  assize_validate_suite: 'Validate a declarative Assize evaluation suite directory.',
  assize_run_eval: 'Run a local Assize ablation suite and produce an immutable Trace Bundle.',
  assize_grade_bundle: 'Re-grade an existing Trace Bundle offline.',
  assize_compare_runs: 'Compute paired significance, attribution, and ROI comparison.',
  assize_inspect_trial: 'Inspect one trial trajectory/artifact wrapped in Spotlighting delimiters.',
  assize_list_inconclusive: 'List INCONCLUSIVE trials awaiting Tier 3 human calibration.',
  assize_verify_bundle: 'Verify manifest.sha256 integrity and verification tier of a bundle.',
  assize_explain_metric: 'Explain Assize statistical metrics and common misreadings.',
};

export async function startStdioMcpServer(workspaceRoot: string): Promise<void> {
  const server = new Server({ name: 'assize', version: '0.1.0' }, { capabilities: { tools: {} } });

  server.setRequestHandler(ListToolsRequestSchema, () => ({
    tools: MCP_TOOL_NAMES.map((name) => ({
      name,
      description: TOOL_DESCRIPTIONS[name],
      inputSchema: { type: 'object', additionalProperties: true },
    })),
  }));

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const args = (request.params.arguments ?? {}) as Record<string, unknown>;
    const result = await executeMcpTool(workspaceRoot, request.params.name, args);
    return {
      isError: !result.ok,
      content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
    };
  });

  const transport = new StdioServerTransport();
  await server.connect(transport);
}
