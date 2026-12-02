import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const findMany = vi.hoisted(() => vi.fn(async () => []));
vi.mock('@/lib/rbac', () => ({ assertAdmin: vi.fn(async () => ({ email: 'a@example.com' })) }));
vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: vi.fn(async () => ({ allowed: true, remaining: 59, resetAt: Date.now() })),
}));
vi.mock('@/lib/prisma', () => ({ default: { sLAPerformanceLog: { findMany } } }));

import { GET } from '@/app/api/admin/sla-performance/route';

const get = (period: string) =>
  GET(new NextRequest(`https://ops.example.test/api/admin/sla-performance?period=${period}`));

describe('GET /api/admin/sla-performance', () => {
  beforeEach(() => findMany.mockClear());

  it('uses an exact 24-hour window regardless of daylight-saving changes', async () => {
    const before = Date.now();
    await get('24h');
    const [args] = findMany.mock.calls[0] as unknown as [{ where: { timestamp: { gte: Date } } }];
    const windowMs = before - args.where.timestamp.gte.getTime();
    expect(Math.abs(windowMs - 24 * 3_600_000)).toBeLessThan(1_000);
  });

  it('refuses an unknown period instead of silently using 24h', async () => {
    const response = await get('90d');
    expect(response.status).toBe(400);
    expect(findMany).not.toHaveBeenCalled();
  });
});
