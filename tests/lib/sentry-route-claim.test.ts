import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const mocks = vi.hoisted(() => ({
  claim: vi.fn(),
  findUnique: vi.fn(),
}));

vi.mock('@/lib/prisma', () => ({ default: { integration: { findUnique: mocks.findUnique } } }));
vi.mock('@/lib/integrations/handler', () => ({
  withIntegrationMiddleware: (_req: unknown, _type: unknown, run: () => unknown) => run(),
}));
vi.mock('@/lib/integrations/auth', () => ({ activeSignatureSecrets: async () => ['s'] }));
vi.mock('@/lib/integrations/signature-verification', () => ({ verifySentrySignature: () => true }));
vi.mock('@/lib/events', () => ({ processIntegrationEvent: vi.fn() }));
vi.mock('@/lib/integrations/request-security', async importOriginal => ({
  ...(await importOriginal<typeof import('@/lib/integrations/request-security')>()),
  claimInboundDelivery: mocks.claim,
}));

import { POST } from '@/app/api/integrations/sentry/route';

describe('Sentry route delivery claim', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.findUnique.mockResolvedValue({
      id: 'int-1',
      enabled: true,
      serviceId: 'svc-1',
      signatureSecret: 'enc',
    });
  });

  it('does not claim the delivery when the body is malformed', async () => {
    const req = new NextRequest('https://x.test/api/integrations/sentry?integrationId=int-1', {
      method: 'POST',
      body: '{not json',
      headers: { 'sentry-hook-signature': 'sig', 'request-id': 'req-1' },
    });
    const res = await POST(req);
    expect(res.status).toBe(400);
    expect(mocks.claim).not.toHaveBeenCalled();
  });
});
