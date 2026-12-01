import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { getServerSession } from 'next-auth';
import { clearMetricsCache, collectWithTimeout, GET } from '@/lib/metrics/scrape';
import prisma from '@/lib/prisma';
import { collectIngestionQueueMetrics } from '@/lib/ingestion/metrics';
vi.mock('@/lib/ingestion/metrics', () => ({ collectIngestionQueueMetrics: vi.fn() }));

vi.mock('next-auth', () => ({
  getServerSession: vi.fn(),
}));
const authMocks = vi.hoisted(() => ({ assertAdmin: vi.fn(), isSessionActive: vi.fn() }));
vi.mock('@/lib/rbac', () => ({ assertAdmin: authMocks.assertAdmin }));
vi.mock('@/lib/session-registry', () => ({ isSessionActive: authMocks.isSessionActive }));

vi.mock('@/lib/auth', () => ({
  getAuthOptions: vi.fn().mockResolvedValue({}),
}));

vi.mock('@/lib/prisma', () => ({
  __esModule: true,
  default: {
    $queryRaw: vi.fn(),
    $executeRaw: vi.fn(),
    $transaction: vi.fn(),
    backgroundJob: {
      groupBy: vi.fn(),
    },
    incident: {
      count: vi.fn(),
      groupBy: vi.fn(),
      aggregate: vi.fn(),
    },
    incidentMetricRollup: { findFirst: vi.fn() },
    systemHealthSample: { findFirst: vi.fn() },
    user: {
      count: vi.fn(),
    },
    notification: {
      aggregate: vi.fn(),
      groupBy: vi.fn(),
      fields: { maxAttempts: 'maxAttempts-field-ref' },
    },
  },
}));

