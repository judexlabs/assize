import { describe, expect, it } from 'vite-plus/test';
import { callProviderModel } from './llm-provider.ts';

describe('multi-provider LLM adapter', () => {
  it('calls OpenAI, Anthropic, and Google endpoints and rejects unsafe custom baseURL', async () => {
    const openai = await callProviderModel({
      provider: 'openai',
      model: 'gpt-4.1-mini',
      apiKey: 'demo-key',
      prompt: 'Hello',
      fetchImpl: () =>
        Promise.resolve(
          new Response(
            JSON.stringify({
              choices: [{ message: { content: 'openai-ok' } }],
              usage: { prompt_tokens: 100, completion_tokens: 50 },
            }),
            { status: 200 },
          ),
        ),
    });
    expect(openai.text).toBe('openai-ok');
    expect(openai.costUsd).toBeGreaterThan(0);

    const anthropic = await callProviderModel({
      provider: 'anthropic',
      model: 'claude-sonnet-4-6',
      apiKey: 'demo-key',
      prompt: 'Hello',
      fetchImpl: () =>
        Promise.resolve(
          new Response(
            JSON.stringify({
              content: [{ type: 'text', text: 'anthropic-ok' }],
              usage: { input_tokens: 80, output_tokens: 20 },
            }),
            { status: 200 },
          ),
        ),
    });
    expect(anthropic.text).toBe('anthropic-ok');

    const google = await callProviderModel({
      provider: 'google',
      model: 'gemini-2.5-flash',
      apiKey: 'demo-key',
      prompt: 'Hello',
      fetchImpl: () =>
        Promise.resolve(
          new Response(
            JSON.stringify({
              candidates: [{ content: { parts: [{ text: 'google-ok' }] } }],
              usageMetadata: { promptTokenCount: 60, candidatesTokenCount: 30 },
            }),
            { status: 200 },
          ),
        ),
    });
    expect(google.text).toBe('google-ok');

    await expect(
      callProviderModel({
        provider: 'openai-compatible',
        model: 'custom',
        apiKey: 'demo-key',
        baseURL: 'http://127.0.0.1:8080/v1',
        prompt: 'Hello',
      }),
    ).rejects.toThrow();
  });
});
