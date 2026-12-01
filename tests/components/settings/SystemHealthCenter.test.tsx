import { act, render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import SystemHealthCenter, {
  attentionChecks,
  formatHistoryHour,
} from '@/components/settings/SystemHealthCenter';
import type { AdminHealthReport } from '@/lib/admin-health';
import { notify } from '@/lib/toast';

vi.mock('@/app/(app)/settings/system/actions', () => ({
  refreshAdminHealthAction: vi.fn(),
  refreshSingleHealthCheckAction: vi.fn(),
}));

vi.mock('@/lib/toast', () => ({
  notify: {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
  },
}));

/** Healthy checks are compact rows; open one to see its full card. */
const expandRow = (label: string) =>
  fireEvent.click(screen.getByRole('button', { name: name => name.startsWith(label) }));

const mockReport: AdminHealthReport = {
  generatedAt: '2026-09-02T12:00:00.000Z',
  overall: 'degraded',
  history: [
    {
      timestamp: '2026-09-02T11:00:00.000Z',
      hourLabel: '11:00',
      status: 'healthy',
      scorePercent: 100,
    },
    {
      timestamp: '2026-09-02T12:00:00.000Z',
      hourLabel: '12:00',
      status: 'degraded',
      scorePercent: 85,
    },
  ],
  checks: [
    {
      id: 'database',
      label: 'PostgreSQL Database',
      category: 'database',
      status: 'healthy',
      summary: 'PostgreSQL responded in 12 ms.',
      details: ['Connection check passed.'],
      telemetry: {
        latencyMs: 12,
        latencyThresholdMs: 1000,
        rawPayload: { latencyMs: 12, pingQuery: 'SELECT 1' },
      },
      action: { label: 'Monitoring guide', href: 'https://opsknight.com/docs/monitoring' },
    },
    {
      id: 'database-capacity',
      label: 'Database capacity',
      category: 'database',
      status: 'healthy',
      summary: '15 of 100 connections in use (15%).',
      details: ['Active connections: 4', 'Database size: 45.2 MiB'],
      telemetry: {
        poolUtilization: {
          used: 15,
          max: 100,
          percent: 15,
          active: 4,
          sizeFormatted: '45.2 MiB',
          longTx: 0,
        },
      },
    },
    {
      id: 'migrations',
      label: 'Database migrations',
      category: 'database',
      status: 'degraded',
      summary: '2 packaged migration(s) are not applied.',
      details: ['Applied records: 28', 'Pending: 20260901_add_quiet_hours'],
      commandSnippet: {
        command: 'npx prisma migrate deploy',
        description: 'Deploy packaged Prisma migrations to PostgreSQL',
        steps: [
          'Take a full database snapshot or backup before migrating.',
          'Run "npx prisma migrate deploy" in your terminal or container.',
          'Run "npx prisma migrate status" to confirm all migrations applied successfully.',
        ],
      },
    },
    {
      id: 'scheduler',
      label: 'Scheduler and workers',
      category: 'workers',
      status: 'degraded',
      summary: 'No recent successful scheduler heartbeat.',
      details: ['Last run: 15 minutes ago'],
      action: { label: 'Maintenance guide', href: 'https://opsknight.com/docs/maintenance' },
    },
    {
      id: 'jobs',
      label: 'Background jobs',
      category: 'workers',
      status: 'unhealthy',
      summary: '12 pending, 1 failed.',
      details: ['Processing longer than 10 minutes: 1'],
      telemetry: {
        queueDistribution: {
          pending: 12,
          processing: 2,
          failed: 1,
          overdue: 0,
          stale: 1,
        },
      },
    },
    {
      id: 'sla-performance',
      label: 'SLA query performance',
      category: 'workers',
      status: 'healthy',
      summary: '142 queries in 24 hours; p95 180 ms.',
      details: ['Average: 45 ms', 'p50: 32 ms'],
      telemetry: {
        slaMetrics: {
          p95Ms: 180,
          p50Ms: 32,
          avgMs: 45,
          sampleCount: 142,
          windowLabel: '1h',
          p95Ms24h: 240,
          sampleCount24h: 21216,
          maxMs: 520,
          slowCount: 0,
          trend: 'improving',
        },
      },
    },
    {
      id: 'escalations',
      label: 'Escalation backlog',
      category: 'workers',
      status: 'healthy',
      summary: 'No escalation steps are overdue.',
      details: ['Stale processing locks: 0'],
    },
    {
      id: 'paging-configuration',
      label: 'Paging configuration coverage',
      category: 'alerting',
      status: 'healthy',
      summary: 'All 8 services have an escalation policy with at least one step.',
      details: ['Without an escalation policy: none'],
    },
    {
      id: 'notifications',
      label: 'Notification providers',
      category: 'alerting',
      status: 'healthy',
      summary: '3 enabled provider(s); 0 failed delivery record(s).',
      details: ['Pending longer than 5 minutes: 0'],
    },
    {
      id: 'integrations',
      label: 'Inbound integrations',
      category: 'alerting',
      status: 'healthy',
      summary: '5 enabled integration(s); 0% in-process error rate.',
      details: ['Integrations with recorded errors: none'],
    },
    {
      id: 'public-url',
      label: 'Public URL',
      category: 'security',
      status: 'healthy',
      summary: 'Canonical origin: https://ops.example.com',
      details: ['Database setting: https://ops.example.com'],
    },
    {
      id: 'encryption',
      label: 'Encryption configuration',
      category: 'security',
      status: 'healthy',
      summary: 'A valid 32-byte hexadecimal encryption key is configured.',
      details: ['Key material and fingerprints are never displayed.'],
    },
    {
      id: 'version',
      label: 'Version and upgrades',
      category: 'platform',
      status: 'healthy',
      summary: 'Running 1.4.0; no newer stable release was found.',
      details: ['Release discovery uses public GitHub Releases API.'],
    },
  ],
};

describe('formatHistoryHour', () => {
  it('shows the bucket start in the viewer time zone with the zone named', () => {
    const label = formatHistoryHour('2026-09-05T14:00:00.000Z', 'Asia/Kolkata');
    expect(label).toContain('19:30');
    expect(label).toMatch(/GMT\+5:30|IST/);
    expect(formatHistoryHour('2026-09-05T14:00:00.000Z', 'UTC')).toContain('14:00');
  });
});

describe('SystemHealthCenter', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    Object.assign(navigator, {
      clipboard: {
        writeText: vi.fn().mockResolvedValue(undefined),
      },
    });
  });

  it('renders overall health status, history ribbon, and metric summary counts inside DetailHeroBanner', () => {
    render(<SystemHealthCenter initialReport={mockReport} />);

    expect(screen.getByRole('heading', { name: 'System Health Center' })).toBeInTheDocument();
    expect(screen.getAllByText('Needs Attention').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('24-Hour Recorded Signal Trend')).toBeInTheDocument();
    expect(screen.getByText('• 92.5% Signal Score')).toBeInTheDocument();
    expect(screen.getByText(/not an uptime SLO/i)).toBeInTheDocument();
    expect(screen.getByText('24 hours ago')).toBeInTheDocument();
    expect(screen.getByText('12 hours ago')).toBeInTheDocument();
    expect(screen.getByText('Now')).toBeInTheDocument();
    // Three checks need attention; ten of thirteen pass.
    expect(screen.getAllByText('10 of 13').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByRole('heading', { name: /needs attention/i })).toHaveTextContent('3 checks');
  });

  it('calculates dynamic uptime percentage and displays sample status in ribbon', () => {
    const perfectReport: AdminHealthReport = {
      ...mockReport,
      overall: 'healthy',
      history: [
        {
          timestamp: '2026-09-02T11:00:00.000Z',
          hourLabel: '11:00',
          status: 'healthy',
          scorePercent: 100,
        },
        {
          timestamp: '2026-09-02T12:00:00.000Z',
          hourLabel: '12:00',
          status: 'healthy',
          scorePercent: 100,
        },
      ],
    };
    render(<SystemHealthCenter initialReport={perfectReport} />);
    expect(screen.getByText('• 100% Signal Score')).toBeInTheDocument();
  });

  it('scores the trend only from hours that were read, so an unreadable hour does not drag it down', () => {
    const report: AdminHealthReport = {
      ...mockReport,
      overall: 'healthy',
      history: [
        {
          timestamp: '2026-09-02T10:00:00.000Z',
          hourLabel: '10:00 UTC',
          status: 'unknown',
          scorePercent: 0,
          reason: '1 historical evidence source(s) unavailable',
        },
        {
          timestamp: '2026-09-02T11:00:00.000Z',
          hourLabel: '11:00 UTC',
          status: 'healthy',
          scorePercent: 100,
        },
      ],
    };
    render(<SystemHealthCenter initialReport={report} />);
    expect(screen.getByText('• 100% Signal Score')).toBeInTheDocument();
  });

  it('says there is no trend score when no hour could be read', () => {
    const report: AdminHealthReport = {
      ...mockReport,
      history: [
        {
          timestamp: '2026-09-02T11:00:00.000Z',
          hourLabel: '11:00 UTC',
          status: 'unknown',
          scorePercent: 0,
        },
      ],
    };
    render(<SystemHealthCenter initialReport={report} />);
    expect(screen.getByText('• No signal score')).toBeInTheDocument();
  });

  it('renders visual telemetry gauges, latency pills, and queue distribution bars', () => {
    render(<SystemHealthCenter initialReport={mockReport} />);

    // One row opens at a time.
    expandRow('PostgreSQL Database');
    expect(screen.getByText('12ms')).toBeInTheDocument();
    expandRow('SLA query performance');
    expect(screen.getByText('p95 1h: 180ms')).toBeInTheDocument();
    expandRow('Database capacity');
    expect(screen.getByText('Pool Utilization')).toBeInTheDocument();
    expect(screen.getByText('15 / 100 (15%)')).toBeInTheDocument();

    // Failing jobs are already a full card in the attention section.
    expect(screen.getByText('Queue Distribution')).toBeInTheDocument();
    expect(screen.getByText('Pending: 12')).toBeInTheDocument();
  });

  it('renders migration command box and copies command to clipboard', () => {
    render(<SystemHealthCenter initialReport={mockReport} />);

    expect(screen.getByText('npx prisma migrate deploy')).toBeInTheDocument();

    const copyBtn = screen.getByRole('button', { name: /copy command/i });
    fireEvent.click(copyBtn);

    expect(navigator.clipboard.writeText).toHaveBeenCalledWith('npx prisma migrate deploy');
  });

  it('opens technical diagnostics inspector modal on Inspect click', () => {
    render(<SystemHealthCenter initialReport={mockReport} />);
    expandRow('PostgreSQL Database');

    const inspectBtn = screen.getByRole('button', { name: /inspect postgresql database/i });
    fireEvent.click(inspectBtn);

    expect(screen.getByText('Live JSON Telemetry Payload')).toBeInTheDocument();
    expect(screen.getByText(/Diagnostic Facts/)).toBeInTheDocument();
  });

  it('shows failing checks as full cards first and every check as a row grouped by area', () => {
    render(<SystemHealthCenter initialReport={mockReport} />);

    const attention = screen.getByRole('region', { name: /needs attention/i });
    expect(attention).toHaveTextContent('Background jobs');
    expect(attention).toHaveTextContent('Scheduler and workers');
    expect(attention).not.toHaveTextContent('PostgreSQL Database');

    const all = screen.getByRole('region', { name: /all checks/i });
    expect(all).toHaveTextContent('Database & Storage');
    expect(all).toHaveTextContent('Encryption configuration');
    // A healthy row stays compact until opened.
    expect(screen.queryByText('Pool Utilization')).not.toBeInTheDocument();
    expandRow('Database capacity');
    expect(screen.getByText('Pool Utilization')).toBeInTheDocument();
  });

  it('puts required missing evidence in attention, but not optional or no-data checks', () => {
    const checks = mockReport.checks.map(check =>
      check.id === 'sla-performance'
        ? { ...check, status: 'unknown' as const }
        : check.id === 'version'
          ? { ...check, status: 'unknown' as const, required: false }
          : check
    );
    const ids = attentionChecks(checks).map(check => check.id);
    expect(ids).toContain('sla-performance');
    expect(ids).not.toContain('version');
    // Worst first.
    expect(ids[0]).toBe('jobs');
  });

  it('keeps the ingestion controls reachable when ingestion was not checked', () => {
    const checks = [
      ...mockReport.checks,
      {
        id: 'ingestion',
        label: 'Event ingestion',
        category: 'alerting' as const,
        status: 'unknown' as const,
        blockedBy: 'database',
        summary: 'Not checked: PostgreSQL is unavailable.',
        details: [],
      },
    ];
    render(
      <SystemHealthCenter
        initialReport={{ ...mockReport, checks }}
        ingestionDetails={<p>Ingestion queue controls</p>}
      />
    );

    expect(screen.queryByText('Ingestion queue controls')).not.toBeInTheDocument();
    expandRow('Event ingestion');
    expect(screen.getByText('Ingestion queue controls')).toBeInTheDocument();
  });

  it('mounts the ingestion controls once when ingestion needs attention', () => {
    const checks = [
      ...mockReport.checks,
      {
        id: 'ingestion',
        label: 'Event ingestion',
        category: 'alerting' as const,
        status: 'unhealthy' as const,
        summary: '2 accepted event(s) failed permanently.',
        details: [],
      },
    ];
    render(
      <SystemHealthCenter
        initialReport={{ ...mockReport, checks }}
        ingestionDetails={<p>Ingestion queue controls</p>}
      />
    );

    expect(screen.getAllByText('Ingestion queue controls')).toHaveLength(1);
    expandRow('Event ingestion');
    expect(screen.getAllByText('Ingestion queue controls')).toHaveLength(1);
  });

  it('collapses checks skipped because PostgreSQL is down into one line', () => {
    render(
      <SystemHealthCenter
        initialReport={{
          ...mockReport,
          overall: 'unhealthy',
          checks: mockReport.checks.map(check =>
            check.id === 'database'
              ? { ...check, status: 'unhealthy' as const, summary: 'PostgreSQL is unavailable.' }
              : check.category === 'database' || check.category === 'workers'
                ? {
                    ...check,
                    status: 'unknown' as const,
                    blockedBy: 'database',
                    summary: 'Not checked: PostgreSQL is unavailable.',
                    telemetry: undefined,
                  }
                : check
          ),
        }}
      />
    );

    const attention = screen.getByRole('region', { name: /needs attention/i });
    expect(attention).toHaveTextContent('1 check · 6 not checked');
    expect(attention).toHaveTextContent('6 checks not run until PostgreSQL Database recovers');
    expect(screen.getAllByText('Not checked').length).toBe(6);
  });

  it('re-runs diagnostics when clicking the Re-run Diagnostics button', async () => {
    const { refreshAdminHealthAction } = await import('@/app/(app)/settings/system/actions');
    vi.mocked(refreshAdminHealthAction).mockResolvedValue({
      report: {
        ...mockReport,
        overall: 'healthy',
        checks: mockReport.checks.map(c => ({ ...c, status: 'healthy' })),
      },
    });

    render(<SystemHealthCenter initialReport={mockReport} />);

    const rerunBtn = screen.getByRole('button', { name: /re-run diagnostics/i });
    fireEvent.click(rerunBtn);

    await waitFor(() => {
      expect(refreshAdminHealthAction).toHaveBeenCalledTimes(1);
    });
    expect(refreshAdminHealthAction).toHaveBeenCalledWith({ live: false });
  });

  it('applies the fresh report and says so when a re-tested check is missing from it', async () => {
    const { refreshSingleHealthCheckAction } = await import('@/app/(app)/settings/system/actions');
    vi.mocked(refreshSingleHealthCheckAction).mockResolvedValue({
      check: null,
      report: {
        ...mockReport,
        overall: 'unhealthy',
        checks: mockReport.checks.filter(check => check.id !== 'database-capacity'),
      },
    });

    render(<SystemHealthCenter initialReport={mockReport} />);
    expandRow('Database capacity');
    fireEvent.click(screen.getByRole('button', { name: /re-test database capacity/i }));

    await waitFor(() => {
      expect(notify.error).toHaveBeenCalledWith(
        expect.stringContaining('not part of the latest run')
      );
      expect(screen.queryByText('Database capacity')).not.toBeInTheDocument();
    });
  });

  it('switches to the 7-day view and lists what was not passing for a selected bar', () => {
    render(
      <SystemHealthCenter
        initialReport={{
          ...mockReport,
          history7d: Array.from({ length: 7 }, (_, day) => ({
            timestamp: new Date(Date.UTC(2026, 8, day + 1)).toISOString(),
            hourLabel: `2026-09-0${day + 1}`,
            status: day === 3 ? ('unhealthy' as const) : ('healthy' as const),
            scorePercent: day === 3 ? 60 : 100,
            reason:
              day === 3 ? 'Not passing: Scheduler and workers' : 'All recorded checks passing',
            issues: day === 3 ? ['scheduler'] : [],
          })),
        }}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: '7d' }));
    expect(screen.getByText('7-Day Recorded Signal Trend')).toBeInTheDocument();

    // The bar's accessible name is "<period>: <status>"; table rows read differently.
    fireEvent.click(screen.getByRole('button', { name: /: Action Required$/ }));
    expect(screen.getAllByText('Not passing: Scheduler and workers').length).toBeGreaterThanOrEqual(
      1
    );
    expect(
      screen.getAllByRole('listitem').some(item => item.textContent === 'Scheduler and workers')
    ).toBe(true);
  });

  it('reports a failed clipboard copy instead of claiming success', async () => {
    vi.mocked(navigator.clipboard.writeText).mockRejectedValueOnce(new Error('denied'));
    render(<SystemHealthCenter initialReport={mockReport} />);

    fireEvent.click(screen.getByRole('button', { name: /copy command/i }));

    await waitFor(() => expect(notify.error).toHaveBeenCalled());
    expect(notify.success).not.toHaveBeenCalled();
  });

  it('keeps the last successful report visible and explains refresh failures', async () => {
    const { refreshAdminHealthAction } = await import('@/app/(app)/settings/system/actions');
    vi.mocked(refreshAdminHealthAction).mockRejectedValue(new Error('Diagnostics timed out'));

    render(<SystemHealthCenter initialReport={mockReport} />);
    fireEvent.click(screen.getByRole('button', { name: /re-run diagnostics/i }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Latest refresh failed; showing the last successful report.'
    );
    expect(screen.getByText('PostgreSQL Database')).toBeInTheDocument();
  });

  it('renders countdown badge when Live (30s) auto-refresh is toggled on', () => {
    render(<SystemHealthCenter initialReport={mockReport} />);

    expect(screen.queryByLabelText('Refresh countdown')).not.toBeInTheDocument();

    const toggle = screen.getByRole('switch', { name: /toggle live 30s refresh/i });
    fireEvent.click(toggle);

    expect(screen.getByLabelText('Refresh countdown')).toBeInTheDocument();
    expect(screen.getByText('30s')).toBeInTheDocument();
  });

  describe('live refresh', () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    async function liveTick(overall: AdminHealthReport['overall']) {
      const { refreshAdminHealthAction } = await import('@/app/(app)/settings/system/actions');
      vi.mocked(refreshAdminHealthAction).mockResolvedValue({ report: { ...mockReport, overall } });
      render(<SystemHealthCenter initialReport={mockReport} />);
      fireEvent.click(screen.getByRole('switch', { name: /toggle live 30s refresh/i }));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(30_000);
      });
      expect(refreshAdminHealthAction).toHaveBeenCalledTimes(1);
      // Live ticks use the shared server cache instead of forcing a full re-collection.
      expect(refreshAdminHealthAction).toHaveBeenCalledWith({ live: true });
    }

    it('stays quiet when the status did not change', async () => {
      await liveTick(mockReport.overall);
      expect(notify.success).not.toHaveBeenCalled();
      expect(notify.info).not.toHaveBeenCalled();
    });

    it('announces only an actual status change', async () => {
      await liveTick('unhealthy');
      expect(notify.success).not.toHaveBeenCalled();
      expect(notify.info).toHaveBeenCalledWith('System status is now unhealthy');
    });
  });

  it('re-tests a single health check when clicking its Re-test button', async () => {
    const { refreshSingleHealthCheckAction } = await import('@/app/(app)/settings/system/actions');
    vi.mocked(refreshSingleHealthCheckAction).mockResolvedValue({
      check: {
        ...mockReport.checks[0],
        summary: 'PostgreSQL responded in 8 ms.',
        telemetry: { latencyMs: 8 },
      },
      report: {
        ...mockReport,
        generatedAt: '2026-09-02T12:01:00.000Z',
        checks: mockReport.checks.map(check =>
          check.id === 'database'
            ? { ...check, summary: 'PostgreSQL responded in 8 ms.', telemetry: { latencyMs: 8 } }
            : check
        ),
      },
    });

    render(<SystemHealthCenter initialReport={mockReport} />);
    expandRow('PostgreSQL Database');

    const retestBtn = screen.getByRole('button', { name: /re-test postgresql database/i });
    fireEvent.click(retestBtn);

    await waitFor(() => {
      expect(refreshSingleHealthCheckAction).toHaveBeenCalledWith('database');
      expect(screen.getAllByText('PostgreSQL responded in 8 ms.').length).toBeGreaterThanOrEqual(1);
    });
  });
});
