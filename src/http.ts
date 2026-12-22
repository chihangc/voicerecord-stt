import { ProxyAgent } from 'undici';

export interface HttpOptions {
  /** Number of *additional* attempts after the first one. */
  retries: number;
  timeoutMs: number;
  proxyUrl?: string | null;
  /** Injectable fetch implementation (tests). */
  fetchImpl?: typeof fetch;
  onRetry?: (attempt: number, error: string) => void;
  sleepImpl?: (ms: number) => Promise<void>;
}

const RETRYABLE_STATUS = new Set([408, 425, 429, 500, 502, 503, 504]);

const agentCache = new Map<string, ProxyAgent>();

function getDispatcher(proxyUrl?: string | null): ProxyAgent | undefined {
  if (!proxyUrl) return undefined;
  let agent = agentCache.get(proxyUrl);
  if (!agent) {
    agent = new ProxyAgent(proxyUrl);
    agentCache.set(proxyUrl, agent);
  }
  return agent;
}

export const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export class HttpError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly body: string,
  ) {
    super(message);
  }
}

/** Perform an HTTP request with a timeout, retrying on transient failures. */
export async function requestWithRetry(
  url: string,
  init: RequestInit,
  options: HttpOptions,
): Promise<Response> {
  const doFetch = options.fetchImpl ?? fetch;
  const sleep = options.sleepImpl ?? defaultSleep;
  const dispatcher = getDispatcher(options.proxyUrl);

  let lastError: unknown;
  for (let attempt = 0; attempt <= options.retries; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), options.timeoutMs);
    try {
      const response = await doFetch(url, {
        ...init,
        signal: controller.signal,
        ...(dispatcher ? { dispatcher } : {}),
      } as RequestInit);

      if (!RETRYABLE_STATUS.has(response.status)) return response;

      const body = await response.text().catch(() => '');
      lastError = new HttpError(
        `HTTP ${response.status} from ${url}: ${body.slice(0, 500)}`,
        response.status,
        body,
      );
    } catch (error) {
      lastError = error;
    } finally {
      clearTimeout(timer);
    }

    if (attempt < options.retries) {
      const delay = Math.min(30_000, 2 ** attempt * 1000) + Math.floor(Math.random() * 500);
      options.onRetry?.(attempt + 1, (lastError as Error)?.message ?? 'unknown error');
      await sleep(delay);
    }
  }

  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

/** Extract a human readable message from a JSON error body. */
export function extractApiError(body: string): string {
  try {
    const parsed = JSON.parse(body) as {
      error?: { message?: string } | string;
      detail?: { message?: string } | string;
      message?: string;
    };
    const candidate =
      (typeof parsed.error === 'object' ? parsed.error?.message : parsed.error) ??
      (typeof parsed.detail === 'object' ? parsed.detail?.message : parsed.detail) ??
      parsed.message;
    if (typeof candidate === 'string' && candidate) return candidate;
  } catch {
    /* fall through */
  }
  return body.slice(0, 500);
}