describe('API Route - Prometheus Metrics (/api/metrics)', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    vi.clearAllMocks();
    clearMetricsCache();
    vi.mocked(collectIngestionQueueMetrics).mockResolvedValue([]);
    vi.mocked(prisma.$transaction).mockImplementation(
      async operation => (operation as (tx: typeof prisma) => Promise<unknown>)(prisma) as never
    );
    vi.mocked(prisma.$queryRaw).mockResolvedValue([]);
    vi.mocked(prisma.backgroundJob.groupBy).mockResolvedValue([]);
    vi.mocked(prisma.incident.count).mockResolvedValue(0);
    vi.mocked(prisma.user.count).mockResolvedValue(0);
    vi.mocked(prisma.incident.groupBy).mockResolvedValue([] as never);
    vi.mocked(prisma.notification.groupBy).mockResolvedValue([] as never);
    vi.mocked(prisma.incidentMetricRollup.findFirst).mockResolvedValue(null);
    vi.mocked(prisma.systemHealthSample.findFirst).mockResolvedValue(null);
    process.env = { ...originalEnv };
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  it('exports persistent dead-letter and backlog evidence with automatic async mode', async () => {
    delete process.env.OPSKNIGHT_INGESTION_MODE;
    process.env.PROMETHEUS_SCRAPE_TOKEN = 'fixture-scrape';
    vi.mocked(collectIngestionQueueMetrics).mockResolvedValue([
      { status: 'DEAD', count: 2, oldestAgeSeconds: 180 },
      { status: 'PENDING', count: 3, oldestAgeSeconds: 120 },
    ]);
    const response = await GET(
      new Request('http://localhost/api/metrics', {
        headers: { Authorization: 'Bearer fixture-scrape' },
      })
    );
    const body = await response.text();
    expect(response.status).toBe(200);
    expect(body).toContain('opsknight_ingestion_enabled 1');
    expect(collectIngestionQueueMetrics).toHaveBeenCalledOnce();
    expect(body).toContain('opsknight_ingestion_unfinished{status="DEAD"} 2');
    expect(body).toContain('opsknight_ingestion_unfinished{status="PENDING"} 3');
    expect(body).toContain('opsknight_ingestion_oldest_unfinished_age_seconds 180');
    expect(body).toContain('opsknight_ingestion_metrics_collection_success 1');
  });

  it('marks unavailable ingestion evidence instead of claiming a healthy empty queue', async () => {
    process.env.OPSKNIGHT_INGESTION_MODE = 'postgres';
    process.env.PROMETHEUS_SCRAPE_TOKEN = 'fixture-scrape';
    vi.mocked(collectIngestionQueueMetrics).mockRejectedValue(new Error('Database unavailable'));
    const response = await GET(
      new Request('http://localhost/api/metrics', {
        headers: { Authorization: 'Bearer fixture-scrape' },
      })
    );
    const body = await response.text();
    expect(body).toContain('opsknight_ingestion_enabled 1');
    expect(body).toContain('opsknight_ingestion_metrics_collection_success 0');
    expect(body).not.toContain('opsknight_ingestion_unfinished{status="DEAD"} 0');
  });

  it('bounds a hung collector without waiting for its database promise', async () => {
    const hung = new Promise<never>(() => {});
    await expect(collectWithTimeout('hung', 5, () => hung)).rejects.toThrow(
      'Metrics collector timed out: hung'
    );
    await expect(collectWithTimeout('hung', 5, () => hung)).rejects.toThrow(
      'Metrics collector still running: hung'
    );
  });

  it('returns 401 when unauthenticated and no valid Bearer token provided', async () => {
    vi.mocked(getServerSession).mockResolvedValue(null);
    const req = new Request('http://localhost:3000/api/metrics');

    const res = await GET(req);
    expect(res.status).toBe(401);
    const text = await res.text();
    expect(text).toBe('Unauthorized');
  });

  it('allows access with valid PROMETHEUS_SCRAPE_TOKEN Bearer header', async () => {
    process.env.PROMETHEUS_SCRAPE_TOKEN = 'secret-scrape-token-123';

    vi.mocked(prisma.backgroundJob.groupBy).mockResolvedValue([
      { status: 'PENDING', _count: { id: 5 } },
      { status: 'PROCESSING', _count: { id: 2 } },
    ] as unknown as Awaited<ReturnType<typeof prisma.backgroundJob.groupBy>>);
    vi.mocked(prisma.incident.count).mockResolvedValue(3);
    vi.mocked(prisma.user.count).mockResolvedValue(10);

    const req = new Request('http://localhost:3000/api/metrics', {
      headers: {
        authorization: 'Bearer secret-scrape-token-123',
      },
    });

    const res = await GET(req);
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('text/plain; version=0.0.4; charset=utf-8');

    const text = await res.text();
    expect(text).toContain('opsknight_build_info');
    expect(text).toContain('opsknight_active_incidents 3');
    expect(text).toContain('opsknight_active_users 10');
    expect(text).toContain('opsknight_job_queue{status="pending"} 5');
    expect(text).toContain('opsknight_job_queue{status="processing"} 2');
  });

  it('exports receipt lifecycle counts without recipient or provider-event labels', async () => {
    process.env.PROMETHEUS_SCRAPE_TOKEN = 'receipt-metric-test';
    vi.mocked(prisma.$queryRaw).mockImplementation((async (query: unknown) => {
      if (JSON.stringify(query).includes('NotificationProviderFeedback'))
        return [{ pending: BigInt(7), retried: BigInt(3), quarantined: BigInt(2) }];
      return [];
    }) as never);
    const response = await GET(
      new Request('http://localhost/api/metrics', {
        headers: { authorization: 'Bearer receipt-metric-test' },
      })
    );
    const body = await response.text();
    expect(response.status).toBe(200);
    expect(body).toContain('opsknight_provider_feedback_pending 7');
    expect(body).toContain('opsknight_provider_feedback_retried 3');
    expect(body).toContain('opsknight_provider_feedback_quarantined 2');
    expect(body).not.toMatch(/opsknight_provider_feedback_\w+\{/);
  });
  it('omits receipt gauges when their collector fails instead of reporting a false zero', async () => {
    process.env.PROMETHEUS_SCRAPE_TOKEN = 'receipt-metric-test';
    vi.mocked(prisma.$queryRaw).mockImplementation((async (query: unknown) => {
      if (JSON.stringify(query).includes('NotificationProviderFeedback'))
        throw new Error('receipt collector unavailable');
      return [];
    }) as never);
    const response = await GET(
      new Request('http://localhost/api/metrics', {
        headers: { authorization: 'Bearer receipt-metric-test' },
      })
    );
    const body = await response.text();
    expect(response.status).toBe(200);
    expect(body).not.toMatch(/opsknight_provider_feedback_pending \d/);
    expect(Number(body.match(/opsknight_metrics_collection_errors (\d+)/)?.[1])).toBeGreaterThan(0);
  });
  it('refuses an administrator whose individual session was revoked', async () => {
    authMocks.assertAdmin.mockResolvedValue({ id: 'admin-1' });
    vi.mocked(getServerSession).mockResolvedValue({ user: { id: 'admin-1', sessionId: 's-1' } });
    authMocks.isSessionActive.mockResolvedValue(false);

    const res = await GET(new Request('http://localhost:3000/api/metrics'));

    expect(res.status).toBe(401);
    expect(authMocks.isSessionActive).toHaveBeenCalledWith('admin-1', 's-1');
  });

  it('refuses a JWT that still says ADMIN when the database no longer grants it', async () => {
    authMocks.assertAdmin.mockRejectedValue(new Error('Unauthorized. Admin access required.'));
    vi.mocked(getServerSession).mockResolvedValue({
      user: { id: 'admin-1', role: 'ADMIN', sessionId: 's-1' },
    });

    const res = await GET(new Request('http://localhost:3000/api/metrics'));

    expect(res.status).toBe(401);
  });

  it('allows access with authenticated user session', async () => {
    authMocks.assertAdmin.mockResolvedValue({ id: 'admin-1' });
    authMocks.isSessionActive.mockResolvedValue(true);
    vi.mocked(getServerSession).mockResolvedValue({
      user: { id: 'admin-1', email: 'admin@example.com', role: 'ADMIN', sessionId: 's-1' },
    });

    vi.mocked(prisma.backgroundJob.groupBy).mockResolvedValue([]);
    vi.mocked(prisma.incident.count).mockResolvedValue(0);
    vi.mocked(prisma.user.count).mockResolvedValue(1);

    const req = new Request('http://localhost:3000/api/metrics');

    const res = await GET(req);
    expect(res.status).toBe(200);

    const text = await res.text();
    expect(text).toContain('opsknight_active_incidents 0');
    expect(text).toContain('opsknight_active_users 1');
  });

  it('exports durable legacy SLA fallback usage without high-cardinality labels', async () => {
    process.env.PROMETHEUS_SCRAPE_TOKEN = 'secret-scrape-token-123';
    vi.mocked(prisma.$queryRaw)
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ count: BigInt(7), lastSeenAt: new Date(Date.now() - 5_000) }])
      .mockResolvedValueOnce([{ count: BigInt(2), lastSeenAt: new Date(Date.now() - 3_000) }]);
    vi.mocked(prisma.backgroundJob.groupBy).mockResolvedValue([]);
    vi.mocked(prisma.incident.count).mockResolvedValue(0);
    vi.mocked(prisma.user.count).mockResolvedValue(1);

    const response = await GET(
      new Request('http://localhost:3000/api/metrics', {
        headers: { authorization: 'Bearer secret-scrape-token-123' },
      })
    );
    const text = await response.text();

    expect(text).toContain('opsknight_incident_sla_legacy_captures 7');
    const lastSeenLine = text
      .split('\n')
      .find(line =>
        line.startsWith('opsknight_incident_sla_legacy_capture_last_seen_age_seconds ')
      );
    expect(Number(lastSeenLine?.split(' ').at(1))).toBeGreaterThanOrEqual(5);
    expect(Number(lastSeenLine?.split(' ').at(1))).toBeLessThan(10);
    expect(text).toContain('opsknight_incident_sla_legacy_ack_mutations_total 2');
    const mutationLastSeenLine = text
      .split('\n')
      .find(line =>
        line.startsWith('opsknight_incident_sla_legacy_ack_mutation_last_seen_age_seconds ')
      );
    expect(Number(mutationLastSeenLine?.split(' ').at(1))).toBeGreaterThanOrEqual(3);
    expect(Number(mutationLastSeenLine?.split(' ').at(1))).toBeLessThan(10);
  });
  it('counts ambiguous UNKNOWN pages as undelivered and leaves out terminal FAILED ones', async () => {
    process.env.PROMETHEUS_SCRAPE_TOKEN = 'notification-backlog-test';
    vi.mocked(prisma.notification.aggregate).mockResolvedValue({
      _count: { id: 4 },
      _min: { createdAt: new Date(Date.now() - 90_000) },
    } as never);
    const response = await GET(
      new Request('http://localhost:3000/api/metrics', {
        headers: { authorization: 'Bearer notification-backlog-test' },
      })
    );
    const text = await response.text();

    const [args] = vi.mocked(prisma.notification.aggregate).mock.calls[0] as unknown as [
      { where: unknown },
    ];
    expect(args.where).toEqual({
      OR: [
        { status: { in: ['PENDING', 'UNKNOWN'] } },
        // Only failures with attempts left are retried; the rest are terminal.
        { status: 'FAILED', attempts: { lt: 'maxAttempts-field-ref' } },
      ],
    });
    expect(text).toContain('opsknight_notifications_undelivered 4');
    const ageLine = text
      .split('\n')
      .find(line => line.startsWith('opsknight_notifications_oldest_undelivered_age_seconds '));
    expect(Number(ageLine?.split(' ').at(1))).toBeGreaterThanOrEqual(90);
  });
  it('counts overdue escalations exactly as the escalation worker selects them', async () => {
    process.env.PROMETHEUS_SCRAPE_TOKEN = 'escalation-backlog-test';
    vi.mocked(prisma.incident.aggregate).mockResolvedValue({
      _count: { id: 0 },
      _min: { nextEscalationAt: null },
    } as never);
    await GET(
      new Request('http://localhost:3000/api/metrics', {
        headers: { authorization: 'Bearer escalation-backlog-test' },
      })
    );

    const [args] = vi.mocked(prisma.incident.aggregate).mock.calls[0] as unknown as [
      { where: Record<string, unknown> },
    ];
    expect(args.where).toMatchObject({ status: 'OPEN', escalationStatus: 'ESCALATING' });
  });
  it('exports Automation maintenance queues separately from other scheduled tasks', async () => {
    process.env.PROMETHEUS_SCRAPE_TOKEN = 'automation-metrics-test';
    vi.mocked(prisma.$queryRaw).mockImplementation(
      query =>
        Promise.resolve(
          String(query).includes('AUTOMATION_OBSERVE')
            ? [{ observations: BigInt(12), oldestAge: 45, rollupLag: 30, retention: BigInt(1) }]
            : []
        ) as ReturnType<typeof prisma.$queryRaw>
    );
    const response = await GET(
      new Request('http://localhost:3000/api/metrics', {
        headers: { authorization: 'Bearer automation-metrics-test' },
      })
    );
    const text = await response.text();
    expect(text).toContain('opsknight_automation_observation_queue_depth 12');
    expect(text).toContain('opsknight_automation_observation_oldest_age_seconds 45');
    expect(text).toContain('opsknight_automation_shadow_rollup_lag_seconds 30');
    expect(text).toContain('opsknight_automation_retention_pending 1');
  });

  async function scrape(token = 'incident-metrics-test') {
    process.env.PROMETHEUS_SCRAPE_TOKEN = token;
    const response = await GET(
      new Request('http://localhost:3000/api/metrics', {
        headers: { authorization: `Bearer ${token}` },
      })
    );
    return response.text();
  }

  it('does not count a fresh install without rollups as a failed collector', async () => {
    vi.mocked(prisma.incidentMetricRollup.findFirst).mockResolvedValue(null);
    const text = await scrape();
    expect(text).not.toContain('opsknight_rollup_freshness_age_seconds');
    // The rollup and health-sample collectors answered "nothing yet"; neither is an error.
    const errors = text
      .split('\n')
      .find(line => line.startsWith('opsknight_metrics_collection_errors '));
    const withoutFix = await (async () => {
      clearMetricsCache();
      vi.mocked(prisma.incidentMetricRollup.findFirst).mockRejectedValue(new Error('down'));
      return scrape();
    })();
    const errorsWhenDown = withoutFix
      .split('\n')
      .find(line => line.startsWith('opsknight_metrics_collection_errors '));
    expect(Number(errorsWhenDown?.split(' ')[1])).toBe(Number(errors?.split(' ')[1]) + 1);
  });

  it('exports open incidents by status and urgency, response times and notification outcomes', async () => {
    vi.mocked(prisma.incident.groupBy).mockResolvedValue([
      { status: 'OPEN', urgency: 'HIGH', _count: { id: 3 } },
      { status: 'ACKNOWLEDGED', urgency: 'LOW', _count: { id: 1 } },
    ] as never);
    vi.mocked(prisma.notification.groupBy).mockResolvedValue([
      { channel: 'SMS', status: 'FAILED', _count: { id: 2 } },
    ] as never);
    vi.mocked(prisma.$queryRaw).mockImplementation(
      query =>
        Promise.resolve(
          String(query).includes('acknowledgedAt')
            ? [{ opened: 7, ackP50: 30, ackP95: 240, resolveP50: 900, resolveP95: null }]
            : []
        ) as ReturnType<typeof prisma.$queryRaw>
    );

    const text = await scrape();

    expect(text).toContain('opsknight_incidents_open{status="open",urgency="high"} 3');
    expect(text).toContain('opsknight_incidents_open{status="acknowledged",urgency="low"} 1');
    expect(text).toContain('opsknight_incidents_opened_last_24h 7');
    expect(text).toContain('opsknight_incident_time_to_acknowledge_seconds{quantile="0.95"} 240');
    expect(text).toContain('opsknight_incident_time_to_resolve_seconds{quantile="0.5"} 900');
    expect(text).not.toContain('opsknight_incident_time_to_resolve_seconds{quantile="0.95"}');
    expect(text).toContain('opsknight_notifications_last_24h{channel="sms",status="failed"} 2');
  });

  it('exports the latest recorded System Health verdict and process metrics', async () => {
    vi.mocked(prisma.systemHealthSample.findFirst).mockResolvedValue({
      at: new Date(Date.now() - 60_000),
      overall: 'degraded',
      scorePercent: 91.5,
      failingCheckIds: ['jobs'],
    } as never);

    const text = await scrape();

    expect(text).toContain('opsknight_health_status 2');
    expect(text).toContain('opsknight_health_score_percent 91.5');
    expect(text).toContain('opsknight_health_check_failing{check="jobs"} 1');
    expect(text).toContain('opsknight_health_check_failing{check="database"} 0');
    expect(text).toMatch(/opsknight_health_sample_age_seconds (59|6\d)/);
    expect(text).toMatch(/opsknight_process_resident_memory_bytes \d+/);
    expect(text).toMatch(/opsknight_process_uptime_seconds [\d.]+/);
  });
});
