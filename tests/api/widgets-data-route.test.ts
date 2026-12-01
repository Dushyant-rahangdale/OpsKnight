import { describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const getWidgetData = vi.hoisted(() => vi.fn(async () => ({})));
vi.mock('next-auth', () => ({
  getServerSession: vi.fn(async () => ({ user: { email: 'u@example.com' } })),
}));
vi.mock('@/lib/auth', () => ({ getAuthOptions: vi.fn(async () => ({})) }));
vi.mock('@/lib/widget-data-provider', () => ({ getWidgetData }));
vi.mock('@/lib/dashboard-utils', () => ({
  buildRetainedDateFilter: vi.fn(async () => ({ window: { start: new Date(), end: new Date() } })),
}));
vi.mock('@/lib/prisma', () => ({
  default: {
    user: {
      findUnique: vi.fn(async () => ({
        id: 'u1',
        role: 'ADMIN',
        status: 'ACTIVE',
        teamMemberships: [],
      })),
    },
  },
}));

import { GET } from '@/app/api/widgets/data/route';

describe('GET /api/widgets/data', () => {
  it('ignores unknown status and urgency values instead of passing them to the database', async () => {
    await GET(new NextRequest('https://ops.example.test/api/widgets/data?status=FOO&urgency=NOPE'));
    expect(getWidgetData).toHaveBeenCalledWith(
      'u1',
      'ADMIN',
      expect.objectContaining({ status: undefined, urgency: undefined })
    );

    getWidgetData.mockClear();
    await GET(
      new NextRequest('https://ops.example.test/api/widgets/data?status=RESOLVED&urgency=HIGH')
    );
    expect(getWidgetData).toHaveBeenCalledWith(
      'u1',
      'ADMIN',
      expect.objectContaining({ status: 'RESOLVED', urgency: 'HIGH' })
    );
  });
});
