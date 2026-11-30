import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { AuthorizationError, CAPABILITIES } from '@/lib/authorization';

const mocks = vi.hoisted(() => ({
  assertCapability: vi.fn(),
  findMany: vi.fn(),
}));

vi.mock('next-auth', () => ({ getServerSession: vi.fn().mockResolvedValue({ user: { id: 'u1' } }) }));
vi.mock('@/lib/auth', () => ({ getAuthOptions: vi.fn().mockResolvedValue({}) }));
vi.mock('@/lib/rbac', () => ({
  assertCapability: (...args: unknown[]) => mocks.assertCapability(...args),
  getCurrentAuthorizationActor: vi.fn().mockResolvedValue({ id: 'u1' }),
}));
vi.mock('@/lib/authorization-filters', () => ({ incidentReadWhere: () => ({ scoped: true }) }));
vi.mock('@/lib/app-url', () => ({ getAppUrl: vi.fn().mockResolvedValue('https://ops.example') }));
vi.mock('@/lib/prisma', () => ({
  default: { incident: { findMany: (...args: unknown[]) => mocks.findMany(...args) } },
}));

import { GET } from '@/app/api/incidents/export/route';

const incident = {
  id: 'inc1',
  title: 'Disk full',
  description: null,
  status: 'OPEN',
  priority: 'P2',
  urgency: 'HIGH',
  createdAt: new Date('2026-01-01T00:00:00Z'),
  updatedAt: new Date('2026-01-01T00:00:00Z'),
  acknowledgedAt: null,
  resolvedAt: null,
  service: { id: 's1', name: 'API' },
  assignee: null,
};

describe('GET /api/incidents/export', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.assertCapability.mockResolvedValue({ id: 'u1' });
    mocks.findMany.mockResolvedValue([incident]);
  });

  it('requires the incident.export capability', async () => {
    mocks.assertCapability.mockRejectedValue(
      new AuthorizationError('no', CAPABILITIES.INCIDENT_EXPORT)
    );
    const res = await GET(new NextRequest('http://internal:3000/api/incidents/export'));
    expect(res.status).toBe(403);
    expect(mocks.assertCapability).toHaveBeenCalledWith(CAPABILITIES.INCIDENT_EXPORT);
  });

  it('matches the list default view and links to the configured app URL', async () => {
    const res = await GET(new NextRequest('http://internal:3000/api/incidents/export'));
    expect(res.status).toBe(200);
    const where = mocks.findMany.mock.calls[0][0].where.AND[1];
    expect(where.NOT).toEqual({ status: 'SUPPRESSED', maintenanceWindowId: { not: null } });
    const body = await res.text();
    expect(body).toContain('https://ops.example/incidents/inc1');
    expect(body).not.toContain('internal:3000');
  });
});
