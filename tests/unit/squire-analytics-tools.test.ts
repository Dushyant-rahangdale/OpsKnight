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
}));
vi.mock('@/lib/intelligence/helpers/metric-change-loader', () => ({
  METRIC_CHANGE_MAX_WINDOW_DAYS: 90,
  loadMetricChanges: (...args: unknown[]) => loadMetricChanges(...args),
}));
vi.mock('@/lib/analytics/drilldown', () => ({
  DRILL_KINDS: ['all', 'open'],
  queryDrilldown: vi.fn(async () => ({ total: 0, incidents: [], nextCursor: null })),
}));
vi.mock('@/lib/business-services/impact-report', () => ({
  getBusinessImpactReport: vi.fn(),
  parseImpactReportParams: () => ({ days: 30, teamId: null, tier: null }),
}));

const { buildAnalyticsTools, ANALYTICS_TOOL_DATA_CLASS } =
  await import('@/lib/intelligence/squire/tools-analytics');
const { SQUIRE_TOOL_DATA_CLASS } = await import('@/lib/intelligence/squire/tools');

const actor = { id: 'u1', status: 'ACTIVE' } as never;
const tool = (name: string, page?: Parameters<typeof buildAnalyticsTools>[1]['page']) =>
  buildAnalyticsTools(actor, { page }).find(candidate => candidate.name === name)!;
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
      previous: 20,
      current: 35,
      contributors: 'Checkout +12m',
      shareExplained: '80%',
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
});
