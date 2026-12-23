import net from 'node:net';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { requestWithRetry } from '../src/http.js';

interface Socks5Server {
  server: net.Server;
  /** Credentials received by the server (null when the client used "no auth"). */
  received: { username: string; password: string } | null;
}

/**
 * Minimal SOCKS5 server used to prove the tunnel really works.
 * Supports both "no authentication" and "username/password" (RFC 1929).
 */
function startSocks5Server(options: { requireAuth?: boolean } = {}): Promise<Socks5Server> {
  const state: Socks5Server = { server: null as unknown as net.Server, received: null };
  const server = net.createServer((client) => {
    let stage: 'greeting' | 'auth' | 'request' = 'greeting';
    client.on('error', () => undefined);
    client.on('data', (chunk: Buffer) => {
      if (stage === 'greeting') {
        // 0x00 = no auth, 0x02 = username/password
        client.write(Buffer.from([0x05, options.requireAuth ? 0x02 : 0x00]));
        stage = options.requireAuth ? 'auth' : 'request';
        return;
      }
      if (stage === 'auth') {
        // RFC 1929: VER(0x01) ULEN UNAME PLEN PASSWD
        const userLength = chunk[1] as number;
        const username = chunk.subarray(2, 2 + userLength).toString();
        const passwordLength = chunk[2 + userLength] as number;
        const password = chunk.subarray(3 + userLength, 3 + userLength + passwordLength).toString();
        state.received = { username, password };
        client.write(Buffer.from([0x01, 0x00])); // auth version 1, status: success
        stage = 'request';
        return;
      }
      const addressType = chunk[3];
      let host = '';
      let offset = 4;
      if (addressType === 0x03) {
        const length = chunk[4] as number;
        host = chunk.subarray(5, 5 + length).toString();
        offset = 5 + length;
      } else if (addressType === 0x01) {
        host = [...chunk.subarray(4, 8)].join('.');
        offset = 8;
      }
      const port = chunk.readUInt16BE(offset);
      const upstream = net.connect(port, host, () => {
        client.write(Buffer.from([0x05, 0x00, 0x00, 0x01, 0, 0, 0, 0, 0, 0]));
        client.pipe(upstream);
        upstream.pipe(client);
      });
      upstream.on('error', () => client.destroy());
    });
  });
  state.server = server;
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(state)));
}

describe('SOCKS5 proxy support', () => {
  let target: http.Server;
  let socks: Socks5Server;
  let targetUrl: string;
  let proxyUrl: string;

  beforeAll(async () => {
    target = http.createServer((req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ url: req.url, host: req.headers.host }));
    });
    await new Promise<void>((resolve) => target.listen(0, '127.0.0.1', () => resolve()));
    const targetPort = (target.address() as AddressInfo).port;
    targetUrl = `http://127.0.0.1:${targetPort}/hello`;

    socks = await startSocks5Server();
    const socksPort = (socks.server.address() as AddressInfo).port;
    proxyUrl = `socks5://127.0.0.1:${socksPort}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => socks.server.close(() => resolve()));
    await new Promise<void>((resolve) => target.close(() => resolve()));
  });

  it('routes a request through the SOCKS5 tunnel', async () => {
    const response = await requestWithRetry(
      targetUrl,
      { method: 'GET' },
      { retries: 1, timeoutMs: 10_000, proxyUrl, sleepImpl: async () => undefined },
    );

    expect(response.status).toBe(200);
    const body = (await response.json()) as { url: string };
    expect(body.url).toBe('/hello');
  });

  it('fails fast with a clear error when the proxy is unreachable', async () => {
    await expect(
      requestWithRetry(
        'http://127.0.0.1:1/none',
        { method: 'GET' },
        {
          retries: 0,
          timeoutMs: 3000,
          proxyUrl: 'socks5://127.0.0.1:1',
          sleepImpl: async () => undefined,
        },
      ),
    ).rejects.toThrow();
  });
});

describe('SOCKS5 proxy authentication', () => {
  let target: http.Server;
  let socks: Socks5Server;
  let targetUrl: string;

  beforeAll(async () => {
    target = http.createServer((req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ url: req.url }));
    });
    await new Promise<void>((resolve) => target.listen(0, '127.0.0.1', () => resolve()));
    targetUrl = `http://127.0.0.1:${(target.address() as AddressInfo).port}/auth`;

    socks = await startSocks5Server({ requireAuth: true });
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => socks.server.close(() => resolve()));
    await new Promise<void>((resolve) => target.close(() => resolve()));
  });

  it('sends a password containing an exclamation mark verbatim', async () => {
    const socksPort = (socks.server.address() as AddressInfo).port;
    const response = await requestWithRetry(
      targetUrl,
      { method: 'GET' },
      {
        retries: 0,
        timeoutMs: 10_000,
        proxyUrl: `socks5://user:pa!ss-word@127.0.0.1:${socksPort}`,
        sleepImpl: async () => undefined,
      },
    );

    expect(response.status).toBe(200);
    expect(socks.received).toEqual({ username: 'user', password: 'pa!ss-word' });
  });

  it('also accepts a percent-encoded password', async () => {
    const socksPort = (socks.server.address() as AddressInfo).port;
    const response = await requestWithRetry(
      targetUrl,
      { method: 'GET' },
      {
        retries: 0,
        timeoutMs: 10_000,
        proxyUrl: `socks5://user:pa%21ss%2Dword@127.0.0.1:${socksPort}`,
        sleepImpl: async () => undefined,
      },
    );

    expect(response.status).toBe(200);
    expect(socks.received).toEqual({ username: 'user', password: 'pa!ss-word' });
  });
});
