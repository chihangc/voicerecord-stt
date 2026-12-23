import { requestWithRetry, extractApiError, HttpError } from './http.js';
import type { Config } from './config.js';

export class SummaryError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
  }
}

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
      url: `${config.gemini.vertexBaseUrl}/v1/projects/${project}/locations/${location}/publishers/google/models/${model}:generateContent`,
      headers: { 'x-goog-api-key': config.gemini.apiKey },
    };
  }
  const url = `${config.gemini.baseUrl}/v1beta/models/${model}:generateContent?key=${encodeURIComponent(
    config.gemini.apiKey,
  )}`;
  return { url, headers: { 'Content-Type': 'application/json' } };
}

export interface SummarizeOptions {
  model?: string;
  /** Models to try when the primary one is unavailable (503 / 404). */
  fallbackModels?: string[];
  /** Injectable fetch implementation (tests). */
  fetchImpl?: typeof fetch;
}

/** HTTP statuses that mean "this model cannot serve the request right now". */
const MODEL_UNAVAILABLE = new Set([404, 503]);

async function requestSummary(
  text: string,
  config: Config,
  model: string,
  fetchImpl?: typeof fetch,
): Promise<string> {
  const { url, headers } = geminiEndpoint(config, model);

  let response: Response;
  try {
    response = await requestWithRetry(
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
        fetchImpl,
        onRetry: (attempt, error) => {
          console.warn(`[gemini] retry ${attempt} after: ${error}`);
        },
      },
    );
  } catch (error) {
    // The retry layer throws HttpError once the attempts are exhausted; keep the
    // HTTP status so the caller can decide to fall back to another model.
    if (error instanceof HttpError) {
      throw new SummaryError(error.message, error.status);
    }
    throw error;
  }

  const body = await response.text();
  if (!response.ok) {
    throw new SummaryError(
      `Gemini request failed (HTTP ${response.status}): ${extractApiError(body)}`,
      response.status,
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
      response.status,
    );
  }
  return output;
}

/**
 * Send `text` (prompt + transcript) to Gemini and return the generated summary.
 * When the primary model is temporarily unavailable (503 / 404) the configured
 * fallback models are tried in order.
 */
export async function summarize(
  text: string,
  config: Config,
  options: SummarizeOptions = {},
): Promise<string> {
  const primary = options.model ?? config.gemini.model;
  const fallbacks = (options.fallbackModels ?? config.gemini.fallbackModels).filter(
    (model) => model && model !== primary,
  );
  const models = [primary, ...fallbacks];

  let lastError: unknown;
  for (const [index, model] of models.entries()) {
    try {
      return await requestSummary(text, config, model, options.fetchImpl);
    } catch (error) {
      lastError = error;
      const status = error instanceof SummaryError ? error.status : undefined;
      const isLast = index === models.length - 1;
      if (!isLast && status !== undefined && MODEL_UNAVAILABLE.has(status)) {
        console.warn(
          `[gemini] model ${model} unavailable (HTTP ${status}); falling back to ${models[index + 1]}`,
        );
        continue;
      }
      throw error;
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}
