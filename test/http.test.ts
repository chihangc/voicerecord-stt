import { describe, expect, it, vi } from 'vitest';
import { requestWithRetry, extractApiError } from '../src/http.js';

describe('requestWithRetry', () => {
  it('retries transient failures and returns the successful response', async () => {
    let attempts = 0;
    const fetchImpl = vi.fn(async () => {
      attempts += 1;
      if (attempts < 3) return new Response('busy', { status: 503 });
      return new Response('ok', { status: 200 });
    }) as unknown as typeof fetch;

    const response = await requestWithRetry(
      'https://example.test/x',
      { method: 'GET' },
      { retries: 3, timeoutMs: 1000, fetchImpl, sleepImpl: async () => undefined },
    );

    expect(response.status).toBe(200);
    expect(attempts).toBe(3);
  });

  it('does not retry client errors', async () => {
    let attempts = 0;
    const fetchImpl = vi.fn(async () => {
      attempts += 1;
      return new Response('bad', { status: 400 });
    }) as unknown as typeof fetch;

    const response = await requestWithRetry(
      'https://example.test/x',
      { method: 'GET' },
      { retries: 3, timeoutMs: 1000, fetchImpl, sleepImpl: async () => undefined },
    );

    expect(response.status).toBe(400);
    expect(attempts).toBe(1);
  });

  it('gives up after the configured number of retries', async () => {
    let attempts = 0;
    const fetchImpl = vi.fn(async () => {
      attempts += 1;
      return new Response('busy', { status: 500 });
    }) as unknown as typeof fetch;

    await expect(
      requestWithRetry(
        'https://example.test/x',
        { method: 'GET' },
        { retries: 2, timeoutMs: 1000, fetchImpl, sleepImpl: async () => undefined },
      ),
    ).rejects.toThrow(/HTTP 500/);
    expect(attempts).toBe(3);
  });
});

describe('extractApiError', () => {
  it('reads Gemini style errors', () => {
    expect(extractApiError(JSON.stringify({ error: { message: 'boom' } }))).toBe('boom');
  });

  it('reads ElevenLabs style errors', () => {
    expect(extractApiError(JSON.stringify({ detail: { message: 'nope' } }))).toBe('nope');
  });

  it('falls back to the raw body', () => {
    expect(extractApiError('plain text error')).toBe('plain text error');
  });
});
