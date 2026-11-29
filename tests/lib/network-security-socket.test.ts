import http from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  safeOutboundFetch,
  safeOutboundFetchManual,
  safeOutboundLookup,
} from '@/lib/network-security';

async function withLocalServer(
  handler: http.RequestListener,
  fn: (port: number) => Promise<void>
): Promise<void> {
  const server = http.createServer(handler);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') {
    server.close();
    throw new Error('Expected IPv4 server address');
  }
  try {
    await fn(address.port);
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
}

describe('outbound Undici socket integration', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('dispatches real requests through the Undici Agent and enforces redirect modes', async () => {
    await withLocalServer(
      (req, res) => {
        if (req.url === '/redirect') {
          res.writeHead(302, { Location: '/final' });
          res.end();
          return;
        }
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        res.end(`ok:${req.method}:${req.url}`);
      },
      async port => {
        vi.stubEnv('OPSKNIGHT_LOAD_TEST_ALLOW_HOSTS', 'socket-allow.test');

        const response = await safeOutboundFetch(`http://socket-allow.test:${port}/ping`, {
          method: 'POST',
        });
        expect(response.status).toBe(200);
        expect(await response.text()).toBe('ok:POST:/ping');

        await expect(
          safeOutboundFetch(`http://socket-allow.test:${port}/redirect`)
        ).rejects.toThrow();

        const manual = await safeOutboundFetchManual(
          new URL(`http://socket-allow.test:${port}/redirect`)
        );
        expect(manual.status).toBe(302);
        expect(manual.headers.get('location')).toBe('/final');
        await manual.body?.cancel();
      }
    );
  });

  it('blocks loopback IP answers inside safeOutboundLookup at the socket layer', async () => {
    await expect(
      new Promise<void>((resolve, reject) => {
        safeOutboundLookup('127.0.0.1', { all: true }, error => {
          if (error) reject(error);
          else resolve();
        });
      })
    ).rejects.toThrow('restricted network address');
  });
});
