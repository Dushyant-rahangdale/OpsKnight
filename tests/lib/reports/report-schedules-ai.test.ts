import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/prisma', () => ({ default: {} }));

import { getCatalogEntry, type CatalogEntry } from '@/lib/reports/catalog';
import { ensureTrendSeries, isTrendDashboardRequest, sanitizeDraft } from '@/lib/reports/ai-builder';
import { cadenceLabel, nextRunAt } from '@/lib/reports/schedules';

describe('scheduled report timing', () => {
  const weekly = {
    cadence: 'WEEKLY' as const,
    hour: 9,
    weekday: 1,
    dayOfMonth: 1,
    timeZone: 'UTC',
  };

  it('finds the next matching local time strictly after now', () => {
    // Wednesday 2026-12-02 10:00 UTC → next Monday 09:00 UTC.
    expect(nextRunAt(weekly, new Date('2026-12-02T10:00:00Z')).toISOString()).toBe(
      '2026-12-07T09:00:00.000Z'
    );
    // Exactly at the run time → the following week, never the same instant again.
    expect(nextRunAt(weekly, new Date('2026-12-07T09:00:00Z')).toISOString()).toBe(
      '2026-12-14T09:00:00.000Z'
    );
  });

  it('runs daily and monthly schedules in the schedule timezone', () => {
    const daily = { ...weekly, cadence: 'DAILY' as const, hour: 8, timeZone: 'Asia/Kolkata' };
    // 08:00 IST is 02:30 UTC.
    expect(nextRunAt(daily, new Date('2026-12-02T03:00:00Z')).toISOString()).toBe(
      '2026-12-03T02:30:00.000Z'
    );
    const monthly = { ...weekly, cadence: 'MONTHLY' as const, dayOfMonth: 28 };
    expect(nextRunAt(monthly, new Date('2027-02-28T10:00:00Z')).toISOString()).toBe(
      '2027-03-28T09:00:00.000Z'
    );
  });

  it('moves a time that does not exist (DST spring-forward) forward instead of skipping the day', () => {
    const ny = { ...weekly, cadence: 'DAILY' as const, hour: 2, timeZone: 'America/New_York' };
    const run = nextRunAt(ny, new Date('2027-03-14T05:00:00Z'));
    expect(run.getTime()).toBeGreaterThan(new Date('2027-03-14T05:00:00Z').getTime());
    expect(run.getTime()).toBeLessThan(new Date('2027-03-15T05:00:00Z').getTime());
  });

  it('describes the cadence in words', () => {
    expect(cadenceLabel(weekly)).toBe('Mondays at 09:00');
    expect(cadenceLabel({ ...weekly, cadence: 'MONTHLY', dayOfMonth: 3 })).toBe(
      'Monthly on day 3 at 09:00'
    );
  });
});

describe('AI dashboard draft', () => {
  const allowed = new Map<string, CatalogEntry>(
    ['incidents', 'mttaP50', 'serviceTable'].map(id => [id, getCatalogEntry(id)!])
  );

  it('keeps only allowed catalog metrics, once each, and only listed ranges', () => {
    const draft = sanitizeDraft(
      {
        title: '  Payments SLA  ',
        range: '999d',
        widgets: [
          { metric: 'incidents', viz: null },
          { metric: 'incidents', viz: 'gauge' },
          { metric: 'mcpCalls', viz: null }, // admin-only, not in the allowed set
          { metric: 'DROP TABLE', viz: null },
          { metric: 'serviceTable', viz: 'table' },
        ],
      },
      allowed
    );
    expect(draft.title).toBe('Payments SLA');
    expect(draft.range).toBeNull();
    expect(draft.picks.map(pick => pick.entry.id)).toEqual(['incidents', 'serviceTable']);
  });

  it('adds time-series trend widgets when a trend prompt only picked KPI numbers', () => {
    const metrics = new Map<string, CatalogEntry>(
      ['mttaP50', 'mttaP90', 'responseTimes', 'responseTimesP90', 'incidentVolume'].map(id => [
        id,
        getCatalogEntry(id)!,
      ])
    );
    expect(isTrendDashboardRequest('MTTA trend')).toBe(true);
    const enriched = ensureTrendSeries(
      'MTTA trend',
      [
        { entry: metrics.get('mttaP50')!, viz: 'number' },
        { entry: metrics.get('mttaP90')!, viz: 'number' },
      ],
      metrics
    );
    expect(enriched[0]).toMatchObject({ entry: { id: 'responseTimes', shape: 'series' }, viz: 'line' });
    expect(enriched.some(item => item.entry.shape === 'series')).toBe(true);
  });
});
