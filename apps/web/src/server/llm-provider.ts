import {
  createBudgetLedger,
  createHttpMcpTransport,
  createMcpTelemetryProxy,
  parseCliHarnessEvents,
  runBuiltinLoop,
  runHttpDriver,
  type BuiltinModelTurnResponse,
  type DriverRunResult,
} from '@judexlabs/assize-core';
import {
  assertSafeExternalUrl,
  type ArmConfig,
  type AssizeSuite,
  type DriverConfig,
  type LlmProvider,
  type TaskDocument,
} from '@judexlabs/assize-protocol';

export interface ProviderCallParams {
  provider: LlmProvider;
  model: string;
  apiKey: string;
  baseURL?: string;
  prompt: string;
  skillContent?: string;
  toolNames?: string[];
  history?: Array<{ role: 'tool'; name: string; content: string }>;
  temperature?: number;
  maxOutputTokens?: number;
  fetchImpl?: typeof fetch;
}

export interface LiveTrialParams {
  suite: AssizeSuite;
  driver: DriverConfig;
  arm: ArmConfig;
  task: TaskDocument;
  suiteFiles: Record<string, string>;
  apiKey?: string;
  fetchImpl?: typeof fetch;
  sandboxRunCommand?: (params: {
    argv: string[];
    cwd?: string;
    files?: Record<string, string>;
  }) => Promise<{ exitCode: number; stdout: string; stderr: string }>;
}

const DEFAULT_OPENAI_BASE: Record<'openai' | 'openrouter' | 'openai-compatible', string> = {
  openai: 'https://api.openai.com/v1',
  openrouter: 'https://openrouter.ai/api/v1',
  'openai-compatible': 'https://api.openai.com/v1',
};

function estimateCostUsd(inputTokens: number, outputTokens: number): number {
  return Number(((inputTokens * 0.4 + outputTokens * 1.6) / 1_000_000).toFixed(6));
}

function buildUserPrompt(params: ProviderCallParams): string {
  const parts: string[] = [params.prompt];
  if (params.history?.length) {
    parts.push('Tool outputs:');
    for (const entry of params.history) {
      parts.push(`[${entry.name}] ${entry.content}`);
    }
  }
  return parts.join('\n\n');
}

function resolveSkillContent(
  arm: ArmConfig,
  suiteFiles: Record<string, string>,
): string | undefined {
  const chunks: string[] = [];
  if (arm.systemPrompt) chunks.push(arm.systemPrompt);
  if (arm.skillPath && suiteFiles[arm.skillPath]) chunks.push(suiteFiles[arm.skillPath] ?? '');
  if (arm.docsPath && suiteFiles[arm.docsPath]) chunks.push(suiteFiles[arm.docsPath] ?? '');
  for (const overlay of arm.overlays ?? []) {
    if (overlay.systemPrompt) chunks.push(overlay.systemPrompt);
    if (overlay.skillPath && suiteFiles[overlay.skillPath]) {
      chunks.push(suiteFiles[overlay.skillPath] ?? '');
    }
    if (overlay.docsPath && suiteFiles[overlay.docsPath]) {
      chunks.push(suiteFiles[overlay.docsPath] ?? '');
    }
  }
  const combined = chunks.filter(Boolean).join('\n\n');
  return combined || undefined;
}

