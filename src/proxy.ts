import { ProxyAgent, Socks5ProxyAgent } from 'undici';

export type ProxyDispatcher = ProxyAgent | Socks5ProxyAgent;

export class ProxyConfigError extends Error {}

export interface ParsedProxy {
  scheme: 'http' | 'https' | 'socks5';
  host: string;
  port: number;
  username: string | null;
  password: string | null;
  /** The proxy URL with credentials stripped — safe to log. */
  redacted: string;
}

const DEFAULT_PORTS: Record<string, number> = {
  http: 8080,
  https: 8443,
  socks: 1080,
  socks5: 1080,
  socks5h: 1080,
};

const SOCKS_SCHEMES = new Set(['socks', 'socks5', 'socks5h']);
const HTTP_SCHEMES = new Set(['http', 'https']);

/**
 * Parse a proxy URL such as `socks5://user:pass@host:1080` or `http://host:3128`.
 * `socks5h://` is accepted as an alias of `socks5://` (both resolve the target
 * hostname on the proxy side, so the local DNS is never used).
 */
export function parseProxyUrl(proxyUrl: string): ParsedProxy {
  let url: URL;
  try {
    url = new URL(proxyUrl);
  } catch {
    throw new ProxyConfigError(`Invalid proxy URL: ${proxyUrl}`);
  }

  const scheme = url.protocol.replace(':', '').toLowerCase();
  if (!SOCKS_SCHEMES.has(scheme) && !HTTP_SCHEMES.has(scheme)) {
    throw new ProxyConfigError(
      `Unsupported proxy scheme "${url.protocol}" — use socks5://, socks5h://, http:// or https://`,
    );
  }
  if (!url.hostname) {
    throw new ProxyConfigError(`Proxy URL is missing a host: ${proxyUrl}`);
  }

  const port = url.port ? Number.parseInt(url.port, 10) : (DEFAULT_PORTS[scheme] ?? 1080);
  if (!Number.isInteger(port) || port <= 0 || port > 65535) {
    throw new ProxyConfigError(`Invalid proxy port in ${proxyUrl}`);
  }

  return {
    scheme: SOCKS_SCHEMES.has(scheme) ? 'socks5' : (scheme as 'http' | 'https'),
    host: url.hostname,
    port,
    username: url.username ? decodeURIComponent(url.username) : null,
    password: url.password ? decodeURIComponent(url.password) : null,
    redacted: `${scheme}://${url.hostname}:${port}`,
  };
}

const dispatcherCache = new Map<string, ProxyDispatcher>();

/**
 * Build (and cache) an undici dispatcher for the given proxy URL.
 * Returns undefined when no proxy is configured.
 */
export function createDispatcher(proxyUrl?: string | null): ProxyDispatcher | undefined {
  if (!proxyUrl) return undefined;
  const parsed = parseProxyUrl(proxyUrl);

  const key = parsed.scheme === 'socks5' ? `socks5://${parsed.host}:${parsed.port}` : proxyUrl;
  const cached = dispatcherCache.get(key);
  if (cached) return cached;

  const dispatcher: ProxyDispatcher =
    parsed.scheme === 'socks5'
      ? new Socks5ProxyAgent(`socks5://${parsed.host}:${parsed.port}`, {
          username: parsed.username ?? undefined,
          password: parsed.password ?? undefined,
        })
      : new ProxyAgent(proxyUrl);

  dispatcherCache.set(key, dispatcher);
  return dispatcher;
}

/** Human readable description of the proxy (credentials removed). */
export function describeProxy(proxyUrl?: string | null): string {
  if (!proxyUrl) return 'none';
  try {
    return parseProxyUrl(proxyUrl).redacted;
  } catch {
    return 'invalid';
  }
}
