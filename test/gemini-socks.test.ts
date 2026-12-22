import net from 'node:net';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { summarize } from '../src/gemini.js';
import { makeConfig } from './helpers.js';

/** Minimal SOCKS5 server (no auth) tunnelling to the requested target. */
function startSocks5Server(): Promise<net.Server> {
  const server = net.createServer((client) => {
    let stage: 'greeting' | 'request' = 'greeting';
    client.on('error', () => undefined);
    client.on('data', (chunk: Buffer) => {
      if (stage === 'greeting') {
        client.write(Buffer.from([0x05, 0x00]));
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

describe('Gemini through a SOCKS5 proxy', () => {
  let fakeGemini: http.Server;
  let socks: net.Server;
  let proxyUrl: string;
  let baseUrl: string;
  let receivedUrl = '';

  beforeAll(async () => {
    fakeGemini = http.createServer((req, res) => {
      receivedUrl = req.url ?? '';
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          candidates: [{ content: { parts: [{ text: '# Summary\nThrough the tunnel.' }] } }],
        }),
      );
    });
    await new Promise<void>((resolve) => fakeGemini.listen(0, '127.0.0.1', () => resolve()));
    baseUrl = `http://127.0.0.1:${(fakeGemini.address() as AddressInfo).port}`;

    socks = await startSocks5Server();
    proxyUrl = `socks5://127.0.0.1:${(socks.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => socks.close(() => resolve()));
    await new Promise<void>((resolve) => fakeGemini.close(() => resolve()));
  });

  it('sends the summary request through the tunnel', async () => {
    const config = makeConfig();
    config.gemini.proxyUrl = proxyUrl;
    config.gemini.baseUrl = baseUrl;

    const summary = await summarize('prompt + transcript', config);

    expect(summary).toBe('# Summary\nThrough the tunnel.');
    expect(receivedUrl).toContain('/v1beta/models/gemini-3.8-flash:generateContent');
    expect(receivedUrl).toContain('key=test-gemini-key');
  });
});
