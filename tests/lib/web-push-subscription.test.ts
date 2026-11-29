import { createECDH, randomBytes } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { generateVAPIDKeys } from 'web-push';
import { assertSafeOutboundUrl, safeOutboundFetch } from '@/lib/network-security';
import { sendWebPushSafely } from '@/lib/web-push-subscription';

vi.mock('@/lib/network-security', () => ({
  assertSafeOutboundUrl: vi.fn(),
  safeOutboundFetch: vi.fn(),
}));

describe('Web Push transport', () => {
  it('sends the SDK-generated request through the guarded dispatcher', async () => {
    const endpoint = 'https://push.example.test/fixture';
    vi.mocked(assertSafeOutboundUrl).mockResolvedValue(new URL(endpoint));
    vi.mocked(safeOutboundFetch).mockResolvedValue(new Response(null, { status: 201 }));
    const receiver = createECDH('prime256v1');
    receiver.generateKeys();

    await sendWebPushSafely(
      {
        endpoint,
        keys: {
          p256dh: receiver.getPublicKey().toString('base64url'),
          auth: randomBytes(16).toString('base64url'),
        },
      },
      'fixture payload',
      { TTL: 60, vapidDetails: { subject: 'mailto:push@example.test', ...generateVAPIDKeys() } }
    );

    expect(assertSafeOutboundUrl).toHaveBeenCalledWith(endpoint, { requireHttps: true });
    expect(safeOutboundFetch).toHaveBeenCalledWith(
      endpoint,
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({
          Authorization: expect.stringMatching(/^vapid /),
          'Content-Encoding': 'aes128gcm',
        }),
        body: expect.any(Buffer),
      })
    );
  });
});
