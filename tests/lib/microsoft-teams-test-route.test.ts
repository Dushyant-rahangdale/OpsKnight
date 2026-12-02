import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const mocks = vi.hoisted(() => ({
  checkRateLimit: vi.fn(),
  emitAuditEvent: vi.fn(),
  send: vi.fn(),
}));

vi.mock('@/lib/rbac', () => ({
  getCurrentUser: async () => ({ id: 'u1', name: 'Ann' }),
  assertCanModifyService: async () => undefined,
}));
vi.mock('@/lib/prisma', () => ({
  default: {
    microsoftTeamsDestination: {
      findFirst: async () => ({
        id: 'd1',
        serviceId: 's1',
        tenantId: 'tn',
        teamId: 't1',
        channelId: 'c1',
      }),
    },
    service: { findUnique: async () => ({ name: 'API' }) },
  },
}));
vi.mock('@/lib/app-url', () => ({ getAppUrl: async () => 'https://ops.test' }));
vi.mock('@/lib/rate-limit', () => ({ checkRateLimit: mocks.checkRateLimit }));
vi.mock('@/lib/audit', () => ({ emitAuditEvent: mocks.emitAuditEvent }));
vi.mock('@/lib/microsoft-teams/client', () => ({ sendMicrosoftTeamsIncidentCard: mocks.send }));

import { POST } from '@/app/api/microsoft-teams/test/route';

const request = () =>
  new NextRequest('https://ops.test/api/microsoft-teams/test', {
    method: 'POST',
    body: JSON.stringify({ serviceId: 's1' }),
  });

describe('POST /api/microsoft-teams/test', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.emitAuditEvent.mockResolvedValue(undefined);
    mocks.send.mockResolvedValue({ success: true, providerMessageId: 'm1' });
  });

  it('rate-limits test sends per user', async () => {
    mocks.checkRateLimit.mockResolvedValue({ allowed: false });
    const res = await POST(request());
    expect(res.status).toBe(429);
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it('audits a sent test card', async () => {
    mocks.checkRateLimit.mockResolvedValue({ allowed: true });
    const res = await POST(request());
    expect(res.status).toBe(200);
    expect(mocks.emitAuditEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'microsoft_teams.test_sent',
        target: { type: 'SERVICE', id: 's1' },
      })
    );
  });
});
