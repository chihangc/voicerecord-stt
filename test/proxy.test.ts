import { describe, expect, it } from 'vitest';
import { ProxyAgent, Socks5ProxyAgent } from 'undici';
import { createDispatcher, describeProxy, parseProxyUrl, ProxyConfigError } from '../src/proxy.js';

describe('parseProxyUrl', () => {
  it('parses a socks5 proxy with credentials', () => {
    const parsed = parseProxyUrl('socks5://user:pass@proxy.example.com:1080');
    expect(parsed.scheme).toBe('socks5');
    expect(parsed.host).toBe('proxy.example.com');
    expect(parsed.port).toBe(1080);
    expect(parsed.username).toBe('user');
    expect(parsed.password).toBe('pass');
    expect(parsed.redacted).not.toContain('pass');
  });

  it('defaults the socks5 port to 1080', () => {
    expect(parseProxyUrl('socks5://proxy.example.com').port).toBe(1080);
  });

  it('treats socks5h as socks5 (remote DNS)', () => {
    expect(parseProxyUrl('socks5h://proxy.example.com:1080').scheme).toBe('socks5');
  });

  it('keeps an exclamation mark in the password as-is', () => {
    const parsed = parseProxyUrl('socks5://user:pa!ss-word@proxy.example.com:1080');
    expect(parsed.password).toBe('pa!ss-word');
  });

  it('decodes a percent-encoded exclamation mark', () => {
    const parsed = parseProxyUrl('socks5://user:pa%21ss-word@proxy.example.com:1080');
    expect(parsed.password).toBe('pa!ss-word');
  });

  it('parses http proxies', () => {
    const parsed = parseProxyUrl('http://proxy.example.com:3128');
    expect(parsed.scheme).toBe('http');
    expect(parsed.port).toBe(3128);
  });

  it('rejects unsupported schemes', () => {
    expect(() => parseProxyUrl('ftp://proxy.example.com:21')).toThrow(ProxyConfigError);
  });

  it('rejects malformed URLs', () => {
    expect(() => parseProxyUrl('not a url')).toThrow(ProxyConfigError);
  });
});

describe('createDispatcher', () => {
  it('returns undefined without a proxy', () => {
    expect(createDispatcher(undefined)).toBeUndefined();
    expect(createDispatcher(null)).toBeUndefined();
  });

  it('builds a SOCKS5 dispatcher for socks5 URLs', () => {
    const dispatcher = createDispatcher('socks5://127.0.0.1:1080');
    expect(dispatcher).toBeInstanceOf(Socks5ProxyAgent);
  });

  it('builds an HTTP dispatcher for http URLs', () => {
    const dispatcher = createDispatcher('http://127.0.0.1:3128');
    expect(dispatcher).toBeInstanceOf(ProxyAgent);
  });

  it('caches dispatchers per proxy URL', () => {
    const first = createDispatcher('socks5://127.0.0.1:1080');
    const second = createDispatcher('socks5://127.0.0.1:1080');
    expect(first).toBe(second);
  });
});

describe('describeProxy', () => {
  it('hides credentials', () => {
    expect(describeProxy('socks5://user:secret@proxy.example.com:1080')).toBe(
      'socks5://proxy.example.com:1080',
    );
  });

  it('reports no proxy', () => {
    expect(describeProxy(null)).toBe('none');
  });
});
