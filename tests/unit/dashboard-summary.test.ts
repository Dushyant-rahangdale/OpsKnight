import { beforeEach, describe, expect, it, vi } from 'vitest';

const phraseOnDemand = vi.fn();
let helpersOn = true;

vi.mock('server-only', () => ({}));
vi.mock('@/lib/authorization-policy', async importOriginal => ({
  ...(await importOriginal<typeof import('@/lib/authorization-policy')>()),
  actorHasCapability: () => true,
}));
vi.mock('@/lib/intelligence/helpers/on-demand', () => ({
  opsHelpersOn: async () => helpersOn,
  phraseOnDemand: (...args: unknown[]) => phraseOnDemand(...args),
}));
vi.mock('@/lib/reports/dashboards', () => ({
  canonicalFilters: (query?: string) => query ?? '',
  readableDashboardView: async (_actor: unknown, id: string) =>
    id === 'd1'
      ? {
          name: 'Ops',
          filters: 'range=7d',
          href: '/reports/dashboards/d1',
          widgets: [
            { id: 'w1', metricKey: 'incidents', title: null, position: {}, config: {} },
            { id: 'w2', metricKey: 'responderLoad', title: null, position: {}, config: {} },
          ],
        }
      : null,
}));
vi.mock('@/lib/reports/resolve', () => ({
  resolveWidgets: vi.fn(async () => ({
    w1: {
      ok: true,
      data: { kind: 'number', value: 42, previous: 30 },
      unit: 'count',
      asOf: '2026-12-03T00:00:00.000Z',
    },
    w2: {
      ok: true,
      data: {
        kind: 'table',
        columns: [{ key: 'name', label: 'Responder', unit: 'text' }],
        rows: [{ id: 'u9', cells: { name: 'Alice Example' } }],
      },
      unit: 'count',
      asOf: '2026-12-03T00:00:00.000Z',
    },
  })),
}));

const { dashboardSummary } = await import('@/lib/intelligence/helpers/dashboard-summary');
const actor = { id: 'u1', status: 'ACTIVE' } as never;

beforeEach(() => {
  helpersOn = true;
  phraseOnDemand.mockReset();
});

describe('Summarise this dashboard', () => {
  it('summarises the dashboard’s own numbers for the period on screen, phrased per viewer', async () => {
    phraseOnDemand.mockResolvedValue('Incidents rose to 42.');
    const result = await dashboardSummary(actor, 'd1', 'range=7d');
    expect(result?.detail).toContain('Ops, last 7 days');
    expect(result?.detail).toContain('Incidents: 42');
    expect(result?.phrasing).toBe('Incidents rose to 42.');
    expect(phraseOnDemand.mock.calls[0][1]).toMatchObject({
      feature: 'reports.dashboard-summary',
      scope: 'user:u1',
    });
    // The person sees the responder table; the model (Internal data) never gets the names.
    expect(result?.detail).toContain('Alice Example');
    expect(phraseOnDemand.mock.calls[0][1].facts).not.toContain('Alice Example');
    expect(phraseOnDemand.mock.calls[0][1].facts).toContain('Incidents: 42');
  });

  it('treats empty filters as the default period on screen, not the saved one', async () => {
    phraseOnDemand.mockResolvedValue(null);
    // Saved filters are range=7d in this mock; '' is the default (30 days) shown on screen.
    const result = await dashboardSummary(actor, 'd1', '');
    expect(result).toMatchObject({ phrasing: null });
    expect(result?.detail).toContain('last 30 days');
  });

  it('says nothing while the helpers are off or for a dashboard the viewer cannot open', async () => {
    expect(await dashboardSummary(actor, 'missing', '')).toBeNull();
    helpersOn = false;
    expect(await dashboardSummary(actor, 'd1', '')).toBeNull();
    expect(phraseOnDemand).not.toHaveBeenCalled();
  });
});
