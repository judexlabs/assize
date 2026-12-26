import {
  assertSafeExternalUrl,
  TraceEventSchema,
  type CliHarnessKind,
  type DriverConfig,
  type TraceEvent,
} from '@judexlabs/assize-protocol';
import type { BudgetLedger } from './budget.ts';
import type { McpTelemetryProxy } from './mcp-proxy.ts';

export interface BuiltinModelTurnResponse {
  text: string;
  toolCalls: Array<{ name: string; args: Record<string, unknown> }>;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
}

export interface BuiltinLoopInput {
  prompt: string;
  skillContent?: string;
  mcpProxy?: McpTelemetryProxy;
  budget: BudgetLedger;
  callModel: (params: {
    turn: number;
    prompt: string;
    skillContent?: string;
    toolNames: string[];
    history: Array<{ role: 'tool'; name: string; content: string }>;
  }) => Promise<BuiltinModelTurnResponse>;
}

export interface DriverRunResult {
  status: 'COMPLETED' | 'BUDGET_HALTED' | 'FAILED';
  haltReason?: string;
  outputText: string;
  events: TraceEvent[];
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  contextTokenTax: number;
}

function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

export async function runBuiltinLoop(input: BuiltinLoopInput): Promise<DriverRunResult> {
  const events: TraceEvent[] = [];
  let seq = 0;
  const push = (partial: Omit<TraceEvent, 'seq' | 'timestamp'>) => {
    seq += 1;
    events.push({ ...partial, seq, timestamp: new Date().toISOString() });
  };

  let contextTokenTax = input.skillContent ? estimateTokens(input.skillContent) : 0;
  let toolNames: string[] = [];
  if (input.mcpProxy) {
    const tools = await input.mcpProxy.listTools();
    toolNames = tools.map((t) => t.name);
    contextTokenTax += estimateTokens(JSON.stringify(tools));
  }

  const history: Array<{ role: 'tool'; name: string; content: string }> = [];
  let inputTokens = 0;
  let outputTokens = 0;
  let costUsd = 0;
  let finalText = '';
  let turn = 0;

  while (true) {
    if (!input.budget.recordTurn()) {
      return {
        status: 'BUDGET_HALTED',
        haltReason: input.budget.haltReason() ?? 'BUDGET_HALTED',
        outputText: finalText,
        events,
        inputTokens,
        outputTokens,
        costUsd,
        contextTokenTax,
      };
    }
    turn += 1;
    push({ type: 'turn_start', turn });

    const start = performance.now();
    const reply = await input.callModel({
      turn,
      prompt: input.prompt,
      skillContent: input.skillContent,
      toolNames,
      history,
    });
    const latencyMs = Math.max(0, performance.now() - start);
    inputTokens += reply.inputTokens;
    outputTokens += reply.outputTokens;
    costUsd += reply.costUsd;

    push({
      type: 'llm_call',
      turn,
      inputTokens: reply.inputTokens,
      outputTokens: reply.outputTokens,
      costUsd: reply.costUsd,
      latencyMs,
    });

    const tokensOk = input.budget.recordTokens(reply.inputTokens + reply.outputTokens);
    const costOk = input.budget.recordCostUsd(reply.costUsd);
    push({
      type: 'budget_tick',
      turn,
      costUsd,
      inputTokens,
      outputTokens,
    });
    if (!tokensOk || !costOk) {
      return {
        status: 'BUDGET_HALTED',
        haltReason: input.budget.haltReason() ?? 'BUDGET_HALTED',
        outputText: reply.text || finalText,
        events,
        inputTokens,
        outputTokens,
        costUsd,
        contextTokenTax,
      };
    }

    if (reply.text) {
      finalText = reply.text;
    }
    if (reply.toolCalls.length === 0) {
      break;
    }
    for (const call of reply.toolCalls) {
      if (!input.mcpProxy) {
        push({
          type: 'tool_call',
          turn,
          toolName: call.name,
          args: call.args,
          schemaError: 'No MCP proxy configured',
        });
        continue;
      }
      const toolOutcome = await input.mcpProxy.callTool(call.name, call.args, turn);
      push({
        type: toolOutcome.ok ? 'tool_result' : 'tool_call',
        turn,
        toolName: call.name,
        args: call.args,
        result: toolOutcome.result,
        schemaError: toolOutcome.schemaError,
      });
      history.push({
        role: 'tool',
        name: call.name,
        content: JSON.stringify(
          toolOutcome.ok ? toolOutcome.result : { error: toolOutcome.schemaError },
        ),
      });
    }
  }

  return {
    status: 'COMPLETED',
    outputText: finalText,
    events,
    inputTokens,
    outputTokens,
    costUsd,
    contextTokenTax,
  };
}