export async function callProviderModel(
  params: ProviderCallParams,
): Promise<BuiltinModelTurnResponse> {
  const fetchFn = params.fetchImpl ?? fetch;
  const userText = buildUserPrompt(params);
  const systemText = params.skillContent;

  if (params.provider === 'anthropic') {
    const base = (params.baseURL ?? 'https://api.anthropic.com').replace(/\/$/, '');
    const safeUrl = assertSafeExternalUrl(`${base}/v1/messages`);
    const res = await fetchFn(safeUrl.toString(), {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': params.apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: params.model,
        max_tokens: params.maxOutputTokens ?? 1024,
        ...(systemText ? { system: systemText } : {}),
        ...(params.temperature !== undefined ? { temperature: params.temperature } : {}),
        messages: [{ role: 'user', content: userText }],
      }),
    });
    if (!res.ok) {
      throw new Error(`Anthropic request failed (${res.status})`);
    }
    const body = (await res.json()) as {
      content?: Array<{ type?: string; text?: string }>;
      usage?: { input_tokens?: number; output_tokens?: number };
    };
    const text = (body.content ?? [])
      .filter((c) => c.type === 'text' && typeof c.text === 'string')
      .map((c) => c.text ?? '')
      .join('\n');
    const inputTokens = body.usage?.input_tokens ?? 0;
    const outputTokens = body.usage?.output_tokens ?? 0;
    return {
      text,
      toolCalls: [],
      inputTokens,
      outputTokens,
      costUsd: estimateCostUsd(inputTokens, outputTokens),
    };
  }

  if (params.provider === 'google') {
    const base = (params.baseURL ?? 'https://generativelanguage.googleapis.com').replace(/\/$/, '');
    const safeUrl = assertSafeExternalUrl(
      `${base}/v1beta/models/${encodeURIComponent(params.model)}:generateContent?key=${encodeURIComponent(params.apiKey)}`,
    );
    const res = await fetchFn(safeUrl.toString(), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        ...(systemText ? { systemInstruction: { parts: [{ text: systemText }] } } : {}),
        contents: [{ role: 'user', parts: [{ text: userText }] }],
        generationConfig: {
          maxOutputTokens: params.maxOutputTokens ?? 1024,
          ...(params.temperature !== undefined ? { temperature: params.temperature } : {}),
        },
      }),
    });
    if (!res.ok) {
      throw new Error(`Google AI request failed (${res.status})`);
    }
    const body = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
    };
    const text = (body.candidates?.[0]?.content?.parts ?? []).map((p) => p.text ?? '').join('\n');
    const inputTokens = body.usageMetadata?.promptTokenCount ?? 0;
    const outputTokens = body.usageMetadata?.candidatesTokenCount ?? 0;
    return {
      text,
      toolCalls: [],
      inputTokens,
      outputTokens,
      costUsd: estimateCostUsd(inputTokens, outputTokens),
    };
  }

  const base = (params.baseURL ?? DEFAULT_OPENAI_BASE[params.provider]).replace(/\/$/, '');
  const safeUrl = assertSafeExternalUrl(`${base}/chat/completions`);
  const messages: Array<{ role: string; content: string }> = [];
  if (systemText) messages.push({ role: 'system', content: systemText });
  messages.push({ role: 'user', content: userText });

  const res = await fetchFn(safeUrl.toString(), {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${params.apiKey}`,
    },
    body: JSON.stringify({
      model: params.model,
      messages,
      max_tokens: params.maxOutputTokens ?? 1024,
      ...(params.temperature !== undefined ? { temperature: params.temperature } : {}),
    }),
  });
  if (!res.ok) {
    throw new Error(`OpenAI-compatible request failed (${res.status})`);
  }
  const body = (await res.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
    usage?: { prompt_tokens?: number; completion_tokens?: number };
  };
  const inputTokens = body.usage?.prompt_tokens ?? 0;
  const outputTokens = body.usage?.completion_tokens ?? 0;
  return {
    text: body.choices?.[0]?.message?.content ?? '',
    toolCalls: [],
    inputTokens,
    outputTokens,
    costUsd: estimateCostUsd(inputTokens, outputTokens),
  };
}

export async function executeLiveTrial(params: LiveTrialParams): Promise<DriverRunResult> {
  const budget = createBudgetLedger(params.suite.budgets);

  if (params.driver.type === 'http') {
    return runHttpDriver({
      driver: params.driver,
      prompt: params.task.prompt,
      budget,
      fetchImpl: params.fetchImpl,
    });
  }

  if (params.driver.type === 'command' || params.driver.type === 'cli-harness') {
    if (!params.sandboxRunCommand) {
      throw new Error('SANDBOX_EXECUTOR_UNAVAILABLE');
    }
    const argv =
      params.driver.type === 'command'
        ? params.driver.command
        : (params.driver.command ?? [params.driver.harness]);
    const out = await params.sandboxRunCommand({
      argv,
      cwd: '/workspace',
      files: params.suiteFiles,
    });
    if (params.driver.type === 'cli-harness') {
      const parsed = parseCliHarnessEvents(params.driver.harness, out.stdout);
      return {
        status: out.exitCode === 0 ? 'COMPLETED' : 'FAILED',
        outputText: parsed.outputText || out.stdout,
        events: parsed.events,
        inputTokens: parsed.inputTokens,
        outputTokens: parsed.outputTokens,
        costUsd: estimateCostUsd(parsed.inputTokens, parsed.outputTokens),
        contextTokenTax: 0,
      };
    }
    return {
      status: out.exitCode === 0 ? 'COMPLETED' : 'FAILED',
      outputText: out.stdout,
      events: [
        {
          type: 'cli_exec',
          seq: 1,
          turn: 1,
          timestamp: new Date().toISOString(),
          command: argv,
          exitCode: out.exitCode,
          message: out.stderr || undefined,
        },
      ],
      inputTokens: 0,
      outputTokens: 0,
      costUsd: 0,
      contextTokenTax: 0,
    };
  }

  if (!params.apiKey) {
    throw new Error(`MISSING_PROVIDER_API_KEY:${params.driver.provider}`);
  }
  const driver = params.driver;
  const skillContent = resolveSkillContent(params.arm, params.suiteFiles);
  const proxyEvents: Array<import('@judexlabs/assize-protocol').TraceEvent> = [];
  const mcpProxy =
    params.arm.mcp?.transport === 'streamable-http' && params.arm.mcp.url
      ? createMcpTelemetryProxy(createHttpMcpTransport(params.arm.mcp.url), (event) => {
          proxyEvents.push(event);
        })
      : undefined;

  const result = await runBuiltinLoop({
    prompt: params.task.prompt,
    skillContent,
    mcpProxy,
    budget,
    callModel: (turn) =>
      callProviderModel({
        provider: driver.provider,
        model: driver.model,
        apiKey: params.apiKey ?? '',
        baseURL: params.arm.baseURL ?? driver.baseURL,
        prompt: turn.prompt,
        skillContent: turn.skillContent,
        toolNames: turn.toolNames,
        history: turn.history,
        temperature: driver.temperature,
        maxOutputTokens: driver.maxOutputTokens,
        fetchImpl: params.fetchImpl,
      }),
  });
  if (proxyEvents.length > 0) {
    return { ...result, events: [...proxyEvents, ...result.events] };
  }
  return result;
}
