import { requestWithRetry, extractApiError } from './http.js';
import type { Config } from './config.js';

export class SummaryError extends Error {}

interface GeminiPart {
  text?: string;
}

interface GeminiCandidate {
  content?: { parts?: GeminiPart[] };
  finishReason?: string;
}

interface GeminiResponse {
  candidates?: GeminiCandidate[];
  promptFeedback?: { blockReason?: string };
  error?: { message?: string };
}

/** Build the request body shared by both Gemini backends. */
export function buildGeminiBody(text: string, config: Config): string {
  return JSON.stringify({
    contents: [{ role: 'user', parts: [{ text }] }],
    generationConfig: {
      temperature: config.gemini.temperature,
      maxOutputTokens: config.gemini.maxOutputTokens,
    },
  });
}

export function geminiEndpoint(config: Config, model: string): { url: string; headers: Record<string, string> } {
  if (config.gemini.mode === 'vertex') {
    if (!config.gemini.projectId) {
      throw new SummaryError('GEMINI_PROJECT_ID is required when GEMINI_API_MODE=vertex');
    }
    const project = encodeURIComponent(config.gemini.projectId);
    const location = encodeURIComponent(config.gemini.location);
    return {
      url: `https://aiplatform.googleapis.com/v1/projects/${project}/locations/${location}/publishers/google/models/${model}:generateContent`,
      headers: { 'x-goog-api-key': config.gemini.apiKey },
    };
  }
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(
    config.gemini.apiKey,
  )}`;
  return { url, headers: { 'Content-Type': 'application/json' } };
}

export interface SummarizeOptions {
  model?: string;
  /** Injectable fetch implementation (tests). */
  fetchImpl?: typeof fetch;
}

/**
 * Send `text` (prompt + transcript) to Gemini and return the generated summary.
 */
export async function summarize(
  text: string,
  config: Config,
  options: SummarizeOptions = {},
): Promise<string> {
  const model = options.model ?? config.gemini.model;
  const { url, headers } = geminiEndpoint(config, model);

  const response = await requestWithRetry(
    url,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: buildGeminiBody(text, config),
    },
    {
      retries: config.gemini.maxRetries,
      timeoutMs: config.gemini.timeoutMs,
      proxyUrl: config.gemini.proxyUrl,
      fetchImpl: options.fetchImpl,
      onRetry: (attempt, error) => {
        console.warn(`[gemini] retry ${attempt} after: ${error}`);
      },
    },
  );

  const body = await response.text();
  if (!response.ok) {
    throw new SummaryError(
      `Gemini request failed (HTTP ${response.status}): ${extractApiError(body)}`,
    );
  }

  let parsed: GeminiResponse;
  try {
    parsed = JSON.parse(body) as GeminiResponse;
  } catch (error) {
    throw new SummaryError(`Invalid JSON from Gemini: ${(error as Error).message}`);
  }

  if (parsed.error?.message) {
    throw new SummaryError(`Gemini error: ${parsed.error.message}`);
  }
  if (parsed.promptFeedback?.blockReason) {
    throw new SummaryError(`Gemini blocked the request: ${parsed.promptFeedback.blockReason}`);
  }

  const candidate = parsed.candidates?.[0];
  const output = (candidate?.content?.parts ?? [])
    .map((part) => part.text ?? '')
    .join('')
    .trim();

  if (!output) {
    throw new SummaryError(
      `Gemini returned an empty response (finishReason: ${candidate?.finishReason ?? 'unknown'})`,
    );
  }
  return output;
}
