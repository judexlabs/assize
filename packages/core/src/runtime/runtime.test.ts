import type { TraceEvent } from '@judexlabs/assize-protocol';
import { describe, expect, it } from 'vite-plus/test';
import { createBudgetLedger } from './budget.ts';
import { parseCliHarnessEvents, runBuiltinLoop, runHttpDriver } from './drivers.ts';
import { createHttpMcpTransport, createMcpTelemetryProxy } from './mcp-proxy.ts';

describe('runtime budget guard, MCP proxy, and drivers', () => {
  it('halts cleanly when any hard budget limit is exceeded', () => {
    const ledger = createBudgetLedger({
      maxBudgetUsd: 0.05,
      maxTotalTokens: 1000,
      maxSandboxMinutes: 2,
      maxTurnsPerTrial: 3,
    });
    expect(ledger.recordTurn()).toBe(true);
    expect(ledger.recordTokens(400)).toBe(true);
    expect(ledger.recordCostUsd(0.06)).toBe(false);
    expect(ledger.isHalted()).toBe(true);
    expect(ledger.haltReason()).toBe('MAX_BUDGET_USD');

    const turnLedger = createBudgetLedger({
      maxBudgetUsd: 10,
      maxTotalTokens: 10000,
      maxSandboxMinutes: 5,
      maxTurnsPerTrial: 2,
    });
    expect(turnLedger.recordTurn()).toBe(true);
    expect(turnLedger.recordTurn()).toBe(true);
    expect(turnLedger.recordTurn()).toBe(false);
    expect(turnLedger.haltReason()).toBe('MAX_TURNS_PER_TRIAL');
  });

  it('tracks MCP discovery, byte tax, unknown tools, and missing required params', async () => {
    const events: TraceEvent[] = [];
    const proxy = createMcpTelemetryProxy(
      {
        request: (method, params) => {
          if (method === 'tools/list') {
            return Promise.resolve({
              tools: [
                {
                  name: 'search_cases',
                  description: 'Search cases',
                  inputSchema: { type: 'object', required: ['query'] },
                },
              ],
            });
          }
          return Promise.resolve({ echoed: params });
        },
      },
      (event) => events.push(event),
    );

    const tools = await proxy.listTools();
    expect(tools).toHaveLength(1);

    const unknown = await proxy.callTool('bogus_tool', { query: 'x' });
    expect(unknown.ok).toBe(false);
    expect(unknown.schemaError).toContain('Unknown MCP tool');

    const missingArg = await proxy.callTool('search_cases', {});
    expect(missingArg.ok).toBe(false);
    expect(missingArg.schemaError).toContain('query');

    const valid = await proxy.callTool('search_cases', { query: 'evals' });
    expect(valid.ok).toBe(true);
    expect(proxy.getStats().schemaErrors).toBe(2);
    expect(proxy.getStats().calls).toBe(3);
    expect(events.some((e) => e.type === 'tool_discover')).toBe(true);

    const ssrfTransport = createHttpMcpTransport('http://169.254.169.254/latest/meta-data/');
    await expect(ssrfTransport.request('tools/list')).rejects.toThrow(/Blocked SSRF/);
  });

  it('runs a multi-turn builtin loop with tool calls and blocks SSRF on http driver', async () => {
    const ledger = createBudgetLedger({
      maxBudgetUsd: 1,
      maxTotalTokens: 50_000,
      maxSandboxMinutes: 5,
      maxTurnsPerTrial: 5,
    });
    const proxy = createMcpTelemetryProxy(
      {
        request: (method) => {
          if (method === 'tools/list') {
            return Promise.resolve({
              tools: [{ name: 'lookup', inputSchema: { type: 'object', required: ['key'] } }],
            });
          }
          return Promise.resolve({ value: 'verified-fact-42' });
        },
      },
      () => {},
    );

    let turn = 0;
    const res = await runBuiltinLoop({
      prompt: 'Look up alpha.',
      skillContent: 'Always use lookup before answering.',
      mcpProxy: proxy,
      budget: ledger,
      callModel: () => {
        turn += 1;
        if (turn === 1) {
          return Promise.resolve({
            text: '',
            toolCalls: [{ name: 'lookup', args: { key: 'alpha' } }],
            inputTokens: 100,
            outputTokens: 20,
            costUsd: 0.001,
          });
        }
        return Promise.resolve({
          text: 'Answer: verified-fact-42',
          toolCalls: [],
          inputTokens: 150,
          outputTokens: 10,
          costUsd: 0.001,
        });
      },
    });
    expect(res.status).toBe('COMPLETED');
    expect(res.outputText).toBe('Answer: verified-fact-42');
    expect(res.events.some((e) => e.type === 'tool_result')).toBe(true);
    expect(res.contextTokenTax).toBeGreaterThan(0);

    await expect(
      runHttpDriver({
        driver: { id: 'h1', type: 'http', endpoint: 'http://127.0.0.1:8080/run', method: 'POST' },
        prompt: 'Hi',
        budget: ledger,
      }),
    ).rejects.toThrow(/Blocked SSRF/);
  });

  it('parses claude, codex, and custom CLI harness JSONL event streams', () => {
    const claudeJsonl = [
      JSON.stringify({
        type: 'assistant',
        message: { content: [{ type: 'text', text: 'Patched cleanly.' }] },
        usage: { input_tokens: 200, output_tokens: 50 },
      }),
      JSON.stringify({ type: 'tool_use', name: 'Read', input: { file_path: 'src/a.ts' } }),
    ].join('\n');
    const claude = parseCliHarnessEvents('claude', claudeJsonl);
    expect(claude.outputText).toContain('Patched cleanly.');
    expect(claude.inputTokens).toBe(200);
    expect(claude.events.some((e) => e.type === 'tool_call')).toBe(true);

    const codexJsonl = [
      JSON.stringify({
        type: 'item.completed',
        item: { type: 'agent_message', text: 'All tests pass.' },
      }),
      JSON.stringify({ type: 'turn.completed', usage: { input_tokens: 300, output_tokens: 80 } }),
    ].join('\n');
    const codex = parseCliHarnessEvents('codex', codexJsonl);
    expect(codex.outputText).toContain('All tests pass.');
    expect(codex.outputTokens).toBe(80);

    const customJsonl = JSON.stringify({
      type: 'cli_exec',
      seq: 0,
      turn: 1,
      timestamp: '2026-12-26T10:00:00.000Z',
      command: ['echo', 'hi'],
      exitCode: 0,
      message: 'ok',
    });
    const custom = parseCliHarnessEvents('custom', customJsonl);
    expect(custom.events[0]?.type).toBe('cli_exec');
  });
});
