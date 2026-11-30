import { describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { handleGrafanaWebhook } from '@/lib/integrations/grafana-webhook';
import { claimInboundDelivery } from '@/lib/integrations/request-security';

vi.mock('@/lib/prisma', () => ({
  __esModule: true,
  default: {
    integration: {
      findUnique: vi.fn().mockResolvedValue({
        id: 'int_1',
        enabled: true,
        serviceId: 'svc_1',
        signatureSecret: 'stored',
      }),
    },
  },
}));
vi.mock('@/lib/events', () => ({ processIntegrationBatch: vi.fn() }));
vi.mock('@/lib/integrations/handler', () => ({
  withIntegrationMiddleware: (_req: unknown, _type: unknown, fn: () => unknown) => fn(),
}));
vi.mock('@/lib/integrations/auth', () => ({
  activeSignatureSecrets: vi.fn().mockResolvedValue(['secret']),
}));
vi.mock('@/lib/integrations/signature-verification', () => ({
  verifyGrafanaSignature: vi.fn().mockReturnValue(true),
}));
vi.mock('@/lib/integrations/request-security', async importOriginal => ({
  ...(await importOriginal<typeof import('@/lib/integrations/request-security')>()),
  claimInboundDelivery: vi.fn(),
}));

describe('Grafana webhook delivery claim', () => {
  it('does not take a delivery lease for a malformed signed payload', async () => {
    const req = new NextRequest('https://x.test/api/integrations/grafana?integrationId=int_1', {
      method: 'POST',
      body: '{not json',
      headers: { 'x-grafana-alerting-signature': 'sig', 'x-grafana-delivery': 'd1' },
    });
    const res = await handleGrafanaWebhook(req, 'GRAFANA', 'Grafana');
    expect(res.status).toBe(400);
    expect(claimInboundDelivery).not.toHaveBeenCalled();
  });
});
