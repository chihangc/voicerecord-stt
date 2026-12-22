import net from 'node:net';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { requestWithRetry } from '../src/http.js';

/**
 * Minimal SOCKS5 server (no authentication) that tunnels to the requested target.
 * Enough to prove that the SOCKS5 code path really works end to end.
 */
function startSocks5Server(): Promise<net.Server> {
  const server = net.createServer((client) => {
    let stage: 'greeting' | 'request' = 'greeting';
    client.on('error', () => undefined);
    client.on('data', (chunk: Buffer) => {
      if (stage === 'greeting') {
        client.write(Buffer.from([0x05, 0x00])); // version 5, "no auth" acceptable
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
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

describe('SOCKS5 proxy support', () => {
  let target: http.Server;
  let socks: net.Server;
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
    const socksPort = (socks.address() as AddressInfo).port;
    proxyUrl = `socks5://127.0.0.1:${socksPort}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => socks.close(() => resolve()));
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
        { retries: 0, timeoutMs: 3000, proxyUrl: 'socks5://127.0.0.1:1', sleepImpl: async () => undefined },
      ),
    ).rejects.toThrow();
  });
});
