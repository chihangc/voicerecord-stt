import { describe, expect, it, vi } from 'vitest';
import { buildGeminiBody, geminiEndpoint, summarize, SummaryError } from '../src/gemini.js';
import { makeConfig } from './helpers.js';

describe('buildGeminiBody', () => {
  it('sends the prompt as a single user turn with generation config', () => {
    const body = JSON.parse(buildGeminiBody('hello', makeConfig()));
    expect(body.contents).toEqual([{ role: 'user', parts: [{ text: 'hello' }] }]);
    expect(body.generationConfig.temperature).toBe(0.2);
    expect(body.generationConfig.maxOutputTokens).toBe(8192);
  });
});

describe('geminiEndpoint', () => {
  it('uses the AI Studio endpoint with the key as a query parameter', () => {
    const { url, headers } = geminiEndpoint(makeConfig(), 'gemini-3.8-flash');
    expect(url).toContain('generativelanguage.googleapis.com');
    expect(url).toContain('/models/gemini-3.8-flash:generateContent');
    expect(url).toContain('key=test-gemini-key');
    expect(headers['Content-Type']).toBe('application/json');
  });

  it('uses the Vertex endpoint with the key as a header', () => {
    const config = makeConfig({
      gemini: { ...makeConfig().gemini, mode: 'vertex' },
    });
    const { url, headers } = geminiEndpoint(config, 'gemini-3.8-flash');
    expect(url).toContain('aiplatform.googleapis.com');
    expect(url).toContain('/projects/678608930295/locations/global/');
    expect(headers['x-goog-api-key']).toBe('test-gemini-key');
  });
});

describe('summarize', () => {
  it('returns the generated text', async () => {
    const fetchImpl = vi.fn(async () =>
      new Response(
        JSON.stringify({ candidates: [{ content: { parts: [{ text: '# Summary\nAll good.' }] } }] }),
        { status: 200 },
      ),
    ) as unknown as typeof fetch;

    const summary = await summarize('prompt + transcript', makeConfig(), { fetchImpl });
    expect(summary).toBe('# Summary\nAll good.');
  });

  it('raises a readable error for API failures', async () => {
    const fetchImpl = vi.fn(async () =>
      new Response(JSON.stringify({ error: { message: 'User location is not supported.' } }), {
        status: 400,
      }),
    ) as unknown as typeof fetch;

    await expect(summarize('x', makeConfig(), { fetchImpl })).rejects.toThrow(SummaryError);
    await expect(summarize('x', makeConfig(), { fetchImpl })).rejects.toThrow(
      /User location is not supported/,
    );
  });

  it('raises when the model returns nothing', async () => {
    const fetchImpl = vi.fn(async () =>
      new Response(JSON.stringify({ candidates: [{ finishReason: 'SAFETY' }] }), { status: 200 }),
    ) as unknown as typeof fetch;

    await expect(summarize('x', makeConfig(), { fetchImpl })).rejects.toThrow(/empty response/);
  });
});

describe('model fallback', () => {
  it('falls back to the next model when the primary one is unavailable (503)', async () => {
    const seen: string[] = [];
    const fetchImpl = vi.fn(async (url: string) => {
      seen.push(url);
      if (url.includes('gemini-3.8-flash')) {
        return new Response(JSON.stringify({ error: { message: 'high demand' } }), { status: 503 });
      }
      return new Response(
        JSON.stringify({ candidates: [{ content: { parts: [{ text: 'fallback summary' }] } }] }),
        { status: 200 },
      );
    }) as unknown as typeof fetch;

    const config = makeConfig();
    config.gemini.fallbackModels = ['gemini-3.5-flash-lite'];

    const summary = await summarize('prompt', config, { fetchImpl });
    expect(summary).toBe('fallback summary');
    // The primary model is retried first, then the fallback model serves the request.
    expect(seen[0]).toContain('gemini-3.8-flash');
    expect(seen.some((url) => url.includes('gemini-3.5-flash-lite'))).toBe(true);
    expect(seen[seen.length - 1]).toContain('gemini-3.5-flash-lite');
  });

  it('does not fall back on a permanent error (400)', async () => {
    let calls = 0;
    const fetchImpl = vi.fn(async () => {
      calls += 1;
      return new Response(JSON.stringify({ error: { message: 'User location is not supported.' } }), {
        status: 400,
      });
    }) as unknown as typeof fetch;

    const config = makeConfig();
    config.gemini.fallbackModels = ['gemini-3.5-flash-lite'];

    await expect(summarize('prompt', config, { fetchImpl })).rejects.toThrow(
      /User location is not supported/,
    );
    expect(calls).toBe(1);
  });
});
