import { beforeEach, describe, expect, it, vi } from 'vitest';

const prismaMock = vi.hoisted(() => ({
  backgroundJob: { aggregate: vi.fn() },
  notification: { groupBy: vi.fn() },
  incidentMetricRollup: { findFirst: vi.fn() },
  mcpPolicy: { findUnique: vi.fn() },
  $queryRaw: vi.fn(),
}));

vi.mock('@/lib/prisma', () => ({ default: prismaMock }));
vi.mock('next-auth', () => ({ getServerSession: vi.fn().mockResolvedValue(null) }));
vi.mock('@/lib/auth', () => ({ getAuthOptions: vi.fn().mockResolvedValue({}) }));
vi.mock('@/lib/job-worker', () => ({ getJobWorkerStatus: () => ({ running: true }) }));
const schedulerStatus = vi.hoisted(() => vi.fn(async () => ({})));
vi.mock('@/lib/cron-scheduler', () => ({ getCronSchedulerStatus: schedulerStatus }));
vi.mock('@/lib/realtime-change-control-plane', () => ({
  getRealtimeControlPlaneStatus: () => ({}),
}));
vi.mock('@/lib/dashboard/dashboard-analytics-cache', () => ({
  getDashboardAnalyticsHealth: () => ({}),
}));
vi.mock('@/lib/database-workload', () => ({
  withMcpDatabase: (run: () => Promise<unknown>) => run(),
}));
vi.mock('@/lib/mcp/core/budget', () => ({ mcpSlotUsage: () => ({}) }));
vi.mock('@/lib/mcp/protocol/subscriptions', () => ({ mcpStreamUsage: () => ({}) }));
vi.mock('@/lib/mcp/core/kill-switch', () => ({ mcpForceDisabled: () => false }));

import { GET } from '@/app/api/health/deep/route';

describe('GET /api/health/deep notifications', () => {
  beforeEach(() => {
    process.env.PROMETHEUS_SCRAPE_TOKEN = 'deep-health-token';
    prismaMock.backgroundJob.aggregate.mockResolvedValue({
      _count: { id: 0 },
      _min: { scheduledAt: null },
    });
    prismaMock.incidentMetricRollup.findFirst.mockResolvedValue(null);
    prismaMock.mcpPolicy.findUnique.mockResolvedValue(null);
    prismaMock.$queryRaw.mockResolvedValue([]);
  });

  it('reports pending backlog age from PENDING rows only, with failures counted apart', async () => {
    const now = Date.now();
    prismaMock.notification.groupBy.mockResolvedValue([
      { status: 'PENDING', _count: { id: 2 }, _min: { createdAt: new Date(now - 30_000) } },
      { status: 'FAILED', _count: { id: 5 }, _min: { createdAt: new Date(now - 86_400_000) } },
    ]);

    const response = await GET(
      new Request('http://localhost/api/health/deep', {
        headers: { authorization: 'Bearer deep-health-token' },
      })
    );
    const body = await response.json();
    const notifications = (body.data ?? body).notifications;

    expect(notifications.pending).toBe(2);
    expect(notifications.failed).toBe(5);
    expect(notifications.oldestPendingAgeSeconds).toBeLessThan(120);
  });
  it('reports degraded instead of failing when the scheduler status throws', async () => {
    prismaMock.notification.groupBy.mockResolvedValue([]);
    schedulerStatus.mockRejectedValueOnce(new Error('lease table unavailable'));

    const response = await GET(
      new Request('http://localhost/api/health/deep', {
        headers: { authorization: 'Bearer deep-health-token' },
      })
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect((body.data ?? body).status).toBe('degraded');
    expect((body.data ?? body).scheduler).toEqual({ status: 'unavailable' });
  });
});
