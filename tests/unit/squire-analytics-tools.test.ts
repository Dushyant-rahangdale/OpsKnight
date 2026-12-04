import { beforeEach, describe, expect, it, vi } from 'vitest';

const resolveWidgets = vi.fn();
const getDashboard = vi.fn();
const loadMetricChanges = vi.fn();
let canRead = true;
let isAdmin = false;

vi.mock('server-only', () => ({}));
vi.mock('@/lib/authorization-policy', async importOriginal => ({
  ...(await importOriginal<typeof import('@/lib/authorization-policy')>()),
  actorHasCapability: (_actor: unknown, capability: string) =>
    capability === 'report.read' ? canRead : isAdmin,
}));
vi.mock('@/lib/reports/resolve', async importOriginal => ({
  ...(await importOriginal<typeof import('@/lib/reports/resolve')>()),
  resolveWidgets: (...args: unknown[]) => resolveWidgets(...args),
  canSeeAccess: (_actor: unknown, access: string) => access === 'reader' || isAdmin,
}));
vi.mock('@/lib/reports/dashboards', () => ({
  getDashboard: (...args: unknown[]) => getDashboard(...args),
  canonicalFilters: (query?: string) => query ?? '',
  // The real one filters widgets by catalog access; mirrored here for the reader/admin split.
  readableDashboardView: async (_actor: unknown, id: string) => {
    const found = await getDashboard(_actor, id);
    return found
      ? {
          name: found.name,
          filters: found.filters,
          widgets: found.widgets.filter(
            (widget: { metricKey: string }) => widget.metricKey !== 'aiTokens' || isAdmin
          ),
          href: `/reports/dashboards/${found.id}`,
        }
      : null;
  },
}));
vi.mock('@/lib/intelligence/helpers/metric-change-loader', async importOriginal => ({
  ...(await importOriginal<typeof import('@/lib/intelligence/helpers/metric-change-loader')>()),
  loadMetricChanges: (...args: unknown[]) => loadMetricChanges(...args),
}));
vi.mock('@/lib/analytics/drilldown', () => ({
  DRILL_KINDS: ['all', 'open'],
  queryDrilldown: vi.fn(async () => ({ total: 0, incidents: [], nextCursor: null })),
}));
const getBusinessImpactReport = vi.fn(async (..._args: unknown[]) => ({
  rows: [],
  truncated: false,
}));
vi.mock('@/lib/business-services/impact-report', async importOriginal => ({
  ...(await importOriginal<typeof import('@/lib/business-services/impact-report')>()),
  getBusinessImpactReport: (...args: unknown[]) => getBusinessImpactReport(...args),
}));

const { buildAnalyticsTools, ANALYTICS_TOOL_DATA_CLASS } =
  await import('@/lib/intelligence/squire/tools-analytics');
const { SQUIRE_TOOL_DATA_CLASS } = await import('@/lib/intelligence/squire/tools');

const actor = { id: 'u1', status: 'ACTIVE' } as never;
type Page = { kind: 'analytics' | 'dashboard'; id: string; filters?: string };
const tool = (name: string, page?: Page, personal = false) => {
  const found = buildAnalyticsTools(actor, { page, personal }).find(
    candidate => candidate.name === name
  )!;
  return { execute: (input: unknown) => found.execute!(input) };
};
const numberResult = (value: number, previous: number) => ({
  ok: true,
  data: { kind: 'number', value, previous },
  unit: 'count',
  asOf: '2026-12-03T00:00:00.000Z',
});

beforeEach(() => {
  canRead = true;
  isAdmin = false;
  resolveWidgets.mockReset();
  getDashboard.mockReset();
  loadMetricChanges.mockReset();
});