export async function runHttpDriver(input: {
  driver: Extract<DriverConfig, { type: 'http' }>;
  prompt: string;
  budget: BudgetLedger;
  fetchImpl?: typeof fetch;
}): Promise<DriverRunResult> {
  const safeUrl = assertSafeExternalUrl(input.driver.endpoint);
  if (!input.budget.recordTurn()) {
    return {
      status: 'BUDGET_HALTED',
      haltReason: input.budget.haltReason() ?? 'MAX_TURNS_PER_TRIAL',
      outputText: '',
      events: [],
      inputTokens: 0,
      outputTokens: 0,
      costUsd: 0,
      contextTokenTax: 0,
    };
  }
  const fetchFn = input.fetchImpl ?? fetch;
  const start = performance.now();
  const response = await fetchFn(safeUrl.toString(), {
    method: input.driver.method,
    headers: { 'content-type': 'application/json', ...input.driver.headers },
    body: JSON.stringify({ prompt: input.prompt }),
  });
  const latencyMs = Math.max(0, performance.now() - start);
  const raw = (await response.json()) as {
    output?: string;
    text?: string;
    inputTokens?: number;
    outputTokens?: number;
    costUsd?: number;
  };
  const outputText = raw.output ?? raw.text ?? '';
  const inputTokens = raw.inputTokens ?? 0;
  const outputTokens = raw.outputTokens ?? 0;
  const costUsd = raw.costUsd ?? 0;
  const event: TraceEvent = {
    type: 'llm_call',
    seq: 1,
    turn: 1,
    timestamp: new Date().toISOString(),
    latencyMs,
    inputTokens,
    outputTokens,
    costUsd,
    message: response.ok ? undefined : `HTTP ${response.status}`,
  };
  return {
    status: response.ok ? 'COMPLETED' : 'FAILED',
    outputText,
    events: [event],
    inputTokens,
    outputTokens,
    costUsd,
    contextTokenTax: 0,
  };
}

export function parseCliHarnessEvents(
  harness: CliHarnessKind,
  jsonl: string,
): { outputText: string; events: TraceEvent[]; inputTokens: number; outputTokens: number } {
  const events: TraceEvent[] = [];
  const textChunks: string[] = [];
  let inputTokens = 0;
  let outputTokens = 0;
  let seq = 0;

  for (const rawLine of jsonl.replaceAll('\r\n', '\n').split('\n')) {
    const line = rawLine.trim();
    if (!line) continue;
    let obj: Record<string, unknown>;
    try {
      const parsed = JSON.parse(line);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) continue;
      obj = parsed as Record<string, unknown>;
    } catch {
      continue;
    }

    if (harness === 'custom') {
      const checked = TraceEventSchema.safeParse(obj);
      if (checked.success) {
        events.push(checked.data);
        if (typeof checked.data.message === 'string') textChunks.push(checked.data.message);
        inputTokens += checked.data.inputTokens ?? 0;
        outputTokens += checked.data.outputTokens ?? 0;
      }
      continue;
    }

    seq += 1;
    const timestamp = new Date().toISOString();
    if (harness === 'claude') {
      if (obj['type'] === 'assistant') {
        const message = obj['message'] as
          | { content?: Array<{ type?: string; text?: string }> }
          | undefined;
        for (const part of message?.content ?? []) {
          if (part.type === 'text' && typeof part.text === 'string') {
            textChunks.push(part.text);
          }
        }
        const usage = obj['usage'] as { input_tokens?: number; output_tokens?: number } | undefined;
        inputTokens += usage?.input_tokens ?? 0;
        outputTokens += usage?.output_tokens ?? 0;
        events.push({
          type: 'llm_call',
          seq,
          turn: 1,
          timestamp,
          inputTokens: usage?.input_tokens,
          outputTokens: usage?.output_tokens,
        });
      } else if (obj['type'] === 'tool_use') {
        events.push({
          type: 'tool_call',
          seq,
          turn: 1,
          timestamp,
          toolName: typeof obj['name'] === 'string' ? obj['name'] : undefined,
          args: obj['input'],
        });
      }
      continue;
    }

    if (obj['type'] === 'item.completed') {
      const item = obj['item'] as { type?: string; text?: string } | undefined;
      if (item?.type === 'agent_message' && typeof item.text === 'string') {
        textChunks.push(item.text);
      }
    } else if (obj['type'] === 'turn.completed') {
      const usage = obj['usage'] as { input_tokens?: number; output_tokens?: number } | undefined;
      inputTokens += usage?.input_tokens ?? 0;
      outputTokens += usage?.output_tokens ?? 0;
      events.push({
        type: 'llm_call',
        seq,
        turn: 1,
        timestamp,
        inputTokens: usage?.input_tokens,
        outputTokens: usage?.output_tokens,
      });
    }
  }

  return {
    outputText: textChunks.join('\n').trim(),
    events,
    inputTokens,
    outputTokens,
  };
}