describe('Squire analytics tools', () => {
  it('are offered only to people who may read reports, with a data class each', () => {
    canRead = false;
    expect(buildAnalyticsTools(actor)).toEqual([]);
    canRead = true;
    const names = buildAnalyticsTools(actor).map(candidate => candidate.name);
    expect(names.sort()).toEqual(Object.keys(ANALYTICS_TOOL_DATA_CLASS).sort());
    for (const name of names) expect(Object.hasOwn(SQUIRE_TOOL_DATA_CLASS, name)).toBe(true);
  });

  it('reads numbers with the page filters by default and links to the same view', async () => {
    resolveWidgets.mockResolvedValue({ m0: numberResult(42, 30) });
    const result = (await tool('query_report_metrics', {
      kind: 'analytics',
      id: 'overview',
      filters: 'range=7d&team=t1',
    }).execute({ metrics: ['incidents'] })) as Record<string, unknown>;
    expect(resolveWidgets).toHaveBeenCalledWith(actor, 'range=7d&team=t1', expect.any(Array));
    expect(result.period).toBe('Last 7 days');
    expect(result.link).toBe('/reports?range=7d&team=t1');
    expect(JSON.stringify(result.numbers)).toContain('42');
  });

  it('lets an explicit period replace the page period, keeping the other filters', async () => {
    resolveWidgets.mockResolvedValue({ m0: numberResult(1, 1) });
    await tool('query_report_metrics', {
      kind: 'analytics',
      id: 'overview',
      filters: 'range=7d&team=t1',
    }).execute({ metrics: ['incidents'], period: '90d' });
    expect(resolveWidgets.mock.calls[0][1]).toBe('team=t1&range=90d');
  });

  it('refuses metrics the person cannot read instead of resolving them', async () => {
    const result = (await tool('query_report_metrics').execute({
      metrics: ['aiTokens', 'no-such-metric'],
    })) as Record<string, unknown>;
    expect(result.error).toBeDefined();
    expect(result.unknown).toEqual(['aiTokens', 'no-such-metric']);
    expect(resolveWidgets).not.toHaveBeenCalled();
  });

  it('reads the dashboard on screen with the filters on screen, and nothing it cannot open', async () => {
    getDashboard.mockResolvedValueOnce(null);
    expect(await tool('get_dashboard_data').execute({ dashboardId: 'hidden' })).toEqual({
      error: 'Not found, or you do not have access to it.',
    });
    getDashboard.mockResolvedValueOnce({
      id: 'd1',
      name: 'Ops',
      filters: 'range=30d',
      widgets: [
        { id: 'w1', metricKey: 'incidents', title: null, position: {}, config: {} },
        { id: 'w2', metricKey: 'aiTokens', title: null, position: {}, config: {} },
      ],
    });
    resolveWidgets.mockResolvedValue({ w1: numberResult(5, 4) });
    const result = (await tool('get_dashboard_data', {
      kind: 'dashboard',
      id: 'd1',
      filters: 'range=7d',
    }).execute({})) as Record<string, unknown>;
    // The admin-only widget is left out for a reader; the screen's filters beat the saved ones.
    expect(resolveWidgets.mock.calls[0][1]).toBe('range=7d');
    expect(resolveWidgets.mock.calls[0][2].map((widget: { id: string }) => widget.id)).toEqual([
      'w1',
    ]);
    expect(result.dashboard).toBe('Ops');
    expect(result.link).toBe('/reports/dashboards/d1?range=7d');
  });

  it('explains a change from the deterministic rollups only', async () => {
    loadMetricChanges.mockResolvedValue({
      mttr: { previous: 20, current: 35, share: 0.8, line: 'Checkout +12m' },
    });
    const result = (await tool('explain_metric_change').execute({
      metric: 'mttr',
      windowDays: 7,
    })) as Record<string, unknown>;
    expect(result).toMatchObject({
      unit: 'minutes',
      previous: 20,
      current: 35,
      contributors: 'Checkout +12m',
      shareExplained: '80%',
      link: '/reports?range=7d',
    });
    loadMetricChanges.mockResolvedValueOnce({
      incidents: { previous: 12, current: 20, share: 0.75, line: 'API +6' },
    });
    expect(
      await tool('explain_metric_change').execute({ metric: 'incidents', windowDays: 7 })
    ).toMatchObject({
      unit: 'incidents',
      previous: 12,
      current: 20,
      link: '/reports?range=7d',
    });
    loadMetricChanges.mockResolvedValue({});
    expect(
      (
        (await tool('explain_metric_change').execute({ metric: 'mtta' })) as {
          explanation: unknown;
        }
      ).explanation
    ).toBeNull();
  });

  it('prepares dashboard changes as links to review, never saving anything', async () => {
    isAdmin = false;
    expect(
      await tool('prepare_dashboard_change').execute({ change: 'create', metrics: ['incidents'] })
    ).toEqual({ error: 'Changing dashboards needs permission to manage reports.' });
    // REPORT_MANAGE comes from the same switch as admin in this mock.
    isAdmin = true;
    const created = (await tool('prepare_dashboard_change', {
      kind: 'analytics',
      id: 'overview',
      filters: 'team=t1',
    }).execute({
      change: 'create',
      title: 'Payments',
      metrics: ['incidents', 'mttrP50', 'nope'],
      period: '7d',
    })) as { link: string };
    expect(created.link).toBe(
      '/reports/dashboards?draft=1&metrics=incidents%2CmttrP50&title=Payments&range=7d&filters=team%3Dt1'
    );
    getDashboard.mockResolvedValueOnce({ id: 'd1', name: 'Ops', canEdit: false });
    expect(
      await tool('prepare_dashboard_change', { kind: 'dashboard', id: 'd1' }).execute({
        change: 'add_widgets',
        metrics: ['incidents'],
      })
    ).toEqual({ error: 'Only the dashboard owner can add widgets to it.' });
    getDashboard.mockResolvedValueOnce({ id: 'd1', name: 'Ops', canEdit: true });
    expect(
      (
        (await tool('prepare_dashboard_change', { kind: 'dashboard', id: 'd1' }).execute({
          change: 'add_widgets',
          metrics: ['mttaP90'],
        })) as { link: string }
      ).link
    ).toBe('/reports/dashboards/d1?edit=1&add=mttaP90');
    expect(
      await tool('prepare_dashboard_change', {
        kind: 'dashboard',
        id: 'template:executive-overview',
      }).execute({ change: 'schedule' })
    ).toEqual({ error: 'Open or name a saved dashboard; ready-made ones are copied first.' });
  });

  it('keeps an explicit default period on screen instead of the dashboard’s saved one', async () => {
    getDashboard.mockResolvedValueOnce({
      id: 'd1',
      name: 'Ops',
      filters: 'range=7d',
      widgets: [{ id: 'w1', metricKey: 'incidents', title: null, position: {}, config: {} }],
    });
    resolveWidgets.mockResolvedValue({ w1: numberResult(5, 4) });
    // The page shows ?range=30d, whose canonical form is '' (the default period).
    await tool('get_dashboard_data', { kind: 'dashboard', id: 'd1', filters: '' }).execute({});
    expect(resolveWidgets.mock.calls[0][1]).toBe('');
  });

  it('reads Business impact with the page filters, the model’s arguments on top', async () => {
    const result = (await tool('get_business_impact', {
      kind: 'analytics',
      id: 'business-impact',
      filters: 'days=7&team=t1&tier=TIER_0',
    }).execute({})) as { link: string };
    expect(getBusinessImpactReport.mock.calls.at(-1)?.[1]).toMatchObject({
      days: 7,
      teamId: 't1',
      tier: 'TIER_0',
    });
    expect(result.link).toBe('/reports/business-impact?days=7&team=t1&tier=TIER_0');
    await tool('get_business_impact', {
      kind: 'analytics',
      id: 'business-impact',
      filters: 'days=7&team=t1',
    }).execute({ days: 90 });
    expect(getBusinessImpactReport.mock.calls.at(-1)?.[1]).toMatchObject({
      days: 90,
      teamId: 't1',
    });
  });

  it('keeps metrics that name people from a provider not cleared for Personal data', async () => {
    const blocked = (await tool('query_report_metrics').execute({
      metrics: ['responderLoad'],
    })) as Record<string, unknown>;
    expect(blocked.unknown).toEqual(['responderLoad']);
    expect(resolveWidgets).not.toHaveBeenCalled();
    resolveWidgets.mockResolvedValue({});
    await tool('query_report_metrics', undefined, true).execute({ metrics: ['responderLoad'] });
    expect(resolveWidgets).toHaveBeenCalledTimes(1);

    resolveWidgets.mockReset();
    resolveWidgets.mockResolvedValue({});
    getDashboard.mockResolvedValueOnce({
      id: 'd1',
      name: 'On call',
      filters: '',
      widgets: [
        { id: 'w1', metricKey: 'incidents', title: null, position: {}, config: {} },
        { id: 'w2', metricKey: 'responderLoad', title: null, position: {}, config: {} },
      ],
    });
    const dashboard = (await tool('get_dashboard_data').execute({ dashboardId: 'd1' })) as {
      leftOut?: string;
    };
    expect(resolveWidgets.mock.calls[0][2].map((widget: { id: string }) => widget.id)).toEqual([
      'w1',
    ]);
    expect(dashboard.leftOut).toContain('name people');
  });

  it('explains a change for the period and team on screen, and says when it cannot', async () => {
    loadMetricChanges.mockResolvedValue({});
    await tool('explain_metric_change', {
      kind: 'analytics',
      id: 'overview',
      filters: 'range=7d&team=t1',
    }).execute({ metric: 'mttr' });
    expect(loadMetricChanges).toHaveBeenLastCalledWith(actor, { windowDays: 7, teamId: 't1' });
    loadMetricChanges.mockClear();
    const refused = (await tool('explain_metric_change', {
      kind: 'analytics',
      id: 'overview',
      filters: 'range=7d&urgency=HIGH',
    }).execute({ metric: 'mttr' })) as { explanation: unknown; reason: string };
    expect(refused.explanation).toBeNull();
    expect(refused.reason).toContain('without widening the scope');
    expect(loadMetricChanges).not.toHaveBeenCalled();
  });
});
